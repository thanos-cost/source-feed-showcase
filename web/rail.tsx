// The oak rail (DESIGN.md, Rail): brand, the page selector with counts, and at the
// foot the date, the last run, this month's paid use and the keyboard legend.
import type { PaidResponse } from "./api-types.ts";
import { clockTime, todayLong } from "./dates.ts";

export type Page = "today" | "saved" | "sources" | "profiles";
export const PAGES: { page: Page; href: string; label: string }[] = [
  { page: "today", href: "/", label: "Today" },
  { page: "saved", href: "/saved", label: "Saved" },
  { page: "sources", href: "/sources", label: "Sources" },
  { page: "profiles", href: "/profiles", label: "Profiles" },
];

type Props = {
  page: Page;
  counts: Partial<Record<Page, number | null>>;
  /** undefined when this page does not know it (only Today asks). */
  lastRunAt: string | null | undefined;
  paid: PaidResponse | null;
  onShortcuts: (() => void) | null;
};

export function Rail({ page, counts, lastRunAt, paid, onShortcuts }: Props) {
  return (
    <aside className="rail" aria-label="Source Feed">
      <div className="brand">Source Feed</div>
      <nav aria-label="Pages">
        <ul>
          {PAGES.map((p) => {
            const count = counts[p.page];
            return (
              <li key={p.page}>
                <a href={p.href} aria-current={p.page === page ? "page" : undefined}>
                  {p.label}
                  {count != null && (
                    <span className="count">
                      {count}
                      <span className="visually-hidden">{p.page === "today" ? ` ${count === 1 ? "card" : "cards"} left` : ` ${count === 1 ? "entry" : "entries"}`}</span>
                    </span>
                  )}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      <p className="when">
        <strong>{todayLong()}</strong>
        {lastRunAt !== undefined && (lastRunAt ? `Last run ${clockTime(lastRunAt)}` : "The feed has not run yet")}
        {lastRunAt !== undefined && paid && <br />}
        {paid && paidLine(paid)}
      </p>
      {onShortcuts && (
        <div className="keys">
          <p>
            <kbd>j</kbd> <kbd>k</kbd> move · <kbd>u</kbd> up · <kbd>d</kbd> down
            <br />
            <kbd>s</kbd> save · <kbd>o</kbd> read more
            <br />
            <kbd>z</kbd> undo the last reaction
          </p>
          <button type="button" className="keys-all" onClick={onShortcuts}>
            <kbd>?</kbd> all shortcuts
          </button>
        </div>
      )}
    </aside>
  );
}

/** This month's paid use against the cap. Unknown costs are counted, never shown as zero. */
export function paidLine(paid: PaidResponse): string {
  const usd = paid.spent.knownUsd;
  const known = usd === 0 ? "$0.00" : `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}`;
  const n = paid.spent.unknownRequests;
  const unknown = n ? `, plus ${n} request${n === 1 ? "" : "s"} of unknown cost` : "";
  return `Paid use this month: ${known} of $${paid.capUsd.toFixed(2)} limit${unknown}`;
}
