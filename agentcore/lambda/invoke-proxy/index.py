"""Public HTTP proxy in front of the AgentCore Runtime.

A browser can't hold the IAM creds invoke_agent_runtime needs (it's a
SigV4-signed control-plane-adjacent call), so this Lambda is the thin
server-side hop that does: it's the one thing with an execution role
granted bedrock-agentcore:InvokeAgentRuntime, exposed to the frontend via
a public Function URL. Logic mirrors /tmp/agentcore_client.py (the
throwaway dev script this replaces) — forward the JSON payload as-is,
parse the SSE-style streamed response back into the plain JSON result
main.py's stages actually produced.
"""

import json
import os
import uuid

import boto3
from botocore.config import Config

_ARN = os.environ["AGENT_RUNTIME_ARN"]
# CORS is owned entirely by the Function URL's own `cors` config in the CDK
# stack — it already intercepts OPTIONS preflights before Lambda runs and
# injects Access-Control-Allow-* on every response. Setting the same headers
# here too used to make every real response carry two values for
# Access-Control-Allow-Origin ("*" plus the actual Origin), which curl/boto3
# don't mind but which browsers reject outright as an invalid CORS response.

# Bedrock AgentCore calls are real multi-step agent runs (several LLM calls
# plus tool use) — far longer than the default ~60s read timeout. Keep this
# just under the Lambda function's own timeout so a slow upstream call
# surfaces as a clean error instead of the Lambda being killed mid-request.
_client = boto3.client(
    "bedrock-agentcore",
    config=Config(read_timeout=850, connect_timeout=30),
)
_lambda_client = boto3.client("lambda")

# These two actions (main.py) each make several sequential run_stage() calls
# internally — up to LOOP_CAP=5 Build+Test attempts for the self-healing
# loop, up to 3 generate+evaluate rounds for the Criteria bounce-back. That
# can realistically approach or exceed Lambda's own hard 900s execution
# ceiling (not configurable — an AWS platform limit), which would kill the
# browser's single blocking fetch() with no partial result, even though
# DynamoDB already has good attempts recorded. So instead of calling
# invoke_agent_runtime synchronously for these, dispatch the real work to a
# second, asynchronously-invoked copy of this same function (InvocationType
# "Event" — fire and forget, no response read) and return immediately. The
# frontend is expected to poll action="get_state" afterward (see
# web/lib/relaycode/agent.ts: runLongAction) rather than wait on this
# response; main.py's run_self_healing_loop writes a 'self_heal_run'
# run-level status marker exactly so that polling has something durable to
# check for "still running" vs "done".
_LONG_RUNNING_ACTIONS = {"run_self_healing_loop", "run_criteria_with_bounceback"}


def _parse_agent_response(raw: bytes) -> dict:
    text = raw.decode("utf-8", errors="replace")
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass

    # SSE-style: lines like "data: {...}" wrapping contentBlockDelta chunks.
    pieces = []
    for line in text.splitlines():
        line = line.strip()
        if not line.startswith("data:"):
            continue
        try:
            event = json.loads(line[len("data:"):].strip())
        except json.JSONDecodeError:
            continue
        delta = event.get("event", {}).get("contentBlockDelta", {}).get("delta", {})
        if "text" in delta:
            pieces.append(delta["text"])
    if pieces:
        try:
            return json.loads("".join(pieces))
        except json.JSONDecodeError:
            pass

    return {"ok": False, "error": f"Could not parse agent response. Raw (first 2000 chars): {text[:2000]}"}


def _response(status: int, body: dict) -> dict:
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body),
    }


def handler(event, context):
    method = event.get("requestContext", {}).get("http", {}).get("method", "POST")
    if method == "OPTIONS":
        return {"statusCode": 204, "body": ""}

    try:
        payload = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return _response(400, {"ok": False, "error": "Invalid JSON body"})

    if not isinstance(payload, dict):
        return _response(400, {"ok": False, "error": "Request body must be a JSON object"})

    session_id = payload.pop("session_id", None) or ("sess-" + uuid.uuid4().hex)
    # Set by our own async re-invocation below — distinguishes "a browser
    # just asked to start a long action" (dispatch it) from "this IS the
    # dispatched background worker" (actually run it), so the worker
    # invocation doesn't try to dispatch itself again.
    is_async_worker = bool(payload.pop("_async_worker", False))
    action = payload.get("action")

    if action in _LONG_RUNNING_ACTIONS and not is_async_worker:
        worker_payload = {**payload, "session_id": session_id, "_async_worker": True}
        try:
            _lambda_client.invoke(
                FunctionName=context.invoked_function_arn,
                InvocationType="Event",
                Payload=json.dumps(worker_payload).encode(),
            )
        except Exception as exc:  # noqa: BLE001 - surface a dispatch failure to the caller as JSON
            return _response(502, {"ok": False, "error": f"Failed to start background run: {exc}"})
        return _response(200, {"ok": True, "status": "started", "action": action, "session_id": session_id})

    try:
        resp = _client.invoke_agent_runtime(
            agentRuntimeArn=_ARN,
            runtimeSessionId=session_id,
            contentType="application/json",
            accept="application/json",
            payload=json.dumps(payload).encode(),
        )
        result = _parse_agent_response(resp["response"].read())
    except Exception as exc:  # noqa: BLE001 - surface any upstream failure to the caller as JSON
        return _response(502, {"ok": False, "error": str(exc)})

    result["session_id"] = session_id
    return _response(200, result)
