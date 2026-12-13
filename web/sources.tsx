// The Sources page: what is followed, when each source last worked, and a
// place to follow or remove one. A failing source is not flagged: it is retried
// on its own, and one that fails for a month is no longer followed.
import { useEffect, useState, type FormEvent } from "react";
import type { ErrorResponse, SourceResponse, SourcesResponse, SourceView } from "./api-types.ts";
import { getJson, reason } from "./http.ts";
import { LoadError, Loading } from "./states.tsx";

const JSON_HEADERS = { "content-type": "application/json" };

export function SourcesPage() {
  const [sources, setSources] = useState<SourceView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removed, setRemoved] = useState<SourceView | null>(null);

  async function load() {
    try {
      setSources((await getJson<SourcesResponse>("/api/sources")).sources);
      setLoadError(null);
    } catch (err) {
      setLoadError(reason(err));
    }
  }
  useEffect(() => void load(), []);

  async function follow(url: string): Promise<boolean> {
    setBusy(true);
    try {
      const res = await fetch("/api/sources", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ url }) });
      const body = (await res.json()) as SourceResponse | ErrorResponse;
      if ("error" in body) {
        setFormError(body.error);
        return false;
      }
      setFormError(null);
      await load();
      return true;
    } catch (err) {
      setFormError(`The source could not be added: ${(err as Error).message}`);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (await follow(address)) {
      setAddress("");
      setRemoved(null);
    }
  }

  async function remove(source: SourceView) {
    try {
      const res = await fetch(`/api/sources/${source.id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
      setRemoved(source);
      await load();
    } catch {
      setFormError(`${source.name ?? source.url} is still followed: the page server did not take the change. Try again.`);
    }
  }

  async function undoRemove() {
    if (removed && (await follow(removed.url))) setRemoved(null);
  }

  return (
    <>
      <header className="page-head">
        <h1>Sources</h1>
        {sources && <p className="summary">{sources.length} followed</p>}
      </header>

      <form className="follow" onSubmit={onSubmit}>
        <label htmlFor="feed-address">Follow a feed</label>
        <div className="follow-row">
          <input
            id="feed-address"
            name="url"
            autoComplete="url"
            spellCheck={false}
            type="url"
            inputMode="url"
            placeholder="https://example.com/feed.xml"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            aria-describedby={formError ? "follow-error" : undefined}
            required
          />
          <button className="btn" type="submit" disabled={busy}>
            Follow
          </button>
        </div>
        {formError && (
          <p className="form-error" id="follow-error" role="alert">
            {formError}
          </p>
        )}
      </form>

      <p className="status-line" aria-live="polite">
        {removed && (
          <>
            Stopped following {removed.name ?? removed.url}.{" "}
            <button type="button" className="link-oak" onClick={undoRemove}>
              Undo
            </button>
          </>
        )}
      </p>

      {loadError && !sources && <LoadError what="The followed sources" detail={loadError} onRetry={() => void load()} />}
      {!sources && !loadError && <Loading label="Reading the followed sources…" />}
      {sources && (
        <section className="drawer" aria-labelledby="sources-heading">
          <h2 className="visually-hidden" id="sources-heading">Followed sources</h2>
          <div className="drawer-body">
            <div className="col-head source-grid" aria-hidden="true">
              <span>Source</span>
              <span>Last item</span>
              <span>Last success</span>
              <span>Last failure</span>
              <span></span>
            </div>
            {sources.length === 0 && <p className="drawer-note">No sources are followed. Add a feed above.</p>}
            <ul className="cards">
              {sources.map((s) => (
                <SourceRowView key={s.id} source={s} onRemove={() => remove(s)} />
              ))}
            </ul>
          </div>
        </section>
      )}
    </>
  );
}

function SourceRowView({ source: s, onRemove }: { source: SourceView; onRemove: () => void }) {
  const name = s.name ?? s.url;
  return (
    <li className="card source-grid">
      <div className="item">
        <h3 className="title-line">
          <span className="title">{name}</span>
        </h3>
        {s.name && <p className="facts source-url">{s.url}</p>}
        {s.health === "new" && <p className="facts">Not fetched yet. It is collected on the next run.</p>}
      </div>
      <Moment label="Last item" at={s.lastItem} />
      <Moment label="Last success" at={s.lastSuccess} />
      <Moment label="Last failure" at={s.lastFailure} />
      <div className="view">
        <button className="btn" type="button" onClick={onRemove} aria-label={`Remove ${name}`}>
          Remove
        </button>
      </div>
    </li>
  );
}

function Moment({ label, at }: { label: string; at: SourceView["lastItem"] }) {
  return (
    <span className="age" title={at?.at}>
      <span className="visually-hidden">{label}: </span>
      {at ? `${at.age} ago` : "never"}
    </span>
  );
}
