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
_CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
}

# Bedrock AgentCore calls are real multi-step agent runs (several LLM calls
# plus tool use) — far longer than the default ~60s read timeout. Keep this
# just under the Lambda function's own timeout so a slow upstream call
# surfaces as a clean error instead of the Lambda being killed mid-request.
_client = boto3.client(
    "bedrock-agentcore",
    config=Config(read_timeout=850, connect_timeout=30),
)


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
        "headers": {"Content-Type": "application/json", **_CORS_HEADERS},
        "body": json.dumps(body),
    }


def handler(event, context):
    method = event.get("requestContext", {}).get("http", {}).get("method", "POST")
    if method == "OPTIONS":
        return {"statusCode": 204, "headers": _CORS_HEADERS, "body": ""}

    try:
        payload = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return _response(400, {"ok": False, "error": "Invalid JSON body"})

    if not isinstance(payload, dict):
        return _response(400, {"ok": False, "error": "Request body must be a JSON object"})

    session_id = payload.pop("session_id", None) or ("sess-" + uuid.uuid4().hex)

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
