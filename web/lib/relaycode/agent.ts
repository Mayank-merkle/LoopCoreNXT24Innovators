// Talks to the deployed pipeline through the invoke-proxy Lambda
// (agentcore/lambda/invoke-proxy). Split out of app.ts so this is reusable
// outside the RelayCode mock UI — e.g. whatever eventually wires
// Design/Build/Review/Test into the real UI (see web-vs-backend-mapping.html)
// can import it the same way app.ts does for Scope/Stories/Criteria today.
export const AGENT_API_URL = process.env.NEXT_PUBLIC_AGENT_API_URL || "";
export const FEATURE_ID = process.env.NEXT_PUBLIC_FEATURE_ID || "pagination-demo";

export async function callAgent(payload: Record<string, unknown>): Promise<any> {
  if (!AGENT_API_URL) throw new Error("NEXT_PUBLIC_AGENT_API_URL is not configured");
  const res = await fetch(AGENT_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ feature_id: FEATURE_ID, ...payload }),
  });
  return res.json();
}

/**
 * Drive a long-running pipeline action (today: run_self_healing_loop,
 * run_criteria_with_bounceback — see index.py's _LONG_RUNNING_ACTIONS) by
 * polling instead of waiting on one blocking call.
 *
 * Why this exists: those two actions make several sequential run_stage()
 * calls inside main.py — up to 5 Build+Test attempts for the self-healing
 * loop — which can take long enough to approach Lambda's own 900s hard
 * execution ceiling. The invoke-proxy Lambda now dispatches that work to a
 * second, async-invoked copy of itself and returns
 * `{ok:true, status:"started"}` immediately rather than blocking the
 * browser's fetch() for the loop's full duration. This function is the
 * other half of that: it kicks the action off, then polls
 * action="get_state" on an interval, handing each snapshot to `onUpdate` so
 * a caller can render incremental progress (e.g. each self-heal attempt as
 * it lands in DynamoDB), until `isDone` says the run reached a terminal
 * status or `timeoutMs` elapses.
 *
 * Not wired into the RelayCode UI yet — Design/Build/Review/Test aren't
 * wired to real data at all today (see web-vs-backend-mapping.html). This
 * is the plumbing for whenever that wiring happens; call it the same way
 * `callAgent` is called for approve_item today.
 */
export async function runLongAction(
  action: string,
  extra: Record<string, unknown>,
  opts: {
    onUpdate: (state: any) => void;
    isDone: (state: any) => boolean;
    intervalMs?: number;
    timeoutMs?: number;
  }
): Promise<"done" | "timeout" | "failed"> {
  const { onUpdate, isDone, intervalMs = 4000, timeoutMs = 20 * 60 * 1000 } = opts;

  const kickoff = await callAgent({ action, ...extra });
  if (!kickoff || kickoff.ok === false) return "failed";

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, intervalMs));
    const state = await callAgent({ action: "get_state" });
    if (state && state.ok) {
      onUpdate(state);
      if (isDone(state)) return "done";
    }
  }
  return "timeout";
}

/**
 * isDone helper for run_self_healing_loop specifically: true once the
 * run-level 'self_heal_run' marker (written by main.run_self_healing_loop)
 * reaches a terminal status. Per-attempt 'self_heal' versions alone can't
 * tell "still running" from "nothing started yet", which is exactly why
 * that run-level marker exists.
 */
export function isSelfHealRunDone(state: { items?: Array<{ stage: string; status: string; version: number }> }): boolean {
  const runMarkers = (state.items || []).filter((i) => i.stage === "self_heal_run");
  if (!runMarkers.length) return false;
  const latest = runMarkers.reduce((a, b) => (b.version > a.version ? b : a));
  return latest.status !== "running";
}
