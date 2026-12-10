"""Renders the Review stage's structured artifact into a human-readable
review-findings.md report for the Product Owner + Code Owner sign-off gate.

The structured JSON (stored in DynamoDB via pipeline.store) stays the
source of truth; this module is a pure, side-effect-free formatter on top
of it so the dashboard, CLI, or a file export can all render the same
report consistently.
"""


def _bullet_list(items, empty_label):
    if not items:
        return f"_{empty_label}_\n"
    return "\n".join(f"- {line}" for line in items) + "\n"


def render_review_markdown(feature_id: str, version: int, artifact: dict) -> str:
    decision = artifact.get("decision_recommendation", "unknown")
    rationale = artifact.get("rationale", "")

    coverage_lines = [
        f"**{c.get('story_id', '?')}** — `{c.get('status', '?')}` — {c.get('detail', '')}"
        for c in artifact.get("criteria_coverage", [])
    ]

    code_finding_lines = [
        f"**[{f.get('severity', '?').upper()}]** {f.get('detail', '')}"
        for f in artifact.get("code_findings", [])
    ]

    contract_lines = [
        f"**{c.get('contract', '?')}** — `{c.get('status', '?')}` — {c.get('detail', '')}"
        for c in artifact.get("contract_compliance", [])
    ]

    app_validation = artifact.get("app_validation", {}) or {}
    attempted = app_validation.get("attempted", False)
    url = app_validation.get("url") or "(none provided)"
    check_lines = [
        f"**{c.get('criterion', '?')}** — `{c.get('result', '?')}` — "
        f"screenshot: {c.get('screenshot_note', 'n/a')}"
        for c in app_validation.get("checks", [])
    ]

    other_finding_lines = [
        f"**[{f.get('severity', '?').upper()}]** {f.get('detail', '')}"
        for f in artifact.get("findings", [])
    ]

    lines = [
        f"# Review Findings — {feature_id} (v{version})",
        "",
        "## Recommended Decision",
        "",
        f"**{decision.upper()}** — {rationale}",
        "",
        "_This is the agent's recommendation only. The actual signed review "
        "decision is made by the Product Owner + Code Owner via the pipeline's "
        "approve/reject gate._",
        "",
        "## Acceptance Criteria Coverage",
        "",
        _bullet_list(coverage_lines, "No criteria coverage reported."),
        "## Code & Security Evidence",
        "",
        _bullet_list(code_finding_lines, "No code findings."),
        "## Design Contract Compliance",
        "",
        _bullet_list(contract_lines, "No contract compliance reported."),
        "## Running Application Validation",
        "",
        f"- Attempted: `{attempted}`",
        f"- URL checked: `{url}`",
        "",
        _bullet_list(check_lines, "No running-application checks were performed."),
        "## Other Findings",
        "",
        _bullet_list(other_finding_lines, "No other findings."),
    ]
    return "\n".join(lines)
