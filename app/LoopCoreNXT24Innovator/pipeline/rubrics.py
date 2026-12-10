"""Rubric rows from Rubrics.pdf, keyed by the pipeline stage they score.

Transcribed as data (not prose baked into a prompt) so a blocking finding
can be checked deterministically by code, not trusted to an LLM's own
"blocking_failure" self-report. Only Research and Design are wired to an
evaluator pass today (see main.run_evaluator) — the rest are captured here
so extending the pass to another stage is a one-line addition, not a
re-transcription.
"""

RUBRICS = {
    "research": [
        {"id": "REQ-R1.1", "dimension": "Research and Evidence", "criterion": "Source quality",
         "note": "Official, versioned, citable sources captured with links.", "blocking": False},
        {"id": "REQ-R1.2", "dimension": "Research and Evidence", "criterion": "Coverage",
         "note": "Standards, competitors, failure modes and security.", "blocking": False},
        {"id": "REQ-R1.3", "dimension": "Research and Evidence", "criterion": "Recency and relevance",
         "note": "", "blocking": False},
        {"id": "REQ-R1.4", "dimension": "Research and Evidence", "criterion": "Bias and perspectives",
         "note": "Show conflicting viewpoints where found.", "blocking": False},
        {"id": "REQ-R1.5", "dimension": "Research and Evidence", "criterion": "Gap reporting",
         "note": "Missing items listed and ranked; re-fetch loop capped at 3 rounds.", "blocking": False},
    ],
    "criteria": [
        {"id": "REQ-R2.1", "dimension": "The Specification", "criterion": "Completeness",
         "note": "Includes security and observability dimensions.", "blocking": False},
        {"id": "REQ-R2.2", "dimension": "The Specification", "criterion": "Testability",
         "note": "Every criterion as a BDD scenario. Untestable criterion sends draft back.",
         "blocking": True, "sends_draft_back": True},
        {"id": "REQ-R2.3", "dimension": "The Specification", "criterion": "Standards alignment",
         "note": "", "blocking": False},
        {"id": "REQ-R2.4", "dimension": "The Specification", "criterion": "Clarity",
         "note": "", "blocking": False},
        {"id": "REQ-R2.5", "dimension": "The Specification", "criterion": "Risk and security",
         "note": "Each risk needs mitigation and owner; ownerless risk sends draft back.",
         "blocking": True, "sends_draft_back": True},
    ],
    "design": [
        {"id": "DES-R1.1", "dimension": "Traceability and Build-Readiness", "criterion": "Spec traceability",
         "note": "Critical dimension.", "blocking": True},
        {"id": "DES-R1.2", "dimension": "Traceability and Build-Readiness", "criterion": "Implementability",
         "note": "", "blocking": False},
        {"id": "DES-R1.3", "dimension": "Traceability and Build-Readiness", "criterion": "Risk coverage",
         "note": "Each Step 1 risk addressed in design.", "blocking": False},
        {"id": "DES-R1.4", "dimension": "Traceability and Build-Readiness", "criterion": "Task graph quality",
         "note": "Task graph drives Build; essential.", "blocking": True},
        {"id": "DES-R1.5", "dimension": "Traceability and Build-Readiness", "criterion": "Open decisions",
         "note": "Listed with options and owners.", "blocking": False},
        {"id": "DES-R1.6", "dimension": "Traceability and Build-Readiness", "criterion": "Scope proportionality",
         "note": "The task graph, architecture, and technology choices must be proportionate to what the "
         "criteria actually ask for. For every new library, framework, or runtime dependency the design "
         "introduces that is not already implied by the existing codebase, ask literally: does a criterion's "
         "own given/when/then wording require this specific technology, or would the simplest possible "
         "implementation (plain language-native constructs, no new dependency) already satisfy that exact "
         "wording? If the simpler version would satisfy the criterion, the fancier one is scope creep — full "
         "stop — even when a risk the Criteria stage listed could plausibly benefit from it. A listed risk "
         "licenses a mitigation that's proportionate to the risk's own stated severity (e.g. a code comment, "
         "a simple guard clause, a monitoring note for a human to act on later), not a new third-party "
         "library or subsystem — 'this could help with a risk' is not sufficient justification by itself, "
         "and is exactly the rationalization that lets scope creep through dressed up as rigor. Score 1 if "
         "the design introduces any dependency or pattern a criterion's literal wording didn't require, "
         "regardless of whether it's well-designed, internally consistent, or arguably useful. Sends draft "
         "back.",
         "blocking": True, "sends_draft_back": True},
        {"id": "DES-R2.1", "dimension": "Frontend and Visual Design", "criterion": "Design system adherence",
         "note": "Adopt one existing design system.", "blocking": False},
        {"id": "DES-R2.2", "dimension": "Frontend and Visual Design", "criterion": "New component proposals",
         "note": "Approval at human gate.", "blocking": False},
        {"id": "DES-R2.3", "dimension": "Frontend and Visual Design", "criterion": "Accessibility",
         "note": "Basic automated checks.", "blocking": False},
        {"id": "DES-R3.1", "dimension": "Backend and Architecture", "criterion": "API contracts",
         "note": "Contract-first; binding for Build.", "blocking": False},
        {"id": "DES-R3.2", "dimension": "Backend and Architecture", "criterion": "Data models and integrity",
         "note": "", "blocking": False},
        {"id": "DES-R3.3", "dimension": "Backend and Architecture", "criterion": "Separation of concerns",
         "note": "", "blocking": False},
    ],
    "build": [
        {"id": "BLD-R1.1", "dimension": "Spec and Design Compliance", "criterion": "Acceptance criteria coverage",
         "note": "", "blocking": False},
        {"id": "BLD-R1.2", "dimension": "Spec and Design Compliance", "criterion": "Design fidelity (frontend)",
         "note": "Blocking: score below 3 blocks merge.", "blocking": True},
        {"id": "BLD-R1.3", "dimension": "Spec and Design Compliance", "criterion": "Contract compliance (backend)",
         "note": "", "blocking": False},
        {"id": "BLD-R1.4", "dimension": "Spec and Design Compliance", "criterion": "Scope adherence",
         "note": "Blocking with spec compliance: score below 3 blocks merge.", "blocking": True},
        {"id": "BLD-R2.1", "dimension": "Code Quality and Maintainability", "criterion": "Readability and structure",
         "note": "Evidence required for any score of 3 or below.", "blocking": False},
        {"id": "BLD-R2.2", "dimension": "Code Quality and Maintainability", "criterion": "Separation of concerns",
         "note": "", "blocking": False},
        {"id": "BLD-R2.3", "dimension": "Code Quality and Maintainability", "criterion": "Error handling",
         "note": "", "blocking": False},
        {"id": "BLD-R2.4", "dimension": "Code Quality and Maintainability", "criterion": "Consistency with codebase",
         "note": "", "blocking": False},
        {"id": "BLD-R3.1", "dimension": "Test Quality and Coverage", "criterion": "Test meaningfulness",
         "note": "", "blocking": False},
        {"id": "BLD-R3.2", "dimension": "Test Quality and Coverage", "criterion": "Coverage of critical paths",
         "note": "", "blocking": False},
        {"id": "BLD-R3.3", "dimension": "Test Quality and Coverage", "criterion": "Test reliability",
         "note": "", "blocking": False},
        {"id": "BLD-R3.4", "dimension": "Test Quality and Coverage", "criterion": "Contract and integration tests",
         "note": "Contract tests against the API spec.", "blocking": False},
        {"id": "BLD-R4.1", "dimension": "Frontend-Specific Quality", "criterion": "Design system adherence",
         "note": "", "blocking": False},
        {"id": "BLD-R4.2", "dimension": "Frontend-Specific Quality", "criterion": "Accessibility",
         "note": "", "blocking": False},
        {"id": "BLD-R4.3", "dimension": "Frontend-Specific Quality", "criterion": "Responsive behavior",
         "note": "Two defined breakpoints (desktop, mobile).", "blocking": False},
        {"id": "BLD-R4.4", "dimension": "Frontend-Specific Quality", "criterion": "State and interaction quality",
         "note": "", "blocking": False},
        {"id": "BLD-R5.1", "dimension": "Backend-Specific Quality", "criterion": "Data validation and integrity",
         "note": "Core to price-alert logic (missing, zero, negative prices).", "blocking": False},
        {"id": "BLD-R5.2", "dimension": "Backend-Specific Quality", "criterion": "Performance and efficiency",
         "note": "Code-level review judgment; no load testing.", "blocking": False},
        {"id": "BLD-R5.3", "dimension": "Backend-Specific Quality", "criterion": "Security hygiene",
         "note": "Blocking: score below 3 blocks merge.", "blocking": True},
        {"id": "BLD-R6.1", "dimension": "Process and Traceability", "criterion": "Traceability",
         "note": "Links from change to criteria and design sections.", "blocking": False},
        {"id": "BLD-R6.2", "dimension": "Process and Traceability", "criterion": "Pull request quality",
         "note": "PR created at Build with evidence.", "blocking": False},
        {"id": "BLD-R6.3", "dimension": "Process and Traceability", "criterion": "Deviation handling",
         "note": "", "blocking": False},
    ],
    "review": [
        {"id": "REV-R1.1", "dimension": "Security Posture", "criterion": "Static analysis (SAST)",
         "note": "Blocking: any open critical or high finding blocks the change.", "blocking": True},
        {"id": "REV-R1.2", "dimension": "Security Posture", "criterion": "Dependencies and licenses",
         "note": "Runs locally or in CI.", "blocking": False},
        {"id": "REV-R1.3", "dimension": "Security Posture", "criterion": "Secret detection",
         "note": "", "blocking": False},
        {"id": "REV-R1.4", "dimension": "Security Posture", "criterion": "Threat model coverage",
         "note": "Lightweight, change-specific.", "blocking": False},
        {"id": "REV-R1.5", "dimension": "Security Posture", "criterion": "Finding triage",
         "note": "", "blocking": False},
        {"id": "REV-R2.1", "dimension": "Spec and Design Compliance", "criterion": "Acceptance criteria coverage",
         "note": "Scored by independent reviewer agent.", "blocking": False},
        {"id": "REV-R2.2", "dimension": "Spec and Design Compliance", "criterion": "Design fidelity (frontend)",
         "note": "", "blocking": False},
        {"id": "REV-R2.3", "dimension": "Spec and Design Compliance", "criterion": "Contract compliance (backend)",
         "note": "", "blocking": False},
        {"id": "REV-R2.4", "dimension": "Spec and Design Compliance", "criterion": "Scope adherence",
         "note": "", "blocking": False},
        {"id": "REV-R2.5", "dimension": "Spec and Design Compliance", "criterion": "Deviation handling",
         "note": "", "blocking": False},
        {"id": "REV-R3.1", "dimension": "Code Review and Evidence", "criterion": "Edge-case handling",
         "note": "Scored by independent reviewer agent.", "blocking": False},
        {"id": "REV-R3.2", "dimension": "Code Review and Evidence", "criterion": "Separation of concerns",
         "note": "", "blocking": False},
        {"id": "REV-R3.3", "dimension": "Code Review and Evidence", "criterion": "Maintainability and patterns",
         "note": "", "blocking": False},
        {"id": "REV-R3.4", "dimension": "Code Review and Evidence", "criterion": "Error handling and observability",
         "note": "", "blocking": False},
        {"id": "REV-R3.5", "dimension": "Code Review and Evidence", "criterion": "Evidence package",
         "note": "PR, mocks, test results and criteria linked.", "blocking": False},
    ],
    "test": [
        {"id": "TST-R1.1", "dimension": "Integration and E2E", "criterion": "Critical journey coverage",
         "note": "Blocking: a failed critical journey blocks the change.", "blocking": True},
        {"id": "TST-R1.2", "dimension": "Integration and E2E", "criterion": "Negative and edge cases",
         "note": "From failure fixtures (missing, zero, unmatched prices).", "blocking": False},
        {"id": "TST-R1.3", "dimension": "Integration and E2E", "criterion": "Test independence and stability",
         "note": "Tests written by independent test agent.", "blocking": False},
        {"id": "TST-R2.1", "dimension": "Coverage and Quality", "criterion": "Acceptance criteria coverage",
         "note": "Including BDD scenario per criterion.", "blocking": False},
        {"id": "TST-R2.2", "dimension": "Coverage and Quality", "criterion": "Accessibility",
         "note": "", "blocking": False},
        {"id": "TST-R2.3", "dimension": "Coverage and Quality", "criterion": "Failure triage",
         "note": "", "blocking": False},
        {"id": "TST-R2.4", "dimension": "Coverage and Quality", "criterion": "Coverage and gap reporting",
         "note": "", "blocking": False},
    ],
    "operate": [
        {"id": "OPS-R1.1", "dimension": "Detection and Diagnosis", "criterion": "Change correlation",
         "note": "Simulated incident in the local run.", "blocking": False},
        {"id": "OPS-R1.2", "dimension": "Detection and Diagnosis", "criterion": "Root-cause analysis",
         "note": "Fits the self-healing demo.", "blocking": False},
        {"id": "OPS-R1.3", "dimension": "Detection and Diagnosis", "criterion": "Fix or rollback proposal",
         "note": "Fits the self-healing demo.", "blocking": False},
        {"id": "OPS-R2.1", "dimension": "Feedback Loop Quality", "criterion": "Failures turned into tests",
         "note": "Repair loop adds a regression test.", "blocking": False},
        {"id": "OPS-R2.2", "dimension": "Feedback Loop Quality", "criterion": "Spec and criteria updates",
         "note": "Update approved through a human gate.", "blocking": False},
        {"id": "OPS-R2.3", "dimension": "Feedback Loop Quality", "criterion": "Post-mortem quality",
         "note": "Generated for the simulated incident.", "blocking": False},
        {"id": "OPS-R2.4", "dimension": "Feedback Loop Quality", "criterion": "Backlog flow",
         "note": "", "blocking": False},
        {"id": "OPS-R3.1", "dimension": "Agent Performance Rating", "criterion": "Cost per incident",
         "note": "Proxy: token cost per run.", "blocking": False},
        {"id": "OPS-R3.2", "dimension": "Agent Performance Rating", "criterion": "Human override rate",
         "note": "From the gate rejection log.", "blocking": False},
    ],
}


def rubric_for(stage: str) -> list:
    return RUBRICS.get(stage, [])


def blocking_ids(stage: str) -> set:
    return {row["id"] for row in rubric_for(stage) if row["blocking"]}


def bounce_back_ids(stage: str) -> set:
    """Rows whose own rubric text says a failure "sends draft back" — e.g.
    REQ-R2.2 ("untestable criterion sends draft back") and REQ-R2.5
    ("ownerless risk sends draft back"). These are the ones a stage's
    bounce-back controller should auto-regenerate against, as opposed to
    the rest of EVALUATOR_STAGES' findings, which only ever surface
    advisory information at the human approval gate.
    """
    return {row["id"] for row in rubric_for(stage) if row.get("sends_draft_back", False)}
