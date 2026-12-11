"use client";

import { useRef, useState } from "react";
import { callAgent } from "@/lib/relaycode/agent";

// A deliberately thin, honest client over the real backend (main.py's
// _handle_action) — no invented lanes, chat theater, or merge conflicts like
// RelayCodeApp.tsx. Every button here maps 1:1 to a real action. See
// web-vs-backend-mapping.html for why that distinction matters.

const STAGE_ORDER = [
  "research",
  "scope",
  "stories",
  "criteria",
  "design",
  "build",
  "review",
  "test",
  "deploy",
  "operate",
] as const;

type Stage = (typeof STAGE_ORDER)[number];

const STAGE_LABEL: Record<Stage, string> = {
  research: "Research",
  scope: "Scope",
  stories: "User stories",
  criteria: "Acceptance criteria",
  design: "Design",
  build: "Build",
  review: "Review",
  test: "Test",
  deploy: "Deploy",
  operate: "Operate",
};

// Mirrors main.py's ITEM_SCHEMA — only these three stages support per-item
// approval; everything else is whole-artifact approve/reject.
const ITEM_SCHEMA: Partial<Record<Stage, { listKey: string; idField: string; textField: string }>> = {
  scope: { listKey: "in_scope", idField: "id", textField: "item" },
  stories: { listKey: "stories", idField: "id", textField: "story" },
  criteria: { listKey: "criteria", idField: "id", textField: "then" },
};

type StageStatus = "idle" | "running" | "approving" | "done" | "error" | "skipped";

type StageState = {
  status: StageStatus;
  item?: any; // the {version, artifact, ...} item returned by run_stage
  error?: string;
};

const initialStages = (): Record<Stage, StageState> =>
  Object.fromEntries(STAGE_ORDER.map((s) => [s, { status: "idle" as StageStatus }])) as Record<Stage, StageState>;

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

const DEFAULT_REPO_URL = process.env.NEXT_PUBLIC_DEFAULT_REPO_URL || "";

export default function PipelineDemo() {
  const [brief, setBrief] = useState(
    "The demo page just says 'Hello, world'. Add a short tagline under the heading and a " +
      "footer line showing when the page was last updated."
  );
  const [repoUrl, setRepoUrl] = useState(DEFAULT_REPO_URL);
  const [featureId, setFeatureId] = useState("");
  const [stages, setStages] = useState<Record<Stage, StageState>>(initialStages());
  const [running, setRunning] = useState(false);
  const [stopAfter, setStopAfter] = useState<Stage>("operate");
  const [expanded, setExpanded] = useState<Stage | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const cancelRef = useRef(false);

  function patchStage(stage: Stage, patch: Partial<StageState>) {
    setStages((prev) => ({ ...prev, [stage]: { ...prev[stage], ...patch } }));
  }

  async function approveStage(fid: string, stage: Stage, item: any) {
    const version = item.version;
    const schema = ITEM_SCHEMA[stage];
    if (!schema) {
      await callAgent({ action: "approve", feature_id: fid, stage, version, approved_by: "demo-ui" });
      return;
    }
    const entries = item.artifact?.[schema.listKey] || [];
    for (const entry of entries) {
      await callAgent({
        action: "approve_item",
        feature_id: fid,
        stage,
        version,
        item_id: entry[schema.idField],
        decision: "approve",
        approved_by: "demo-ui",
      });
    }
    if (stage === "scope") {
      await callAgent({ action: "lock_scope", feature_id: fid, version, approved_by: "demo-ui" });
    } else {
      await callAgent({ action: "approve", feature_id: fid, stage, version, approved_by: "demo-ui" });
    }
  }

  // The backend allows up to 5 attempts per stage before hitting its own
  // LOOP_CAP (main.py) — a stage occasionally fails this way on a given
  // attempt (e.g. the model truncates a large JSON diff mid-string) without
  // it being a real defect, so retry a couple of times here instead of
  // making the presenter notice and re-click mid-demo.
  const MAX_ATTEMPTS = 3;

  async function runOneStage(fid: string, stage: Stage) {
    patchStage(stage, { status: "running", error: undefined });
    const payload: Record<string, unknown> = { action: "run_stage", feature_id: fid, stage };
    if (stage === "research") payload.brief = brief;

    let res: any = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        res = await callAgent(payload);
      } catch (err: any) {
        // A thrown fetch() (network error, CORS, a browser extension
        // patching window.fetch, etc.) must be caught here, not left to
        // propagate — otherwise it aborts the whole run silently and
        // leaves the UI stuck on "Running…" forever with `running` never
        // reset to false.
        res = { ok: false, error: `Request failed: ${err?.message || err}` };
      }
      if (res && res.ok !== false) break;
      if (attempt < MAX_ATTEMPTS) {
        patchStage(stage, { status: "running", error: `Attempt ${attempt} failed, retrying…` });
      }
    }
    if (!res || res.ok === false) {
      patchStage(stage, { status: "error", error: res?.error || "Unknown error" });
      return false;
    }
    patchStage(stage, { item: res.item });
    patchStage(stage, { status: "approving" });
    await sleep(300); // let the "awaiting approval" state actually be visible
    try {
      await approveStage(fid, stage, res.item);
      patchStage(stage, { status: "done" });
      return true;
    } catch (err: any) {
      patchStage(stage, { status: "error", error: String(err?.message || err) });
      return false;
    }
  }

  async function runPipeline() {
    // A fresh feature_id every run means a fresh DynamoDB item history (no
    // stage sees another run's artifacts or revision_feedback) and, via
    // workspace.py's per-feature branch naming, a fresh `feature/<id>`
    // branch cut from the repo's current default-branch HEAD — never a
    // leftover branch from a previous demo run.
    const fid = `demo-${Date.now()}`;
    setFeatureId(fid);
    setStages(initialStages());
    setRunning(true);
    setRunError(null);
    cancelRef.current = false;

    try {
      if (repoUrl.trim()) {
        const res = await callAgent({ action: "set_repo_url", feature_id: fid, repo_url: repoUrl.trim() });
        if (!res || res.ok === false) {
          setRunError(`Failed to set repo URL: ${res?.error || "unknown error"}`);
          return;
        }
      }

      const stopIdx = STAGE_ORDER.indexOf(stopAfter);
      for (let i = 0; i < STAGE_ORDER.length; i++) {
        if (cancelRef.current) break;
        const stage = STAGE_ORDER[i];
        const ok = await runOneStage(fid, stage);
        if (!ok) break;
        if (i === stopIdx) break;
      }
    } catch (err: any) {
      // Same reasoning as the retry loop in runOneStage: an uncaught throw
      // here (e.g. the set_repo_url fetch itself failing) must not escape
      // this function, or `running` is never reset and the UI looks stuck
      // forever with no visible error.
      setRunError(`Request failed: ${err?.message || err}`);
    } finally {
      setRunning(false);
    }
  }

  function stop() {
    cancelRef.current = true;
    setRunning(false);
  }

  return (
    <div className="wrapx" style={{ paddingTop: 24, paddingBottom: 48 }}>
      <header className="top">
        <div className="logo">LoopCore <b>pipeline demo</b></div>
        <div className="sub">Fires the real 10-stage AgentCore pipeline, one stage at a time.</div>
      </header>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Repo</h3>
        <input
          value={repoUrl}
          onChange={(e) => setRepoUrl(e.target.value)}
          disabled={running}
          placeholder="https://github.com/org/repo.git"
          style={{ width: "100%", marginTop: 10 }}
        />
        <div className="sub" style={{ marginTop: 6 }}>
          Build/Test/Deploy clone this once, then work on a fresh{" "}
          <code>feature/&lt;feature_id&gt;</code> branch cut off its current default branch —
          every run below gets its own branch, never reusing a previous run's.
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Feature brief</h3>
        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          disabled={running}
          style={{ width: "100%", minHeight: 80, marginTop: 10 }}
        />
        <div className="sub" style={{ marginTop: 6 }}>
          Each run gets a brand-new feature_id, so Research starts from this brief alone — no
          memory of, or bias from, any previous run.
        </div>
        <div className="row" style={{ marginTop: 12, gap: 12, flexWrap: "wrap" }}>
          <label className="sub" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            Stop after
            <select
              value={stopAfter}
              onChange={(e) => setStopAfter(e.target.value as Stage)}
              disabled={running}
            >
              {STAGE_ORDER.map((s) => (
                <option key={s} value={s}>
                  {STAGE_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <button className="b pri" onClick={runPipeline} disabled={running}>
            {running ? "Running…" : "Run pipeline"}
          </button>
          {running && (
            <button className="b" onClick={stop}>
              Stop
            </button>
          )}
          {featureId && (
            <span className="sub">
              feature_id: {featureId} · branch: feature/{featureId}
            </span>
          )}
        </div>
        {runError && <div className="note" style={{ marginTop: 10 }}>{runError}</div>}
      </div>

      <div className="card wrap">
        {STAGE_ORDER.map((stage) => {
          const s = stages[stage];
          const isOpen = expanded === stage;
          const schema = ITEM_SCHEMA[stage];
          const entries = schema && s.item ? s.item.artifact?.[schema.listKey] || [] : null;
          return (
            <div key={stage} style={{ borderBottom: "1px solid var(--line)", padding: "14px 0" }}>
              <div
                className="row"
                style={{ justifyContent: "space-between", cursor: s.item ? "pointer" : "default" }}
                onClick={() => s.item && setExpanded(isOpen ? null : stage)}
              >
                <div className="row" style={{ gap: 10 }}>
                  <StatusDot status={s.status} />
                  <h3>{STAGE_LABEL[stage]}</h3>
                  {s.item && <span className="sub">v{s.item.version}</span>}
                </div>
                <span className={`tag ${statusTag(s.status)}`}>{statusText(s.status)}</span>
              </div>
              {s.error && <div className="note" style={{ marginTop: 8 }}>{s.error}</div>}
              {isOpen && s.item && (
                <div style={{ marginTop: 10 }}>
                  {entries && (
                    <div style={{ marginBottom: 10 }}>
                      {entries.map((e: any) => (
                        <div key={e[schema!.idField]} className="sub" style={{ padding: "4px 0" }}>
                          <b>{e[schema!.idField]}</b> — {String(e[schema!.textField] ?? JSON.stringify(e)).slice(0, 180)}{" "}
                          <span className={`tag ${e.item_status === "approved" ? "approved" : ""}`}>
                            {e.item_status || "pending"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  <pre
                    style={{
                      background: "var(--soft)",
                      padding: 12,
                      borderRadius: 8,
                      maxHeight: 360,
                      overflow: "auto",
                      fontSize: 12,
                    }}
                  >
                    {JSON.stringify(s.item.artifact, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function statusText(status: StageStatus) {
  switch (status) {
    case "idle":
      return "waiting";
    case "running":
      return "generating…";
    case "approving":
      return "approving…";
    case "done":
      return "approved";
    case "error":
      return "error";
    default:
      return status;
  }
}

function statusTag(status: StageStatus) {
  if (status === "done") return "approved";
  if (status === "error") return "rejected";
  return "";
}

function StatusDot({ status }: { status: StageStatus }) {
  const color =
    status === "done" ? "var(--forest)" : status === "error" ? "var(--bad)" : status === "idle" ? "var(--line)" : "var(--warn)";
  return (
    <span
      style={{
        width: 10,
        height: 10,
        borderRadius: 999,
        background: color,
        display: "inline-block",
      }}
    />
  );
}
