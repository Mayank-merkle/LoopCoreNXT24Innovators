"use client";

import { useState } from "react";
import { callAgent } from "@/lib/relaycode/agent";

// The simplest possible real-backend demo: one instruction, one button, one
// JSON blob back. Maps to main.py's run_direct_task action, which skips the
// whole Research->...->Deploy ceremony and just runs the instruction against
// the feature's existing git workspace/branch directly.

const DEFAULT_INSTRUCTION =
  "On the https://github.com/Mayank-merkle/nxt-poc/tree/feature/pagination-demo branch. " +
  "Unpaginate the list if it is paginated, paginate it if unpaginated.";

const FEATURE_ID = process.env.NEXT_PUBLIC_FEATURE_ID || "pagination-demo";

export default function DirectTask() {
  const [instruction, setInstruction] = useState(DEFAULT_INSTRUCTION);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const res = await callAgent({
        action: "run_direct_task",
        feature_id: FEATURE_ID,
        instruction,
      });
      if (!res || res.ok === false) {
        setError(res?.error || "Unknown error");
      } else {
        setResult(res.result);
      }
    } catch (err: any) {
      setError(`Request failed: ${err?.message || err}`);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="wrapx" style={{ paddingTop: 24, paddingBottom: 48 }}>
      <header className="top">
        <div className="logo">LoopCore <b>direct task</b></div>
        <div className="sub">One instruction, one real agent run against the repo, raw JSON back.</div>
      </header>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Instruction</h3>
        <textarea
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          disabled={running}
          style={{ width: "100%", minHeight: 100, marginTop: 10 }}
        />
        <div className="row" style={{ marginTop: 12, gap: 12 }}>
          <button className="b pri" onClick={run} disabled={running || !instruction.trim()}>
            {running ? "Running…" : "Run"}
          </button>
        </div>
        {error && <div className="note" style={{ marginTop: 10 }}>{error}</div>}
      </div>

      {result && (
        <div className="card wrap">
          <h3>Result</h3>
          <pre
            style={{
              background: "var(--soft)",
              padding: 12,
              borderRadius: 8,
              maxHeight: 600,
              overflow: "auto",
              fontSize: 12,
              marginTop: 10,
            }}
          >
            {JSON.stringify(result, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
