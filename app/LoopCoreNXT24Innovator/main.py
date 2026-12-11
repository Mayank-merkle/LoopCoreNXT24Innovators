import json
import os
import re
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
from pipeline import workspace as pipeline_workspace
from pipeline import report as pipeline_report
from pipeline import rubrics as pipeline_rubrics
from pipeline import security_scan
from pipeline import self_heal_report
from pipeline.review_report import render_review_markdown

app = BedrockAgentCoreApp()
log = app.logger

LOOP_CAP = 5  # hard ceiling on retry attempts for any single stage (brief: 3-5 execution attempts)

# Stage tool calls run inside the pipeline's own approve/reject gate, not an
# interactive terminal — there is no human available to answer a tool's
# confirmation prompt mid-stream, so Build/Test's file and shell tools need
# this to proceed instead of hanging.
os.environ.setdefault("BYPASS_TOOL_CONSENT", "true")

DEFAULT_SYSTEM_PROMPT = """
You are a helpful assistant. Use tools when appropriate.
"""

mcp_clients = [get_streamable_http_mcp_client()]
mcp_tools = []
for mcp_client in mcp_clients:
    if mcp_client:
        mcp_tools.append(mcp_client)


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
            tools=mcp_tools,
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


_FENCE_RE = re.compile(r"```(?:json)?\s*\n?(.*?)```", re.DOTALL)


def _parse_json_response(text: str) -> dict:
    """Extract the JSON object a stage returned.

    Stages are instructed to return JSON only, no prose — but a real model
    call occasionally still prefixes a fenced block with a sentence or two
    ("Now I'll compile..."). Rather than fail the whole stage on that alone,
    find the first fenced block anywhere in the text (not just at the very
    start) and parse that; fall back to the raw text if there's no fence.
    """
    text = text.strip()
    match = _FENCE_RE.search(text)
    if match:
        text = match.group(1)
    return json.loads(text.strip())


class PipelineError(Exception):
    pass


def _build_review_tools():
    """Browser tool for the Review stage's running-app validation.

    strands-agents-tools removed AgentCoreBrowser in v0.9.0 with no
    replacement tool (its own migration note says: drive Playwright
    directly from a custom tool using bedrock_agentcore's BrowserClient for
    AgentCore sessions). That custom tool doesn't exist yet, so this always
    returns no tool today — a known gap, not a transient unavailability.
    The review persona is instructed to say app validation was skipped
    rather than fabricate it, so this fails safe in the meantime.
    """
    try:
        from strands_tools.browser import AgentCoreBrowser  # noqa: F401 - kept to detect if a future version restores this

        region = os.environ.get("AWS_REGION", os.environ.get("AWS_DEFAULT_REGION", "us-west-2"))
        browser_tool = AgentCoreBrowser(region=region)
        return [browser_tool.browser]
    except Exception as exc:  # pragma: no cover - environment dependent
        log.warning("Review stage: Browser tool unavailable (%s). App validation will be skipped.", exc)
        return []


def _build_code_tools() -> list:
    """File + shell tools for the Build stage to actually write code.

    These are vended directly by strands-agents (no extra package) and are
    sandbox-routed: with no sandbox configured on the Agent, they fall back
    to strands' NotASandboxLocalEnvironment, which runs on this process's
    host with no isolation — fine for a hackathon demo container, not for
    multi-tenant production use.

    Best-effort: if the import ever fails, Build falls back to describing a
    diff in prose rather than crashing the pipeline — but that diff then has
    no corresponding commit, which the stage's own instructions call out
    explicitly rather than silently pretending it does.
    """
    try:
        from strands.vended_tools import edit, read, shell, write

        return [shell, write, edit, read]
    except Exception as exc:  # pragma: no cover - environment dependent
        log.warning("Build stage: code tools unavailable (%s). Falling back to diff-only output.", exc)
        return []


def _build_deploy_tools() -> list:
    """Read-only shell+read tools for the Deploy stage.

    Deliberately no write/edit tool — Deploy inspects the workspace's real
    git history (git log/diff) to write grounded PR evidence, it does not
    change code.
    """
    try:
        from strands.vended_tools import read, shell

        return [shell, read]
    except Exception as exc:  # pragma: no cover - environment dependent
        log.warning("Deploy stage: shell tool unavailable (%s). Falling back to narration only.", exc)
        return []


def _build_test_tools() -> list:
    """Shell (+ read) tools for the Test stage to actually execute a test suite.

    Same best-effort fallback as Build: no shell tool means the stage must
    say so rather than inventing pass/fail results.
    """
    try:
        from strands.vended_tools import read, shell

        return [shell, read]
    except Exception as exc:  # pragma: no cover - environment dependent
        log.warning("Test stage: shell tool unavailable (%s). Falling back to static analysis only.", exc)
        return []


def run_direct_task(feature_id: str, instruction: str) -> dict:
    """Run one free-form instruction directly against a feature's git workspace.

    Skips the Research->...->Deploy ceremony entirely — no scope, stories, or
    criteria needed first. For a demo button where a presenter just types
    what they want done in plain English against an existing branch (see
    pipeline_workspace._branch_name) and wants the agent's raw output back,
    not a walk through the full staged pipeline.
    """
    workspace_dir = pipeline_workspace.get_workspace(feature_id)
    tools = _build_code_tools()
    input_payload = {
        "instruction": instruction,
        "workspace_dir": str(workspace_dir),
        "code_tools_available": bool(tools),
    }
    system_prompt = (
        "You are a software engineer with file and shell tools rooted at workspace_dir. "
        "Look at whatever code in that directory is relevant, make the change the instruction "
        "describes directly on disk, then reply with JSON only (no prose, no markdown fence): "
        '{"summary": "...", "diff": "...", "files_changed": ["..."], "findings": ["..."]}'
    )
    agent = Agent(model=load_model(), system_prompt=system_prompt, tools=tools)
    prompt = f"Input:\n{json.dumps(input_payload, indent=2)}"
    result = agent(prompt)
    raw_text = str(result)
    try:
        parsed = _parse_json_response(raw_text)
    except json.JSONDecodeError:
        parsed = {"summary": raw_text, "diff": None, "files_changed": [], "findings": []}

    # Same reasoning as run_stage's build branch: commit deterministically
    # here rather than trusting the model's own account of what it changed.
    commit_sha = pipeline_workspace.commit_all(
        feature_id, message=f"direct: {feature_id} — {str(parsed.get('summary', ''))[:72]}"
    )
    parsed["commit_sha"] = commit_sha
    if commit_sha is None:
        parsed.setdefault("findings", []).append(
            "No files were actually written to the workspace — the 'diff' above is narration, not an applied change."
        )
    parsed["feature_id"] = feature_id
    return _decimal_to_native(parsed)


def run_stage(
    feature_id: str, stage: str, brief: str | None = None, app_url: str | None = None, feedback: str | None = None
) -> dict:
    """Run one pipeline stage as a fresh, stateless agent invocation.

    Each call builds a new Agent with only that stage's persona and the
    previous stage's human-approved artifact as input — no shared history
    across stages, so a retry is a clean, independent attempt.

    The Review stage is the exception to "only the previous stage's
    artifact": it also needs the locked acceptance criteria to cross-check
    the build diff against the spec, and an optional URL of the locally
    running application to validate.

    `feedback`, if given, is appended to input_payload as 'revision_feedback'
    — used by a bounce-back controller (see run_criteria_with_bounceback) to
    tell a regenerated draft exactly why its predecessor was sent back,
    instead of it guessing or restarting from nothing.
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
    workspace_dir = None
    if stage == "research":
        if not brief:
            raise PipelineError("Stage 'research' requires a 'brief' (the raw feature name + short description).")
        input_payload = {"feature_brief": brief}
        tools = mcp_tools
    elif stage == "build":
        approved = pipeline_store.latest_approved_version(feature_id, "design")
        if approved is None:
            raise PipelineError(
                f"Stage 'build' needs an approved 'design' artifact first — "
                f"none found for feature '{feature_id}'. Run and approve 'design' before this stage."
            )
        design_artifact = _decimal_to_native(approved["artifact"])
        # Criteria comes straight from the Criteria stage's own approved version, not
        # echoed through Design — Design used to have to retype every criterion
        # verbatim just to pass it along, which (with enough criteria) can blow past
        # the model's real output budget before it even gets to spec/plan/arch/task
        # graph. The orchestrator can just fetch the original directly instead.
        criteria_approved = pipeline_store.latest_approved_version(feature_id, "criteria")
        if criteria_approved is None:
            raise PipelineError(
                f"Stage 'build' needs an approved 'criteria' artifact — none found for feature '{feature_id}'."
            )
        workspace_dir = pipeline_workspace.get_workspace(feature_id)
        tools = _build_code_tools()
        input_payload = {
            "criteria": _decimal_to_native(criteria_approved["artifact"]).get("criteria", []),
            "task_graph": design_artifact.get("task_graph", []),
            "api_contracts": design_artifact.get("api_contracts", []),
            "data_model": design_artifact.get("data_model", []),
            "workspace_dir": str(workspace_dir),
            "code_tools_available": bool(tools),
        }
    elif stage == "test":
        approved = pipeline_store.latest_approved_version(feature_id, "review")
        if approved is None:
            raise PipelineError(
                f"Stage 'test' needs an approved 'review' artifact first — "
                f"none found for feature '{feature_id}'. Run and approve 'review' before this stage."
            )
        criteria_approved = pipeline_store.latest_approved_version(feature_id, "criteria")
        if criteria_approved is None:
            raise PipelineError(
                f"Stage 'test' needs an approved 'criteria' artifact to know which "
                f"criterion ids to report against — none found for feature '{feature_id}'."
            )
        workspace_dir = pipeline_workspace.get_workspace(feature_id)
        tools = _build_test_tools()
        input_payload = {
            "review": _decimal_to_native(approved["artifact"]),
            "acceptance_criteria": _decimal_to_native(criteria_approved["artifact"]),
            "workspace_dir": str(workspace_dir),
            "workspace_commit": pipeline_workspace.current_commit(feature_id),
            "shell_tool_available": bool(tools),
        }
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
        design_approved = pipeline_store.latest_approved_version(feature_id, "design")
        if design_approved is None:
            raise PipelineError(
                f"Stage 'review' needs an approved 'design' artifact to check the build against its "
                f"binding contracts — none found for feature '{feature_id}'."
            )
        design_artifact = _decimal_to_native(design_approved["artifact"])
        workspace_dir = pipeline_workspace.get_workspace(feature_id)
        static_findings = security_scan.scan_workspace(workspace_dir)
        input_payload = {
            "build": _decimal_to_native(build_approved["artifact"]),
            "acceptance_criteria": _decimal_to_native(criteria_approved["artifact"]),
            # Design's binding contracts — without these, Review can only check the build
            # against acceptance criteria, never against the API/data contracts it promised
            # to honor (REV-R2's "contract compliance" / "design fidelity" dimensions).
            "api_contracts": design_artifact.get("api_contracts", []),
            "task_graph": design_artifact.get("task_graph", []),
            "data_model": design_artifact.get("data_model", []),
            "local_app_url": app_url,
            "browser_tool_available": None,  # filled in below, once tools are built
            "static_findings": static_findings,  # real scan results — Review reports on these, never invents its own
        }
        tools = _build_review_tools()
        input_payload["browser_tool_available"] = bool(tools)
    elif stage == "deploy":
        approved = pipeline_store.latest_approved_version(feature_id, "test")
        if approved is None:
            raise PipelineError(
                f"Stage 'deploy' needs an approved 'test' artifact first — "
                f"none found for feature '{feature_id}'. Run and approve 'test' before this stage."
            )
        workspace_dir = pipeline_workspace.get_workspace(feature_id)
        tools = _build_deploy_tools()
        input_payload = {
            "test": _decimal_to_native(approved["artifact"]),
            "workspace_dir": str(workspace_dir),
            "workspace_commit": pipeline_workspace.current_commit(feature_id),
            "shell_tool_available": bool(tools),
        }
    elif stage == "operate":
        approved = pipeline_store.latest_approved_version(feature_id, "deploy")
        if approved is None:
            raise PipelineError(
                f"Stage 'operate' needs an approved 'deploy' artifact first — "
                f"none found for feature '{feature_id}'. Run and approve 'deploy' before this stage."
            )
        input_payload = {
            "deploy": _decimal_to_native(approved["artifact"]),
            "loop_report": _decimal_to_native(pipeline_report.build_loop_report(feature_id)),
            "override_rate": pipeline_report.human_override_rate(feature_id),
        }
    else:
        prev_stage = PREVIOUS_STAGE[stage]
        approved = pipeline_store.latest_approved_version(feature_id, prev_stage)
        if approved is None:
            raise PipelineError(
                f"Stage '{stage}' needs an approved '{prev_stage}' artifact first — "
                f"none found for feature '{feature_id}'. Run and approve '{prev_stage}' before this stage."
            )
        input_payload = _decimal_to_native(approved["artifact"])

    if feedback:
        input_payload["revision_feedback"] = feedback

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

    if stage == "build":
        # Commit is done here, not by the LLM, so every Build attempt has a
        # real, inspectable commit (or an explicit None if its tool calls
        # changed nothing) regardless of what the model narrates in "diff".
        commit_sha = pipeline_workspace.commit_all(
            feature_id, message=f"build: {feature_id} iteration {iteration} — {parsed.get('summary', '')[:72]}"
        )
        parsed["commit_sha"] = commit_sha
        if commit_sha is None:
            parsed.setdefault("findings", []).append(
                "No files were actually written to the workspace this attempt — "
                "the 'diff' above is narration, not an applied change."
            )

    if stage == "test":
        parsed["workspace_commit_tested"] = input_payload.get("workspace_commit")

    if stage == "review":
        # Deterministic, not model-trusted: REV-R1.1's blocking condition
        # ("any open critical or high finding blocks the change") is
        # computed directly from the real scan, not from whatever the
        # persona narrated about it.
        static_findings = input_payload.get("static_findings", [])
        parsed["static_findings"] = static_findings
        parsed["security_blocking"] = security_scan.has_blocking_finding(static_findings)
        # iteration == the version number this put_version call will assign
        # (both are "count of existing versions for this stage, plus one").
        parsed["report_markdown"] = render_review_markdown(feature_id, iteration, parsed)

    item = pipeline_store.put_version(
        feature_id, stage, parsed, status="awaiting_approval", iteration=iteration, input_payload=input_payload
    )
    return _decimal_to_native(item)


# Which stage artifacts support per-item HITL sign-off, and where their
# individually-addressable items live. Scope/Stories/Criteria each assign
# their own items a stable id for this (see pipeline/stages.py prompts).
ITEM_SCHEMA = {
    "scope": {"list_key": "in_scope", "item_id_field": "id"},
    "stories": {"list_key": "stories", "item_id_field": "id"},
    "criteria": {"list_key": "criteria", "item_id_field": "id"},
}

SELF_HEAL_STALL_LIMIT = 2  # consecutive non-improving attempts before escalating ("no optimization gains")


def _passing_count(test_artifact: dict) -> int:
    return sum(1 for r in test_artifact.get("results", []) if r.get("status") == "pass")


def _detect_regression(prev_results: list | None, curr_results: list) -> bool:
    """A criterion that passed last attempt and fails this one.

    A criterion that was already failing and still fails is not a
    regression — brief: "a failed original test alone is not evidence of a
    new regression." Joined on 'criterion_id' (a stable id from the
    criteria stage), not free-text, so this can't be fooled by the model
    rephrasing a criterion between attempts.
    """
    if not prev_results:
        return False
    prev_status = {r.get("criterion_id"): r.get("status") for r in prev_results}
    return any(
        prev_status.get(r.get("criterion_id")) == "pass" and r.get("status") != "pass"
        for r in curr_results
    )


# Stages that have a wired independent grounding/rubric evaluator (see
# run_evaluator). All are human-gated stages — the evaluator's findings
# surface to the human at that stage's own approval gate, they never
# auto-reject, unlike the self-healing loop's own blocking signals (failed
# tests, security_blocking) which do act automatically because there is no
# human inside that loop.
#
# 'test' needs no special-casing to keep it out of the loop: run_evaluator
# is never called from inside run_self_healing_loop (that loop only calls
# run_stage directly), so adding 'test' here only ever applies to the
# one-time, human-gated, standalone Test run that happens before the loop
# starts — exactly the same shape as 'review'.
EVALUATOR_STAGES = ("research", "criteria", "design", "build", "review", "test", "operate")
EVALUATOR_REQUIRED_KEYS = ["grounding_findings", "rubric_scores", "blocking_failures", "overall_recommendation"]


def run_evaluator(feature_id: str, stage: str) -> dict:
    """Independent grounding + rubric-scoring pass over a stage's latest artifact.

    A second Agent call with no visibility into the generator's own
    reasoning — not a self-critique appended to the same call, per the
    brief's "separate generator and independent evaluator responsibilities."
    Stored under the '{stage}_eval' pseudo-stage so it never competes with
    the generator's own approve/reject flow: for these human-gated stages,
    a blocking finding is strong information for the human, not an
    autonomous rejection (contrast with the self-healing loop, which has no
    human in it and does auto-act on failures).
    """
    if stage not in EVALUATOR_STAGES:
        raise PipelineError(
            f"No evaluator is wired for stage '{stage}' yet. Supported: {', '.join(EVALUATOR_STAGES)}."
        )

    target = pipeline_store.latest_version(feature_id, stage)
    if target is None:
        raise PipelineError(f"Stage '{stage}' has no artifact yet for feature '{feature_id}' to evaluate.")

    rubric_rows = pipeline_rubrics.rubric_for(stage)
    rubric_lines = "\n".join(
        f"- {r['id']} [{r['dimension']}] {r['criterion']}"
        + (f" — {r['note']}" if r["note"] else "")
        + (" (BLOCKING if scored below 3)" if r["blocking"] else "")
        for r in rubric_rows
    )
    system_prompt = (
        f"You are an independent Evaluator Agent auditing the '{stage}' stage's output. "
        "You did not write it and have no visibility into how it was produced — review it adversarially.\n\n"
        "JOB 1 — Grounding check: for every factual claim or citation in the artifact, state whether it "
        "is actually traceable to the given input (a real source, a real prior artifact) or not. Mark "
        'anything you cannot verify "Unverified" rather than trusting the artifact\'s own claims.\n\n'
        f"JOB 2 — Rubric scoring: score the artifact against each row below on a 1/3/5 scale "
        f"(5=excellent, 3=acceptable, 1=poor); give written evidence for any score of 3 or below:\n"
        f"{rubric_lines}\n\n"
        "This is a human-gated stage: your findings do not auto-reject anything. They exist so a human "
        "reviewer cannot miss a serious problem before approving this stage.\n\n"
        "Respond with a single JSON object only — no prose, no markdown fences. Shape: "
        '{"grounding_findings": [{"claim": str, "verdict": str, "detail": str}], '
        '"rubric_scores": [{"id": str, "score": int, "evidence": str}], '
        '"blocking_failures": [str], "overall_recommendation": str}'
    )

    grounding_context = target.get("input_payload")
    prompt = f"Artifact under review:\n{json.dumps(_decimal_to_native(target['artifact']), indent=2)}"
    if grounding_context:
        prompt += (
            "\n\nOriginal input this artifact was supposed to be grounded against "
            f"(check claims/traceability against this, not just internal consistency):\n"
            f"{json.dumps(_decimal_to_native(grounding_context), indent=2)}"
        )
    else:
        prompt += (
            "\n\n(No original input was recorded for this version — treat every claim as "
            'unverifiable and mark it "Unverified" rather than assuming it is grounded.)'
        )

    agent = Agent(model=load_model(), system_prompt=system_prompt, tools=[])
    result = agent(prompt)
    raw_text = str(result)

    try:
        parsed = _parse_json_response(raw_text)
    except json.JSONDecodeError as exc:
        raise PipelineError(f"Evaluator for '{stage}' did not return valid JSON: {exc}. Raw output: {raw_text[:500]}")

    missing = [k for k in EVALUATOR_REQUIRED_KEYS if k not in parsed]
    if missing:
        raise PipelineError(f"Evaluator for '{stage}' output is missing required keys {missing}: {parsed}")

    # Deterministic cross-check: don't just trust the model's own
    # 'blocking_failures' list — verify every rubric row the data itself
    # marks blocking actually scored >= 3, and add it if the model missed one.
    required_blocking = pipeline_rubrics.blocking_ids(stage)
    scores = {r.get("id"): r.get("score") for r in parsed.get("rubric_scores", [])}
    for rid in required_blocking:
        score = scores.get(rid)
        if isinstance(score, (int, float)) and score < 3 and rid not in parsed["blocking_failures"]:
            parsed["blocking_failures"].append(rid)

    parsed["evaluated_version"] = target["version"]
    eval_iteration = len(pipeline_store.list_versions(feature_id, f"{stage}_eval")) + 1
    item = pipeline_store.put_version(
        feature_id, f"{stage}_eval", parsed,
        status="blocking_found" if parsed["blocking_failures"] else "clean",
        iteration=eval_iteration,
    )
    return _decimal_to_native(item)


BOUNCEBACK_CAP = 3  # mirrors REQ-R1.5's own precedent: "re-fetch loop capped at 3 rounds"

# Stages whose rubric marks at least one row sends_draft_back=True — these
# get the bounded auto-retry treatment automatically from run_stage (see
# _handle_action's run_stage branch), not just an advisory evaluator finding
# a human might miss. Computed from the rubric data itself (pipeline/
# rubrics.py), not hand-maintained here, so adding a sends_draft_back row to
# any stage's rubric is enough to opt that stage in — no second place to
# remember to update.
AUTO_BOUNCEBACK_STAGES = tuple(
    stage for stage in pipeline_rubrics.RUBRICS if pipeline_rubrics.bounce_back_ids(stage)
)


def run_stage_with_bounceback(
    feature_id: str, stage: str, brief: str | None = None, app_url: str | None = None
) -> dict:
    """Bounded auto-retry for any stage whose rubric has a sends_draft_back row.

    Originally Criteria-only (REQ-R2.2 "untestable criterion sends draft
    back", REQ-R2.5 "ownerless risk sends draft back"); generalized so
    Design's DES-R1.6 ("scope proportionality sends draft back" — an
    overbuilt design that invents infrastructure the criteria never asked
    for) gets the exact same treatment instead of only an advisory finding
    a human could miss at the approval gate.

    A send-it-back row is a stage's own explicit rule, not just a finding
    for a human to notice later — so a draft that trips one never reaches
    the human approval gate as-is: it's deterministically regenerated with
    the evaluator's own evidence fed back in, up to a bounded cap, the same
    "retry, then escalate to a human" shape as the self-healing loop.

    A draft that *doesn't* trip one of these still goes through the normal
    human approve/approve_item gate — this only stops a known-defective
    draft from ever reaching that gate, it never substitutes for it.
    """
    bounce_back_ids = pipeline_rubrics.bounce_back_ids(stage)
    attempts = []
    feedback = None

    for attempt in range(1, BOUNCEBACK_CAP + 1):
        item = run_stage(feature_id, stage, brief=brief, app_url=app_url, feedback=feedback)
        eval_item = run_evaluator(feature_id, stage)
        eval_artifact = eval_item["artifact"]
        tripped = [f for f in eval_artifact["blocking_failures"] if f in bounce_back_ids]
        attempts.append({
            "attempt": attempt,
            "stage_version": item["version"],
            "eval_version": eval_item["version"],
            "tripped_bounce_back_ids": tripped,
        })

        if not tripped:
            return {"status": "ready_for_human_review", "item": item, "attempts": attempts}

        evidence = [
            f"{row['id']}: {row.get('evidence', '')}"
            for row in eval_artifact.get("rubric_scores", [])
            if row.get("id") in tripped
        ]
        feedback = (
            "Your previous draft was automatically sent back WITHOUT reaching human review because it "
            f"tripped: {', '.join(tripped)}. Specific evidence from the independent evaluator — "
            + " | ".join(evidence) + " — fix exactly these issues, don't rewrite everything from scratch."
        )
        pipeline_store.set_status(feature_id, stage, item["version"], "auto_bounced_back")

    # Cap reached without a clean draft — surface this prominently to a human
    # rather than silently looping forever or silently dropping it (per the
    # brief: blocking rules auto-act only where there's no human in the loop;
    # once a human is involved, surface, don't auto-reject).
    pipeline_store.set_status(feature_id, stage, item["version"], "escalated_with_known_issues")
    return {"status": "escalated", "item": item, "attempts": attempts}


def run_criteria_with_bounceback(feature_id: str) -> dict:
    """Kept for the existing 'run_criteria_with_bounceback' action's exact
    response shape — delegates to the generalized run_stage_with_bounceback.
    """
    result = run_stage_with_bounceback(feature_id, "criteria")
    out = {"status": result["status"], "attempts": result["attempts"]}
    if result["status"] == "ready_for_human_review":
        out["version"] = result["item"]["version"]
    return out


# Stages a human can have an interactive discussion with before finalizing,
# rather than only ever seeing a one-shot generation to approve/reject. Starts
# with the stages whose previous-stage grounding is a simple direct lookup
# (see run_stage's generic `else` branch) — Build/Review/Test/Deploy/Operate
# have bespoke, multi-source grounding not worth replicating for a first cut.
CONVERSATION_STAGES = ("scope", "stories", "criteria", "design")

CONVERSATION_JSON_INSTRUCTION = (
    "\n\nRespond with a single JSON object only — no prose, no markdown fences. Shape: "
    '{"reasoning": str, "answer": str, "options": [str]}'
)

CONVERSATION_SYSTEM_SUFFIX = (
    "\n\nYou are now in an interactive discussion with a human about this stage's "
    "output, before anything is finalized — not a one-shot generation. On every turn: "
    "explain your thinking plainly in 'reasoning' (why you're suggesting what you're "
    "suggesting, what you're genuinely unsure about), give your actual answer or "
    "content in 'answer', and if there's a real decision point, list the concrete "
    "choices in 'options' (an empty list if there is nothing to choose between). "
    "Respond only to what the human just said, using the conversation so far for "
    "context. Ground every claim in the seed context you were given when this "
    "conversation started — do not invent scope or requirements that aren't in it."
    + CONVERSATION_JSON_INSTRUCTION
)


def _conversation_grounding(feature_id: str, stage: str) -> dict:
    if stage not in CONVERSATION_STAGES:
        raise PipelineError(
            f"Conversational checkpoints aren't wired up for stage '{stage}' yet. "
            f"Supported: {', '.join(CONVERSATION_STAGES)}."
        )
    prev_stage = PREVIOUS_STAGE[stage]
    approved = pipeline_store.latest_approved_version(feature_id, prev_stage)
    if approved is None:
        raise PipelineError(
            f"Stage '{stage}' needs an approved '{prev_stage}' artifact first to ground a "
            f"discussion against — none found for feature '{feature_id}'."
        )
    return _decimal_to_native(approved["artifact"])


def start_conversation(feature_id: str, stage: str) -> dict:
    """Open a discussion thread for a stage, seeded with the same grounding
    material `run_stage` would have given a one-shot generator call.
    """
    grounding = _conversation_grounding(feature_id, stage)
    conv_number = pipeline_store.start_conversation(feature_id, stage, seed_context=grounding)
    return {"conv_number": conv_number, "seed_context": grounding}


def run_conversation_turn(feature_id: str, stage: str, conv_number: int, human_message: str) -> dict:
    """One turn of an interactive discussion at a stage checkpoint.

    Unlike `run_stage` (a fresh, stateless agent every call, by design), a
    conversation deliberately keeps its full history — reconstructed from
    the store on every turn, since each action call is a separate,
    stateless invocation — so the human never has to re-explain context.
    """
    conv = pipeline_store.get_conversation(feature_id, stage, conv_number)
    if conv is None:
        raise PipelineError(f"No conversation {conv_number} found for stage '{stage}', feature '{feature_id}'.")
    if conv.get("status") == "finalized":
        raise PipelineError(f"Conversation {conv_number} for stage '{stage}' is already finalized — start a new one.")

    seed_context = _decimal_to_native(conv.get("seed_context", {}))
    prior_turns = pipeline_store.list_turns(feature_id, stage, conv_number)

    messages = [
        {
            "role": "user",
            "content": [{"text": f"Seed context for this discussion:\n{json.dumps(seed_context, indent=2)}"}],
        },
        {
            "role": "assistant",
            "content": [{"text": json.dumps(
                {"reasoning": "Reviewed the seed context.", "answer": "Ready to discuss.", "options": []}
            )}],
        },
    ]
    for turn in prior_turns:
        if turn["speaker"] == "human":
            messages.append({"role": "user", "content": [{"text": turn["content"]}]})
        else:
            messages.append({"role": "assistant", "content": [{"text": json.dumps({
                "reasoning": turn.get("reasoning", ""),
                "answer": turn.get("content", ""),
                "options": _decimal_to_native(turn.get("options", [])),
            })}]})

    system_prompt = STAGE_CONFIG[stage]["system_prompt"] + CONVERSATION_SYSTEM_SUFFIX
    agent = Agent(model=load_model(), system_prompt=system_prompt, tools=[], messages=messages)
    result = agent(human_message)
    raw_text = str(result)

    try:
        parsed = _parse_json_response(raw_text)
    except json.JSONDecodeError as exc:
        raise PipelineError(f"Conversation turn did not return valid JSON: {exc}. Raw output: {raw_text[:500]}")

    pipeline_store.add_turn(feature_id, stage, conv_number, speaker="human", content=human_message)
    turn_item = pipeline_store.add_turn(
        feature_id, stage, conv_number,
        speaker="agent",
        content=parsed.get("answer", ""),
        reasoning=parsed.get("reasoning", ""),
        options=parsed.get("options", []),
    )
    return _decimal_to_native(turn_item)


def finalize_conversation(
    feature_id: str, stage: str, conv_number: int, artifact: dict, approved_by: str | None = None
) -> dict:
    """Close a discussion by writing its agreed-upon result as the stage's
    real, approved artifact version — a human decides the talk is done; the
    conversation itself never silently becomes the record.
    """
    if stage not in CONVERSATION_STAGES:
        raise PipelineError(f"Conversational checkpoints aren't wired up for stage '{stage}' yet.")
    cfg = STAGE_CONFIG[stage]
    missing = [k for k in cfg["required_keys"] if k not in artifact]
    if missing:
        raise PipelineError(f"Finalized artifact for stage '{stage}' is missing required keys {missing}.")
    item = pipeline_store.finalize_conversation(feature_id, stage, conv_number, artifact, approved_by=approved_by)
    return _decimal_to_native(item)


def _failing_criteria(test_artifact: dict) -> list[dict]:
    return [
        {"criterion_id": r.get("criterion_id"), "detail": r.get("detail", "")}
        for r in test_artifact.get("results", [])
        if r.get("status") != "pass"
    ]


def run_self_healing_loop(feature_id: str) -> dict:
    """Deterministic Build<->Test loop — the brief's self-healing requirement.

    This function owns all control flow; it is not an LLM decision. Build
    and Test are invoked only as single-step generator/evaluator workers via
    `run_stage` — this orchestrator reads their stored, tool-executed
    results and decides whether to continue, roll back, or escalate.

    Entry condition: an approved 'review' artifact must already exist (the
    one-time human gate on the original build) — `run_stage("test", ...)`
    enforces that itself. Within the loop, Build/Test iterate automatically
    without a fresh human approval per attempt, per the brief's "without
    manual developer intervention."

    A real, deterministic static-security scan (pipeline.security_scan — the
    same one the standalone Review stage uses) also runs after every Build
    attempt here. Without this, Build could "fix" a failing test by
    introducing a hardcoded secret or an eval() call, tests would pass, and
    the loop would call it "healed" with zero human ever seeing it — there is
    no Review stage inside this loop to catch it otherwise. A blocking
    finding (critical/high) is treated exactly like a regression: the
    attempt is rolled back and the loop keeps trying, it never gets to call
    itself "healed" while one is open.

    Each attempt is logged as its own version under the 'self_heal'
    pseudo-stage via the existing versioned-item store — grounded in the
    real test results, real stack trace, and real scan findings for that
    attempt, not just a pass/fail boolean — so the loop report (total loops,
    per-attempt outcome, stop reason) is just a query over data this
    function already persists, and `pipeline.self_heal_report` can render a
    real incident log straight from it.
    """
    workspace_dir = pipeline_workspace.get_workspace(feature_id)
    last_good_commit = pipeline_workspace.current_commit(feature_id)
    prev_results: list | None = None
    best_passing = -1
    stall_count = 0
    attempts = []

    # Run-level marker, separate from the per-attempt 'self_heal' versions
    # below. This whole function can run for several minutes (up to LOOP_CAP
    # Build+Test attempts) — long enough that a caller invoking this over
    # HTTP (the invoke-proxy Lambda) dispatches it asynchronously and expects
    # a polling UI to watch progress via get_state instead of waiting on this
    # function's return value. That polling needs one clear signal for
    # "is a loop currently in flight for this feature", which per-attempt
    # records alone don't give — there's no 'self_heal' version at all until
    # the first attempt finishes, and no way to tell "still running" from
    # "nothing has started" by looking at old attempts alone.
    run_marker = pipeline_store.put_version(feature_id, "self_heal_run", {"status": "running"}, status="running")
    run_version = run_marker["version"]

    def _finish(status: str, reason: str) -> dict:
        incident_log = self_heal_report.render_self_heal_log(feature_id, attempts, status, reason)
        pipeline_store.set_status(feature_id, "self_heal_run", run_version, status)
        return {"status": status, "reason": reason, "attempts": attempts, "incident_log_markdown": incident_log}

    for attempt in range(1, LOOP_CAP + 1):
        try:
            build_item = run_stage(feature_id, "build")
            test_item = run_stage(feature_id, "test")
        except PipelineError as exc:
            record = {"attempt": attempt, "stop_reason": "loop_cap_reached", "error": str(exc)}
            attempts.append(record)
            pipeline_store.put_version(feature_id, "self_heal", record, status="escalated", iteration=attempt)
            return _finish("escalated", "loop_cap_reached")

        test_artifact = test_item["artifact"]
        results = test_artifact.get("results", [])
        all_passed = bool(test_artifact.get("all_passed"))
        passing = _passing_count(test_artifact)
        commit_sha = build_item["artifact"].get("commit_sha")
        regressed = _detect_regression(prev_results, results)

        static_findings = security_scan.scan_workspace(workspace_dir)
        security_blocking = security_scan.has_blocking_finding(static_findings)

        stack_traces = test_artifact.get("stack_traces", [])

        record = {
            "attempt": attempt,
            "build_version": build_item["version"],
            "test_version": test_item["version"],
            "commit_sha": commit_sha,
            "build_summary": build_item["artifact"].get("summary", ""),
            "passing": passing,
            "total": len(results),
            "all_passed": all_passed,
            "regressed": regressed,
            "failing_criteria": _failing_criteria(test_artifact),
            "stack_trace_excerpt": stack_traces[0] if stack_traces else None,
            "security_findings": static_findings,
            "security_blocking": security_blocking,
        }

        if all_passed and not regressed and not security_blocking:
            pipeline_store.set_status(feature_id, "test", test_item["version"], "approved", approved_by="self-healing-loop")
            record["stop_reason"] = "healed"
            attempts.append(record)
            pipeline_store.put_version(feature_id, "self_heal", record, status="healed", iteration=attempt)
            return _finish("healed", None)

        if regressed:
            pipeline_workspace.rollback_to(feature_id, last_good_commit)
            record["rolled_back_to"] = last_good_commit
            record["stop_reason"] = None
            attempts.append(record)
            pipeline_store.put_version(feature_id, "self_heal", record, status="regressed_rolled_back", iteration=attempt)
            # Don't update best_passing/prev_results from a rolled-back attempt — the
            # next iteration retries an alternate fix from the last known-good commit.
            continue

        if security_blocking:
            pipeline_workspace.rollback_to(feature_id, last_good_commit)
            record["rolled_back_to"] = last_good_commit
            record["stop_reason"] = None
            attempts.append(record)
            pipeline_store.put_version(feature_id, "self_heal", record, status="security_blocked_rolled_back", iteration=attempt)
            # Same reasoning as a regression: a security-blocking commit must never
            # become the new baseline, so best_passing/prev_results aren't updated.
            continue

        if passing > best_passing:
            best_passing = passing
            stall_count = 0
            if commit_sha:
                last_good_commit = commit_sha
        else:
            stall_count += 1

        prev_results = results
        attempts.append(record)
        pipeline_store.put_version(feature_id, "self_heal", record, status="retrying", iteration=attempt)

        if stall_count >= SELF_HEAL_STALL_LIMIT:
            pipeline_store.set_status(feature_id, "test", test_item["version"], "escalated", approved_by="self-healing-loop")
            record["stop_reason"] = "no_progress"
            return _finish("escalated", "no_progress")

    pipeline_store.set_status(feature_id, "test", test_item["version"], "escalated", approved_by="self-healing-loop")
    return _finish("escalated", "loop_cap_reached")


def _handle_action(payload: dict) -> dict:
    action = payload.get("action")
    feature_id = payload.get("feature_id")

    if action == "run_stage":
        stage = payload.get("stage")
        brief = payload.get("brief")
        app_url = payload.get("app_url")
        feedback = payload.get("feedback")
        try:
            # A human-supplied 'feedback' (rejecting a specific prior draft)
            # always takes the single-shot path — the bounce-back loop is
            # for the automated, no-human-involved-yet first pass, not a
            # substitute for a human's own bounce-back on a version they've
            # actually looked at.
            if stage in AUTO_BOUNCEBACK_STAGES and not feedback:
                result = run_stage_with_bounceback(feature_id, stage, brief=brief, app_url=app_url)
                return {
                    "ok": True,
                    "item": result["item"],
                    "bounceback_status": result["status"],
                    "bounceback_attempts": result["attempts"],
                }
            item = run_stage(feature_id, stage, brief=brief, app_url=app_url, feedback=feedback)
            return {"ok": True, "item": item}
        except PipelineError as exc:
            return {"ok": False, "error": str(exc)}

    if action == "run_direct_task":
        instruction = payload.get("instruction")
        if not instruction:
            return {"ok": False, "error": "run_direct_task requires an 'instruction'"}
        try:
            result = run_direct_task(feature_id, instruction)
            return {"ok": True, "result": result}
        except Exception as exc:  # noqa: BLE001 - surface clone/agent/commit failures as JSON, not a 500
            return {"ok": False, "error": str(exc)}

    if action == "set_repo_url":
        repo_url = payload.get("repo_url")
        if not repo_url:
            return {"ok": False, "error": "repo_url is required"}
        # Deterministic config, not a generated artifact — written straight
        # through as approved so pipeline_workspace.get_workspace can read it
        # back for this feature_id instead of the single global
        # LOOPCORE_REPO_URL env var. See pipeline/workspace.py's
        # _resolve_repo_url.
        item = pipeline_store.put_version(feature_id, "project_config", {"repo_url": repo_url}, status="approved")
        return {"ok": True, "item": _decimal_to_native(item)}

    if action == "reset_stage":
        stage = payload.get("stage")
        if stage not in STAGE_CONFIG:
            return {"ok": False, "error": f"Unknown stage '{stage}'. Valid stages: {STAGE_ORDER}"}
        # Explicit human decision to clear a stage stuck at LOOP_CAP with no
        # approved version — not something the pipeline ever does on its own.
        deleted = pipeline_store.delete_stage_versions(feature_id, stage)
        return {"ok": True, "feature_id": feature_id, "stage": stage, "deleted": deleted}

    if action in ("approve", "reject"):
        stage = payload.get("stage")
        version = payload.get("version")
        approved_by = payload.get("approved_by", "unknown")
        status = "approved" if action == "approve" else "rejected"
        pipeline_store.set_status(feature_id, stage, version, status, approved_by=approved_by)
        return {"ok": True, "feature_id": feature_id, "stage": stage, "version": version, "status": status}

    if action == "approve_item":
        stage = payload.get("stage")
        version = payload.get("version")
        item_id = payload.get("item_id")
        decision = payload.get("decision")
        approved_by = payload.get("approved_by", "unknown")
        schema = ITEM_SCHEMA.get(stage)
        if schema is None:
            return {
                "ok": False,
                "error": f"Per-item approval isn't defined for stage '{stage}'. Supported: {list(ITEM_SCHEMA)}.",
            }
        status = "approved" if decision == "approve" else "rejected"
        try:
            item = pipeline_store.set_item_status(
                feature_id, stage, version, schema["list_key"], schema["item_id_field"],
                item_id, status, approved_by=approved_by,
            )
            return {"ok": True, "item": _decimal_to_native(item)}
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}

    if action == "lock_scope":
        version = payload.get("version")
        approved_by = payload.get("approved_by", "unknown")
        try:
            item = pipeline_store.lock_scope(feature_id, version, approved_by=approved_by)
            return {"ok": True, "item": _decimal_to_native(item)}
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}

    if action == "start_conversation":
        stage = payload.get("stage")
        try:
            result = start_conversation(feature_id, stage)
            return {"ok": True, **_decimal_to_native(result)}
        except PipelineError as exc:
            return {"ok": False, "error": str(exc)}

    if action == "send_message":
        stage = payload.get("stage")
        conv_number = payload.get("conv_number")
        message = payload.get("message")
        try:
            turn = run_conversation_turn(feature_id, stage, conv_number, message)
            return {"ok": True, "turn": turn}
        except PipelineError as exc:
            return {"ok": False, "error": str(exc)}

    if action == "finalize_conversation":
        stage = payload.get("stage")
        conv_number = payload.get("conv_number")
        artifact = payload.get("artifact")
        approved_by = payload.get("approved_by", "unknown")
        try:
            item = finalize_conversation(feature_id, stage, conv_number, artifact, approved_by=approved_by)
            return {"ok": True, "item": item}
        except PipelineError as exc:
            return {"ok": False, "error": str(exc)}

    if action == "run_criteria_with_bounceback":
        try:
            result = run_criteria_with_bounceback(feature_id)
            return {"ok": True, **_decimal_to_native(result)}
        except PipelineError as exc:
            return {"ok": False, "error": str(exc)}

    if action == "run_evaluator":
        stage = payload.get("stage")
        try:
            item = run_evaluator(feature_id, stage)
            return {"ok": True, "item": item}
        except PipelineError as exc:
            return {"ok": False, "error": str(exc)}

    if action == "run_self_healing_loop":
        try:
            result = run_self_healing_loop(feature_id)
            return {"ok": True, **_decimal_to_native(result)}
        except PipelineError as exc:
            return {"ok": False, "error": str(exc)}

    if action == "get_state":
        items = pipeline_store.get_full_state(feature_id)
        return {"ok": True, "feature_id": feature_id, "items": _decimal_to_native(items)}

    if action == "get_loop_report":
        report = pipeline_report.build_loop_report(feature_id)
        return {"ok": True, **_decimal_to_native(report)}

    if action == "get_traceability_matrix":
        matrix = pipeline_report.build_traceability_matrix(feature_id)
        return {"ok": True, **_decimal_to_native(matrix)}

    return {
        "ok": False,
        "error": f"Unknown action '{action}'. Expected run_stage | run_direct_task | approve | reject | "
        "approve_item | lock_scope | set_repo_url | reset_stage | start_conversation | send_message | "
        "finalize_conversation | run_evaluator | run_criteria_with_bounceback | run_self_healing_loop | "
        "get_state | get_loop_report | get_traceability_matrix.",
    }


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
