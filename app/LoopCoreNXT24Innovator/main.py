import json
import os
from collections import OrderedDict
from decimal import Decimal
from typing import Any

from strands import Agent
from strands.agent.conversation_manager.null_conversation_manager import NullConversationManager
from bedrock_agentcore.runtime import BedrockAgentCoreApp

from model.load import load_model
from mcp_client.client import get_streamable_http_mcp_client
from pipeline.stages import STAGE_CONFIG, STAGE_ORDER, PREVIOUS_STAGE
from pipeline import store as pipeline_store
from pipeline.review_report import render_review_markdown

app = BedrockAgentCoreApp()
log = app.logger

LOOP_CAP = 5  # hard ceiling on retry attempts for any single stage (brief: 3-5 execution attempts)

DEFAULT_SYSTEM_PROMPT = """
You are a helpful assistant. Use tools when appropriate.
"""

mcp_clients = [get_streamable_http_mcp_client()]
tools = []
for mcp_client in mcp_clients:
    if mcp_client:
        tools.append(mcp_client)


def _make_conversation_manager():
    return NullConversationManager()


# Generic chat agent cache — used only by the fallback {"prompt": ...} path below,
# kept for quick manual testing via `agentcore invoke "..."`. Pipeline stage runs
# never touch this cache: each stage gets its own fresh, stateless Agent (see
# run_stage) with no shared history, so stage retries are clean and self-contained.
def agent_factory():
    cache = OrderedDict()

    def get_or_create_agent(session_id):
        if session_id in cache:
            cache.move_to_end(session_id)
            return cache[session_id]
        if len(cache) >= 128:
            cache.popitem(last=False)
        cache[session_id] = Agent(
            model=load_model(),
            system_prompt=DEFAULT_SYSTEM_PROMPT,
            tools=tools,
            conversation_manager=_make_conversation_manager(),
        )
        return cache[session_id]

    return get_or_create_agent


get_or_create_agent = agent_factory()


def _decimal_to_native(obj):
    if isinstance(obj, Decimal):
        return int(obj) if obj % 1 == 0 else float(obj)
    if isinstance(obj, dict):
        return {k: _decimal_to_native(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_decimal_to_native(v) for v in obj]
    return obj


def _parse_json_response(text: str) -> dict:
    text = text.strip()
    if text.startswith("```"):
        text = text.split("```")[1]
        if text.startswith("json"):
            text = text[4:]
    return json.loads(text.strip())


class PipelineError(Exception):
    pass


def _build_review_tools():
    """Best-effort browser tool for the Review stage's running-app validation.

    Returns an empty list (no tool) if strands-agents-tools isn't installed
    or the Browser tool can't be constructed — the review persona is
    instructed to say app validation was skipped rather than fabricate it.
    """
    try:
        from strands_tools.browser import AgentCoreBrowser

        region = os.environ.get("AWS_REGION", os.environ.get("AWS_DEFAULT_REGION", "us-west-2"))
        browser_tool = AgentCoreBrowser(region=region)
        return [browser_tool.browser]
    except Exception as exc:  # pragma: no cover - environment dependent
        log.warning("Review stage: Browser tool unavailable (%s). App validation will be skipped.", exc)
        return []


def run_stage(feature_id: str, stage: str, brief: str | None = None, app_url: str | None = None) -> dict:
    """Run one pipeline stage as a fresh, stateless agent invocation.

    Each call builds a new Agent with only that stage's persona and the
    previous stage's human-approved artifact as input — no shared history
    across stages, so a retry is a clean, independent attempt.

    The Review stage is the exception to "only the previous stage's
    artifact": it also needs the locked acceptance criteria to cross-check
    the build diff against the spec, and an optional URL of the locally
    running application to validate.
    """
    if stage not in STAGE_CONFIG:
        raise PipelineError(f"Unknown stage '{stage}'. Valid stages: {STAGE_ORDER}")

    existing = pipeline_store.list_versions(feature_id, stage)
    if len(existing) >= LOOP_CAP:
        raise PipelineError(
            f"Stage '{stage}' hit the {LOOP_CAP}-attempt loop cap for feature '{feature_id}' "
            "with no approved version. Escalating to human — not retrying automatically."
        )
    iteration = len(existing) + 1

    tools = []
    if stage == "research":
        if not brief:
            raise PipelineError("Stage 'research' requires a 'brief' (the raw feature name + short description).")
        input_payload = {"feature_brief": brief}
    elif stage == "review":
        build_approved = pipeline_store.latest_approved_version(feature_id, "build")
        if build_approved is None:
            raise PipelineError(
                f"Stage 'review' needs an approved 'build' artifact first — "
                f"none found for feature '{feature_id}'. Run and approve 'build' before this stage."
            )
        criteria_approved = pipeline_store.latest_approved_version(feature_id, "criteria")
        if criteria_approved is None:
            raise PipelineError(
                f"Stage 'review' needs an approved 'criteria' artifact to check the build against the "
                f"spec — none found for feature '{feature_id}'."
            )
        input_payload = {
            "build": _decimal_to_native(build_approved["artifact"]),
            "acceptance_criteria": _decimal_to_native(criteria_approved["artifact"]),
            "local_app_url": app_url,
            "browser_tool_available": None,  # filled in below, once tools are built
        }
        tools = _build_review_tools()
        input_payload["browser_tool_available"] = bool(tools)
    else:
        prev_stage = PREVIOUS_STAGE[stage]
        approved = pipeline_store.latest_approved_version(feature_id, prev_stage)
        if approved is None:
            raise PipelineError(
                f"Stage '{stage}' needs an approved '{prev_stage}' artifact first — "
                f"none found for feature '{feature_id}'. Run and approve '{prev_stage}' before this stage."
            )
        input_payload = _decimal_to_native(approved["artifact"])

    cfg = STAGE_CONFIG[stage]
    agent = Agent(model=load_model(), system_prompt=cfg["system_prompt"], tools=tools)
    prompt = f"Input:\n{json.dumps(input_payload, indent=2)}"
    result = agent(prompt)
    raw_text = str(result)

    try:
        parsed = _parse_json_response(raw_text)
    except json.JSONDecodeError as exc:
        raise PipelineError(f"Stage '{stage}' did not return valid JSON: {exc}. Raw output: {raw_text[:500]}")

    missing = [k for k in cfg["required_keys"] if k not in parsed]
    if missing:
        raise PipelineError(f"Stage '{stage}' output is missing required keys {missing}: {parsed}")

    if stage == "review":
        # iteration == the version number this put_version call will assign
        # (both are "count of existing versions for this stage, plus one").
        parsed["report_markdown"] = render_review_markdown(feature_id, iteration, parsed)

    item = pipeline_store.put_version(feature_id, stage, parsed, status="awaiting_approval", iteration=iteration)
    return _decimal_to_native(item)


def _handle_action(payload: dict) -> dict:
    action = payload.get("action")
    feature_id = payload.get("feature_id")

    if action == "run_stage":
        stage = payload.get("stage")
        brief = payload.get("brief")
        app_url = payload.get("app_url")
        try:
            item = run_stage(feature_id, stage, brief=brief, app_url=app_url)
            return {"ok": True, "item": item}
        except PipelineError as exc:
            return {"ok": False, "error": str(exc)}

    if action in ("approve", "reject"):
        stage = payload.get("stage")
        version = payload.get("version")
        approved_by = payload.get("approved_by", "unknown")
        status = "approved" if action == "approve" else "rejected"
        pipeline_store.set_status(feature_id, stage, version, status, approved_by=approved_by)
        return {"ok": True, "feature_id": feature_id, "stage": stage, "version": version, "status": status}

    if action == "get_state":
        items = pipeline_store.get_full_state(feature_id)
        return {"ok": True, "feature_id": feature_id, "items": _decimal_to_native(items)}

    return {"ok": False, "error": f"Unknown action '{action}'. Expected run_stage | approve | reject | get_state."}


def strip_trailing_tool_use(messages: Any) -> list[dict]:
    """Strip toolUse blocks from the tail until the last message has none."""
    if not isinstance(messages, list):
        raise ValueError("messages must be a list")

    messages = list(messages)
    while messages:
        last = messages[-1]
        if not isinstance(last, dict):
            raise ValueError("each message must be an object")
        original_content = last.get("content", [])
        if not isinstance(original_content, list) or not all(isinstance(block, dict) for block in original_content):
            raise ValueError("each message content value must be a list of content blocks")

        content = [block for block in original_content if "toolUse" not in block]
        if len(content) == len(original_content):
            break
        if content:
            messages[-1] = {**last, "content": content}
            break
        messages.pop()

    return messages


def _extract_prompt(payload: dict):
    if "messages" in payload:
        return strip_trailing_tool_use(payload["messages"])
    if "tool_results" in payload:
        tool_results = payload["tool_results"]
        return [{"role": "user", "content": [{"toolResult": {
            "toolUseId": tr["toolUseId"],
            "status": tr.get("status", "success"),
            "content": tr.get("content", []),
        }} for tr in tool_results]}]
    return payload.get("prompt", "")


async def _emit_json(result: dict):
    text = json.dumps(result, indent=2)
    yield {"event": {"messageStart": {"role": "assistant"}}}
    yield {"event": {"contentBlockStart": {"start": {}, "contentBlockIndex": 0}}}
    yield {"event": {"contentBlockDelta": {"delta": {"text": text}, "contentBlockIndex": 0}}}
    yield {"event": {"contentBlockStop": {"contentBlockIndex": 0}}}
    yield {"event": {"messageStop": {"stopReason": "end_turn"}}}


@app.entrypoint
async def invoke(payload, context):
    log.info("Invoking Agent.....")

    if isinstance(payload, dict) and "action" in payload:
        result = _handle_action(payload)
        async for event in _emit_json(result):
            yield event
        return

    session_id = getattr(context, "session_id", "default-session")
    agent = get_or_create_agent(session_id)
    prompt = _extract_prompt(payload)

    async for event in agent.stream_async(prompt):
        if not isinstance(event, dict) or "event" not in event:
            continue
        cbs = event["event"].get("contentBlockStart")
        if cbs is not None and not cbs.get("start"):
            continue
        yield event


if __name__ == "__main__":
    app.run()
