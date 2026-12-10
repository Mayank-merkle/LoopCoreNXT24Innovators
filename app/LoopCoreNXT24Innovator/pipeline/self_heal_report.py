"""Renders the self-healing loop's attempt history into a human-readable
incident log — what broke, what each attempt actually tried, and whether the
same problem persisted or a new one appeared.

Pure, deterministic formatter over the attempt records `main.run_self_healing_loop`
already persists (same pattern as pipeline.review_report) — no LLM narration, so
every line traces back to a real stored fact (a real commit sha, a real test
result, a real static-scan finding), not a plausible-sounding summary.
"""

_STACK_TRACE_LIMIT = 800


def _failing_ids(record: dict) -> set:
    return {c["criterion_id"] for c in record.get("failing_criteria", [])}


def _attempt_section(record: dict, prev_record: dict | None) -> str:
    lines = [f"## Attempt {record['attempt']}" + (" (initial)" if prev_record is None else "")]

    commit = record.get("commit_sha") or "(no commit — nothing was written)"
    lines.append(f"- Build: commit `{commit}` — \"{record.get('build_summary', '')}\"")
    lines.append(f"- Test result: {record.get('passing', 0)}/{record.get('total', 0)} criteria passing")

    failing = record.get("failing_criteria", [])
    if failing:
        lines.append("- Failing criteria:")
        prev_failing = _failing_ids(prev_record) if prev_record else set()
        for c in failing:
            cid = c.get("criterion_id", "?")
            status_note = ""
            if prev_record is not None:
                status_note = " (still failing — unresolved from a prior attempt)" if cid in prev_failing else " (new)"
            lines.append(f"  - **{cid}**{status_note}: {c.get('detail', '')}")
    else:
        lines.append("- Failing criteria: none")

    if prev_record is not None:
        prev_failing = _failing_ids(prev_record)
        curr_failing = _failing_ids(record)
        fixed = prev_failing - curr_failing
        if fixed:
            lines.append(f"- Newly fixed since attempt {prev_record['attempt']}: {', '.join(sorted(fixed))}")

    stack_trace = record.get("stack_trace_excerpt")
    if stack_trace:
        lines.append("- Stack trace excerpt:")
        lines.append("```")
        lines.append(stack_trace[:_STACK_TRACE_LIMIT])
        lines.append("```")

    security_findings = record.get("security_findings", [])
    if security_findings:
        lines.append(f"- Security scan: {len(security_findings)} finding(s)" + (" — BLOCKING" if record.get("security_blocking") else ""))
        for f in security_findings:
            lines.append(f"  - **[{f.get('severity', '?').upper()}]** {f.get('rule', '?')} — {f.get('file', '?')}:{f.get('line', '?')} — `{f.get('excerpt', '')}`")
    else:
        lines.append("- Security scan: clean")

    if record.get("regressed"):
        lines.append(f"- Outcome: **regression detected** — rolled back to `{record.get('rolled_back_to')}`")
    elif record.get("security_blocking"):
        lines.append(f"- Outcome: **security-blocking finding** — rolled back to `{record.get('rolled_back_to')}`")
    elif record.get("stop_reason") == "healed":
        lines.append("- Outcome: **all criteria passing, no regression, no blocking finding — healed**")
    elif record.get("stop_reason") == "no_progress":
        lines.append("- Outcome: no improvement over best attempt so far — stall counted")
    else:
        lines.append("- Outcome: continuing (no regression, no blocking finding, not yet fully passing)")

    return "\n".join(lines)


def render_self_heal_log(feature_id: str, attempts: list[dict], final_status: str | None = None, final_reason: str | None = None) -> str:
    if not attempts:
        return f"# Self-Healing Loop Log — {feature_id}\n\nNo attempts were completed."

    sections = [f"# Self-Healing Loop Log — {feature_id}", ""]
    prev = None
    for record in attempts:
        sections.append(_attempt_section(record, prev))
        sections.append("")
        prev = record

    sections.append("## Final Outcome")
    if final_status:
        sections.append(f"**{final_status.upper()}**" + (f" — {final_reason}" if final_reason else ""))
    sections.append("")
    return "\n".join(sections)
