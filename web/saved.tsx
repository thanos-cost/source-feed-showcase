// The Saved page: the owner's read-later list, searchable by text. A removed
// entry stays faded in place with an Undo until the page is left.
import { useEffect, useRef, useState } from "react";
import type { SavedEntryView, SavedResponse } from "./api-types.ts";
import { callNumber } from "./catalogue.ts";
import { getJson, reason } from "./http.ts";
import { setSaved, shortDate, shortDay } from "./saved-api.ts";
import { SendButton, useSendToTasks } from "./send-button.tsx";
import { LoadError, Loading } from "./states.tsx";

const key = (e: SavedEntryView) => `${e.profile.id}/${e.itemId}`;

export function SavedPage({ onCountChange }: { onCountChange: (delta: number) => void }) {
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<SavedEntryView[] | null>(null);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    const ask = ++latest.current;
    const timer = setTimeout(() => {
      getJson<SavedResponse>(`/api/saved?q=${encodeURIComponent(query)}`)
        .then((body) => {
          if (ask !== latest.current) return;
          setEntries(body.entries);
          setError(null);
        })
        .catch((err) => ask === latest.current && setError(reason(err)));
    }, query ? 180 : 0);
    return () => clearTimeout(timer);
  }, [query, attempt]);

  async function toggle(entry: SavedEntryView) {
    const k = key(entry);
    const isRemoved = removed.has(k);
    try {
      await setSaved(entry.profile.id, entry.itemId, isRemoved);
      setRemoved((prev) => {
        const next = new Set(prev);
        if (isRemoved) next.delete(k);
        else next.add(k);
        return next;
      });
      onCountChange(isRemoved ? 1 : -1);
      setError(null);
    } catch (err) {
      setError(`The entry could not be ${isRemoved ? "saved again" : "removed"}: ${(err as Error).message}. Try again.`);
    }
  }

  const kept = entries?.filter((e) => !removed.has(key(e))).length ?? 0;

  return (
    <>
      <header className="page-head">
        <h1>Saved</h1>
        {entries && <p className="summary">{query ? `${entries.length} matching` : `${kept} kept until you remove them`}</p>}
      </header>
      <div className="search">
        <label htmlFor="saved-search">Search saved entries</label>
        <input id="saved-search" name="q" type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" spellCheck={false} />
      </div>
      {error && !entries && <LoadError what="Your saved entries" detail={error} onRetry={() => setAttempt((n) => n + 1)} />}
      {error && entries && (
        <p role="alert" className="card-error">
          {error}
        </p>
      )}
      {!entries && !error && <Loading label="Opening Saved…" />}
      {entries && (
        <section className="drawer" aria-labelledby="saved-heading">
          <h2 className="visually-hidden" id="saved-heading">Saved entries</h2>
          <div className="drawer-body">
            <div className="col-head saved-row" aria-hidden="true">
              <span>Call no.</span>
              <span>Item</span>
              <span>Project</span>
              <span>Saved</span>
              <span />
            </div>
            {entries.length === 0 && (
              <p className="drawer-note">
                {query ? `No saved entry matches "${query}".` : "Nothing saved yet. Save an entry on Today and it stays here until you remove it."}
              </p>
            )}
            <ol className="cards">
              {entries.map((entry) => (
                <SavedRow key={key(entry)} entry={entry} isRemoved={removed.has(key(entry))} onToggle={() => toggle(entry)} />
              ))}
            </ol>
          </div>
        </section>
      )}
    </>
  );
}

function SavedRow({ entry, isRemoved, onToggle }: { entry: SavedEntryView; isRemoved: boolean; onToggle: () => void }) {
  const send = useSendToTasks(entry.profile.id, entry.itemId);
  return (
    <li className={`card saved-row${isRemoved ? " is-removed" : ""}`}>
      <div className="callno-cell">
        <span className="callno" translate="no">{callNumber(entry.profile.name, entry.itemId)}</span>
      </div>
      <div className="item">
        <h3 className="title-line">
          <a className="title" href={entry.url} target="_blank" rel="noopener noreferrer">
            {entry.title}
          </a>
        </h3>
        <p className="facts">
          {entry.type} · {entry.source} · <span title={entry.publishedAt ?? undefined}>{entry.age} old</span>
        </p>
        {send.error && (
          <p className="card-error" role="alert">
            {send.error}
          </p>
        )}
      </div>
      <span className="cell">
        <span className="visually-hidden">Project: </span>
        {entry.profile.name}
      </span>
      <span className="cell">
        <span className="visually-hidden">Saved </span>
        <time dateTime={entry.savedAt}>{shortDate(new Date(entry.savedAt))}</time>
        <span className="from">from the {shortDay(entry.editionDate)} edition</span>
      </span>
      <span className="view">
        {isRemoved ? (
          <>
            <span className="removed-note">Removed.</span>
            <button type="button" className="link-oak" onClick={onToggle} aria-label={`Undo removing ${entry.title}`}>
              Undo
            </button>
          </>
        ) : (
          <button type="button" className="btn" onClick={onToggle} aria-label={`Remove ${entry.title} from Saved`}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
            Remove
          </button>
        )}
        {!isRemoved && <SendButton state={send} />}
      </span>
    </li>
  );
}
