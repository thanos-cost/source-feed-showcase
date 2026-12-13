// The Today page: one drawer per switched-on project, worked card by card, ending
// on a ruled closing line (DESIGN.md). It holds the editions in state, so a
// reaction or a save shows at once, counts down the drawer's tab and the rail,
// and is put back if the server refuses it. It also answers keyboard triage.
import { useCallback, useEffect, useRef, useState } from "react";
import type { EditionView, EntryView, PaidResponse, ProjectView, ProjectsResponse, Reaction, ReactionRequest, TodayResponse } from "./api-types.ts";
import { Card, TRIAGE_EVENT } from "./card.tsx";
import { longDate, shortDate } from "./dates.ts";
import { getJson, postJson, reason } from "./http.ts";
import { setSaved } from "./saved-api.ts";
import { ShortcutOverlay } from "./shortcuts.tsx";
import { LoadError, Loading } from "./states.tsx";
import { CARD_ACTIONS, triageAction } from "./triage.ts";

export type TodayStatus = { left: number | null; lastRunAt: string | null | undefined };
type Props = { paid: PaidResponse | null; onCountChange: (delta: number) => void; onStatus: (status: TodayStatus) => void; helpOpen: boolean; setHelpOpen: (open: boolean) => void };
type Patch = Partial<Pick<EntryView, "reaction" | "reactedAt" | "saved">>;
type Undo = { profileId: string; itemId: number; reaction: Reaction; reactedAt: string | null };

const cardKey = (profileId: string, itemId: number) => `${profileId}/${itemId}`;
const left = (edition: EditionView) => edition.entries.filter((e) => e.reaction === "neutral").length;

/** The day asked for in the address (?date=YYYY-MM-DD), or null for today. */
function requestedDate(): string | null {
  const date = new URLSearchParams(location.search).get("date");
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

export function TodayPage({ paid, onCountChange, onStatus, helpOpen, setHelpOpen }: Props) {
  const day = requestedDate();
  const [projects, setProjects] = useState<ProjectView[]>([]);
  const [only, setOnlyState] = useState<string | null>(() => new URLSearchParams(location.search).get("project"));
  // The project filter lives in the address too, so a reload or a shared link keeps it.
  const setOnly = (id: string | null) => {
    const url = new URL(location.href);
    if (id) url.searchParams.set("project", id);
    else url.searchParams.delete("project");
    history.replaceState(null, "", url);
    setOnlyState(id);
  };
  const [today, setToday] = useState<TodayResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [announcement, setAnnouncement] = useState("");
  const lastUndo = useRef<Undo | null>(null);
  const editionsRef = useRef<EditionView[]>([]);
  editionsRef.current = today?.editions ?? [];

  useEffect(() => {
    getJson<ProjectsResponse>("/api/projects")
      .then((r) => setProjects(r.projects.filter((p) => p.on)))
      .catch(() => setProjects([]));
  }, []);

  useEffect(() => {
    // Opening the page refreshes stale data on the server; while that runs, ask
    // again every few seconds and show the new edition when it is ready.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    setError(null);
    const query = new URLSearchParams();
    if (only) query.set("project", only);
    if (day) query.set("date", day);
    const load = () =>
      getJson<TodayResponse>(query.size ? `/api/today?${query}` : "/api/today")
        .then((body) => {
          if (!live) return;
          setToday(body);
          if (body.refreshing && !day) timer = setTimeout(load, 3000);
        })
        .catch((err) => live && setError(reason(err)));
    load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [only, day, attempt]);

  const isToday = today ? today.date === today.today : day === null;
  useEffect(() => {
    onStatus({ left: today && isToday && !only ? today.editions.reduce((n, e) => n + left(e), 0) : null, lastRunAt: today ? today.lastRunAt : undefined });
  }, [today, isToday, only, onStatus]);

  const patch = useCallback((profileId: string, itemId: number, change: Patch) => {
    setToday((t) =>
      t && {
        ...t,
        editions: t.editions.map((ed) =>
          ed.profile.id !== profileId ? ed : { ...ed, entries: ed.entries.map((en) => (en.itemId === itemId ? { ...en, ...change } : en)) },
        ),
      },
    );
  }, []);
  const setCardError = (key: string, message: string | null) =>
    setCardErrors((all) => {
      const next = { ...all };
      if (message) next[key] = message;
      else delete next[key];
      return next;
    });

  // Instant feedback: show the new state at once, and put the old one back if the server refuses.
  function react(profileId: string, entry: EntryView, next: Reaction, reactedAt: string | null = null, remember = true) {
    const key = cardKey(profileId, entry.itemId);
    const before: Undo = { profileId, itemId: entry.itemId, reaction: entry.reaction, reactedAt: entry.reactedAt };
    patch(profileId, entry.itemId, { reaction: next, reactedAt: next === "neutral" ? null : (reactedAt ?? new Date().toISOString()) });
    setCardError(key, null);
    if (remember) lastUndo.current = next === "neutral" ? null : before;
    setAnnouncement(
      next === "neutral" ? `Reaction cleared on ${entry.title}.` : `Thumbs ${next} on ${entry.title}. Press z to undo.`,
    );
    const body: ReactionRequest = { profileId, itemId: entry.itemId, reaction: next };
    postJson("/api/reaction", body).catch((err) => {
      patch(profileId, entry.itemId, { reaction: before.reaction, reactedAt: before.reactedAt });
      setCardError(key, `Your reaction was not kept: ${reason(err)}. Try again.`);
      setAnnouncement("");
    });
  }

  function undoLast() {
    const undo = lastUndo.current;
    lastUndo.current = null;
    if (!undo) return setAnnouncement("Nothing to undo.");
    const entry = editionsRef.current.find((e) => e.profile.id === undo.profileId)?.entries.find((e) => e.itemId === undo.itemId);
    if (entry) react(undo.profileId, entry, undo.reaction, undo.reactedAt, false);
  }

  // Save is a bookmark: it changes nothing about the reaction or the ranking.
  async function save(profileId: string, entry: EntryView) {
    const key = cardKey(profileId, entry.itemId);
    const next = !entry.saved;
    patch(profileId, entry.itemId, { saved: next });
    setSaving((s) => new Set(s).add(key));
    setCardError(key, null);
    try {
      await setSaved(profileId, entry.itemId, next);
      onCountChange(next ? 1 : -1);
      setAnnouncement(next ? `Saved ${entry.title}.` : `Removed ${entry.title} from Saved.`);
    } catch (err) {
      patch(profileId, entry.itemId, { saved: !next });
      setCardError(key, `The entry was not ${next ? "saved" : "removed from Saved"}: ${(err as Error).message}. Try again.`);
    } finally {
      setSaving((s) => {
        const n = new Set(s);
        n.delete(key);
        return n;
      });
    }
  }

  // Keyboard triage. Moves go between cards in page order; card actions go to the focused card.
  const undoRef = useRef(undoLast);
  undoRef.current = undoLast;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement;
      const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
      const action = triageAction({ key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, inField });
      if (!action) return;
      if (action === "help") {
        e.preventDefault();
        return setHelpOpen(!helpOpen);
      }
      if (helpOpen) return;
      const cards = [...document.querySelectorAll<HTMLElement>("[data-card]")];
      const current = target.closest<HTMLElement>("[data-card]");
      const i = current ? cards.indexOf(current) : -1;
      if (action === "next" || action === "previous") {
        const to = cards[Math.max(0, Math.min(cards.length - 1, action === "next" ? i + 1 : i < 0 ? 0 : i - 1))];
        if (!to) return;
        e.preventDefault();
        to.focus();
        to.scrollIntoView({ block: "nearest" });
      } else if (action === "undo") {
        e.preventDefault();
        undoRef.current();
      } else if (CARD_ACTIONS.includes(action) && current) {
        // Enter on a link or button inside the card keeps its usual meaning.
        if (action === "open" && target !== current) return;
        e.preventDefault();
        current.dispatchEvent(new CustomEvent(TRIAGE_EVENT, { detail: action }));
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [helpOpen, setHelpOpen]);

  const previous = today?.earlierDates.find((d) => d < (today?.date ?? ""));
  const editions = today?.editions ?? [];
  const cards = editions.reduce((n, e) => n + e.entries.length, 0);
  const remaining = editions.reduce((n, e) => n + left(e), 0);

  return (
    <>
      <header className="page-head">
        <h1>{isToday ? "Today" : longDate(today?.date ?? day!)}</h1>
        {today && (
          <p className="summary">
            {isToday && `${longDate(today.date)} · `}
            {editions.length === 0
              ? "no drawers"
              : `${editions.length} ${editions.length === 1 ? "drawer" : "drawers"}, ${cards} ${cards === 1 ? "card" : "cards"}${cards ? `, ${remaining ? `${remaining} left` : "all worked"}` : ""}`}
          </p>
        )}
        {today && (previous || !isToday) && (
          <nav className="days" aria-label="Days">
            {previous && <a href={`/?date=${previous}`}>Previous day, {shortDate(previous)}</a>}
            {!isToday && <a href="/">Back to today</a>}
          </nav>
        )}
      </header>
      {projects.length > 1 && (
        <div className="filter" role="group" aria-label="Show projects">
          <button className="btn" aria-pressed={only === null} onClick={() => setOnly(null)}>
            All projects
          </button>
          {projects.map((p) => (
            <button key={p.id} className="btn" aria-pressed={only === p.id} onClick={() => setOnly(p.id)}>
              {p.name}
            </button>
          ))}
        </div>
      )}
      <p className="refreshing" role="status">
        {today?.refreshing && isToday ? "Refreshing the feed: the last run was more than six hours ago. New cards appear here when it finishes." : ""}
      </p>
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
      {error && !today && <LoadError what="Today’s editions" detail={error} onRetry={() => setAttempt((n) => n + 1)} />}
      {error && today && (
        <p className="card-error" role="alert">
          The editions could not be brought up to date: {error}. What is shown is from the last time they loaded.
        </p>
      )}
      {!today && !error && <Loading label="Opening the drawers…" />}
      {today && editions.length === 0 && <NoDrawers isToday={isToday} refreshing={today.refreshing} />}
      <div className="drawers">
        {editions.map((edition) => (
          <Drawer
            key={edition.profile.id}
            edition={edition}
            render={(entry) => {
              const key = cardKey(edition.profile.id, entry.itemId);
              return (
                <Card
                  key={entry.itemId}
                  profileId={edition.profile.id}
                  profileName={edition.profile.name}
                  paid={paid}
                  entry={entry}
                  error={cardErrors[key] ?? null}
                  saving={saving.has(key)}
                  onReact={(next) => react(edition.profile.id, entry, next)}
                  onSave={() => save(edition.profile.id, entry)}
                />
              );
            }}
          />
        ))}
      </div>
      {cards > 0 && <EndLine isToday={isToday} date={today!.date} />}
      <ShortcutOverlay open={helpOpen} onClose={() => setHelpOpen(false)} />
    </>
  );
}

function Drawer({ edition, render }: { edition: EditionView; render: (entry: EntryView) => React.ReactNode }) {
  const n = left(edition);
  const empty = edition.entries.length === 0;
  const tabId = `tab-${edition.profile.id}`;
  return (
    <section className="drawer" aria-labelledby={tabId}>
      <div className="tab">
        <h2 id={tabId}>{edition.profile.name}</h2>
        <span className="left">{empty ? "empty" : n ? `${n} left` : "done"}</span>
      </div>
      <div className="drawer-body">
        {!empty && (
          <div className="col-head today-row" aria-hidden="true">
            <span>Call no.</span>
            <span>Item</span>
            <span>Age</span>
            <span>Your view</span>
          </div>
        )}
        {!empty && <ol className="cards">{edition.entries.map(render)}</ol>}
        {edition.notice && <p className="drawer-note">{edition.notice}</p>}
        {!empty && n === 0 && <p className="done-line">Drawer done. Your reactions shape this project’s next edition.</p>}
      </div>
    </section>
  );
}

function NoDrawers({ isToday, refreshing }: { isToday: boolean; refreshing: boolean }) {
  return (
    <div className="state">
      {!isToday ? (
        <>
          <h2 className="state-title">No edition was made on this day.</h2>
          <p>The feed did not run that day, or no project was switched on.</p>
        </>
      ) : refreshing ? (
        <>
          <h2 className="state-title">Today’s drawers are being filled.</h2>
          <p>The feed is collecting and ranking now. This page fills in by itself when it finishes.</p>
        </>
      ) : (
        <>
          <h2 className="state-title">No drawers yet.</h2>
          <p>
            A drawer appears for each project you switch on. Switch one on under <a href="/profiles">Profiles</a>; its first
            edition is made on the next run.
          </p>
        </>
      )}
    </div>
  );
}

function EndLine({ isToday, date }: { isToday: boolean; date: string }) {
  return (
    <footer className="end">
      <h2>{isToday ? "That is everything for today." : `That is everything from ${shortDate(date)}.`}</h2>
      <p>
        Each drawer holds a few of the best finds and nothing more; a short drawer says why it is short. The next edition is
        made when the feed next runs: on opening this page after six hours, or on the daily schedule if it is on.
      </p>
    </footer>
  );
}
