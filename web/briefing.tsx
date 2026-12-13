// The briefing panel from DESIGN.md ("Expandable panel"): it opens in place
// under an entry and has four states, swapped in place: none (what writing one
// involves and its cost, then "Write briefing"), loading, failed (a plain
// message, then "Try again") and written (five labelled parts, what it relied
// on, and a footer with the model, the cost and the rewrite link).
import { useState } from "react";
import type { BriefingRequest, BriefingResponse, BriefingSectionsView, BriefingView, PaidResponse } from "./api-types.ts";

const PARTS: { key: keyof BriefingSectionsView; label: string }[] = [
  { key: "solves", label: "What it would solve" },
  { key: "try", label: "How to try it" },
  { key: "community", label: "What the community says" },
  { key: "evidence", label: "Evidence" },
  { key: "risks", label: "Risks" },
];
const MODEL_NAMES: Record<string, string> = { "claude-haiku-5-5": "Claude Haiku 5.5", "claude-sonnet-5-5": "Claude Sonnet 5.5" };

type State = { kind: "idle" } | { kind: "loading"; rewrite: boolean } | { kind: "failed"; rewrite: boolean; message: string };

export function BriefingPanel({ profileId, itemId, initial, paid }: { profileId: string; itemId: number; initial: BriefingView | null; paid: PaidResponse | null }) {
  const [briefing, setBriefing] = useState(initial);
  const [state, setState] = useState<State>({ kind: "idle" });
  const feature = paid?.features.find((f) => f.id === "briefings");

  async function ask(rewrite: boolean) {
    setState({ kind: "loading", rewrite });
    const body: BriefingRequest = { profileId, itemId, ...(rewrite ? { rewrite: true } : {}) };
    try {
      const res = await fetch("/api/briefing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const reply = (await res.json().catch(() => ({}))) as Partial<BriefingResponse> & { error?: string };
      if (!res.ok || !reply.briefing) throw new Error(reply.error ?? `The briefing could not be written (HTTP ${res.status}).`);
      setBriefing(reply.briefing);
      setState({ kind: "idle" });
    } catch (err) {
      setState({ kind: "failed", rewrite, message: (err as Error).message });
    }
  }

  const firstLoading = state.kind === "loading" && !state.rewrite;
  const firstFailed = state.kind === "failed" && !state.rewrite;

  if (!briefing) {
    return (
      <div className="panel">
        {firstLoading ? (
          <p className="status" role="status">Writing the briefing… this usually takes under half a minute.</p>
        ) : firstFailed ? (
          <>
            <p className="status err" role="alert">{state.message}</p>
            <div className="actions">
              <button type="button" className="btn write" onClick={() => ask(false)}>Try again</button>
            </div>
          </>
        ) : feature && !feature.on ? (
          <p className="status">No briefing yet. Briefings are switched off; switch them on in config.json to write one.</p>
        ) : (
          <>
            <p className="status">
              No briefing yet. One is written only when you ask: it reads the item and its public discussion.{" "}
              {paid && (
                <span className="cost">
                  {about(paid.briefingCostUsd.write, true)}, from this month’s ${paid.capUsd.toFixed(2)} limit.
                </span>
              )}
            </p>
            <div className="actions">
              <button type="button" className="btn write" onClick={() => ask(false)}>Write briefing</button>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="panel">
      {PARTS.map((part) => (
        <section key={part.key}>
          <h4>{part.label}</h4>
          <p>{briefing.sections[part.key]}</p>
        </section>
      ))}
      <p className="relied">
        Relied on:{" "}
        {briefing.sources.map((s, i) => (
          <span key={`${s.label}-${i}`}>
            {i > 0 && " · "}
            <a href={s.url} target="_blank" rel="noopener noreferrer">{s.label}</a>
          </span>
        ))}
        {!briefing.foundDiscussion && ". No public discussion was found."}
      </p>
      <div className="panel-foot">
        <span>
          {briefing.rewrite ? "Rewritten on request by " : "Written on request by "}
          {MODEL_NAMES[briefing.model] ?? briefing.model} · cost {briefing.costUsd === null ? "unknown" : cents(briefing.costUsd)}
        </span>
        {!briefing.rewrite && state.kind !== "loading" && (
          <button type="button" className="link-oak" onClick={() => ask(true)}>
            Rewrite with the stronger model{paid ? ` · ${about(paid.briefingCostUsd.rewrite, false)}` : ""}
          </button>
        )}
      </div>
      {state.kind === "loading" && <p className="status" role="status">Rewriting with the stronger model… this can take a minute.</p>}
      {state.kind === "failed" && <p className="status err" role="alert">{state.message}</p>}
    </div>
  );
}

/** An estimate: "Under 1¢" or "About 2¢" (lower case inside a line). */
function about(usd: number | null, capital: boolean): string {
  const text = usd === null ? "cost unknown" : usd < 0.01 ? "under 1¢" : `about ${Math.round(usd * 100)}¢`;
  return capital ? text[0]!.toUpperCase() + text.slice(1) : text;
}

/** Cents for the page: "under 1¢" for small sums, whole cents above. */
function cents(usd: number | null): string {
  if (usd === null) return "an unknown amount";
  return usd < 0.01 ? "under 1¢" : `${Math.round(usd * 100)}¢`;
}
