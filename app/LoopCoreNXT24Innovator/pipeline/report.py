"""Read-only aggregations over the versioned store.

Both the loop report and the traceability matrix are pure queries over data
`pipeline.store` and `main.run_self_healing_loop` already persist — no new
storage, so these can't drift from what actually happened.
"""

from decimal import Decimal

from pipeline import store as pipeline_store
from pipeline import self_heal_report
from pipeline.stages import STAGE_ORDER

ESCALATION_STATUSES = {"escalated", "regressed_rolled_back", "security_blocked_rolled_back"}


def _decimal_to_native(obj):
    if isinstance(obj, Decimal):
        return int(obj) if obj % 1 == 0 else float(obj)
    if isinstance(obj, dict):
        return {k: _decimal_to_native(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_decimal_to_native(v) for v in obj]
    return obj


def build_loop_report(feature_id: str) -> dict:
    """Total loops, iteration counts per stage, stop reasons, escalation points.

    Satisfies the brief's "Comprehensive loop report" demo requirement:
    total loops; precise iteration counts per state; explicit exit
    criteria; escalation points; supporting test results.
    """
    per_stage = {}
    for stage in STAGE_ORDER:
        versions = pipeline_store.list_versions(feature_id, stage)
        per_stage[stage] = {
            "iterations": len(versions),
            "latest_status": versions[-1]["status"] if versions else None,
        }

    self_heal_versions = pipeline_store.list_versions(feature_id, "self_heal")
    escalations = [v for v in self_heal_versions if v.get("status") in ESCALATION_STATUSES]
    final = self_heal_versions[-1] if self_heal_versions else None

    latest_test = pipeline_store.latest_version(feature_id, "test")
    attempt_records = [_decimal_to_native(v.get("artifact")) for v in self_heal_versions]
    exit_status = final.get("status") if final else "not_run"
    exit_reason = (final.get("artifact") or {}).get("stop_reason") if final else None

    return {
        "feature_id": feature_id,
        "per_stage_iterations": per_stage,
        "self_healing_loop": {
            "total_attempts": len(self_heal_versions),
            "attempts": attempt_records,
            "exit_status": exit_status,
            "exit_reason": exit_reason,
            "escalation_points": [
                {"iteration": v.get("iteration"), "status": v.get("status"), "detail": v.get("artifact")}
                for v in escalations
            ],
            # Recomputed from the same stored attempt records every time, not
            # a frozen copy — so it can't drift from what's actually in the store.
            "incident_log_markdown": self_heal_report.render_self_heal_log(
                feature_id, attempt_records, exit_status, exit_reason
            ),
        },
        "latest_test_result": latest_test.get("artifact") if latest_test else None,
    }


def human_override_rate(feature_id: str) -> dict:
    """Fraction of human gate decisions that were rejections, from the
    existing approve/reject history — OPS-R3's "human override rate, from
    the gate rejection log." Computed deterministically, not estimated.
    """
    approved = rejected = 0
    for stage in STAGE_ORDER:
        for v in pipeline_store.list_versions(feature_id, stage):
            if v.get("status") == "approved":
                approved += 1
            elif v.get("status") == "rejected":
                rejected += 1
    total = approved + rejected
    return {
        "approved": approved,
        "rejected": rejected,
        "rate": (rejected / total) if total else None,
    }


def build_traceability_matrix(feature_id: str) -> dict:
    """Story -> criteria -> build -> test -> review join, by stable id.

    Scope, Stories, and Criteria stages each assign their own items a
    stable id ("SC-1", "US-1", "AC-1"), and Test reports results keyed by
    the exact criterion id it was given — so this join is exact, not a
    text-similarity guess.
    """
    stories_v = pipeline_store.latest_approved_version(feature_id, "stories")
    criteria_v = pipeline_store.latest_approved_version(feature_id, "criteria")
    review_v = pipeline_store.latest_approved_version(feature_id, "review")
    test_v = pipeline_store.latest_version(feature_id, "test")
    build_v = pipeline_store.latest_version(feature_id, "build")

    stories = (stories_v or {}).get("artifact", {}).get("stories", [])
    all_criteria = (criteria_v or {}).get("artifact", {}).get("criteria", [])
    criteria_coverage = (review_v or {}).get("artifact", {}).get("criteria_coverage", [])
    test_results = (test_v or {}).get("artifact", {}).get("results", [])
    test_by_criterion_id = {t.get("criterion_id"): t for t in test_results}

    rows = []
    for story in stories:
        story_id = story.get("id")
        story_criteria = [c for c in all_criteria if c.get("story_id") == story_id]
        coverage = next((c for c in criteria_coverage if c.get("story_id") == story_id), None)
        criteria_rows = [
            {
                **criterion,
                "test_result": test_by_criterion_id.get(criterion.get("id")),
            }
            for criterion in story_criteria
        ]
        rows.append({
            "story_id": story_id,
            "story": story.get("story"),
            "scope_item": story.get("scope_item"),
            "criteria": criteria_rows,
            "review_coverage": coverage,
        })

    return {
        "feature_id": feature_id,
        "rows": rows,
        "build_commit": (build_v or {}).get("artifact", {}).get("commit_sha"),
        "review_decision": (review_v or {}).get("artifact", {}).get("decision_recommendation"),
    }
