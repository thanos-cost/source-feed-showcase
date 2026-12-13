// The Profiles page: the projects found in the projects folder, each with its
// profile's state, its feed switch, how many items its edition holds, its
// focused-search switch with what the searches found (#67) and a link to edit
// the profile (#73).
import { useEffect, useState } from "react";
import {
  isEditionSize,
  MAX_EDITION_SIZE,
  MIN_EDITION_SIZE,
  type FoundItemsResponse,
  type FoundItemView,
  type ProjectView,
  type ProjectsResponse,
  type SearchesResponse,
} from "./api-types.ts";
import { shortDate } from "./dates.ts";
import { getJson, postJson, reason } from "./http.ts";
import { ProfileEditor } from "./profile-editor.tsx";
import { LoadError, Loading } from "./states.tsx";

/** /profiles lists the projects; /profiles?project=ID edits that project's profile (#73). */
export function ProfilesPage() {
  const project = new URLSearchParams(location.search).get("project");
  return project ? <ProfileEditor id={project} /> : <ProjectList />;
}

function ProjectList() {
  const [data, setData] = useState<ProjectsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setLoadError(null);
    getJson<ProjectsResponse>("/api/projects")
      .then(setData)
      .catch((err) => setLoadError(reason(err)));
  }, [attempt]);

  async function updateProject(
    project: ProjectView,
    change: { on: boolean } | { focusedSearch: boolean } | { editionSize: number },
  ): Promise<boolean> {
    setError(null);
    try {
      const res = await postJson(`/api/projects/${encodeURIComponent(project.id)}`, change);
      const updated = (await res.json()) as ProjectView;
      setData((d) => d && { ...d, projects: d.projects.map((p) => (p.id === updated.id ? updated : p)) });
      return true;
    } catch (err) {
      if ("editionSize" in change) {
        setError(`Items per day for ${project.name} was not changed: ${reason(err)}. Try again.`);
        return false;
      }
      const [what, next] = "on" in change ? ["The feed", change.on] : ["Focused search", change.focusedSearch];
      setError(`${what} for ${project.name} was not switched ${next ? "on" : "off"}: ${reason(err)}. Try again.`);
      return false;
    }
  }

  const on = data?.projects.filter((p) => p.on).length ?? 0;
  return (
    <>
      <header className="page-head">
        <h1>Profiles</h1>
        {data?.folder && (
          <p className="summary">
            {data.projects.length} {data.projects.length === 1 ? "project" : "projects"} in <span className="path">{data.folder}</span>, {on} switched on
          </p>
        )}
      </header>
      {loadError && <LoadError what="The projects" detail={loadError} onRetry={() => setAttempt((n) => n + 1)} />}
      {!data && !loadError && <Loading label="Reading the projects folder…" />}
      {error && (
        <p className="card-error" role="alert">
          {error}
        </p>
      )}
      {data && !data.folder && (
        <div className="state">
          <h2 className="state-title">No projects folder is set.</h2>
          <p>
            Add <code>"projectsFolder"</code> to <code>config.json</code> in the data folder. Every folder inside it becomes a
            project you can switch on here.
          </p>
        </div>
      )}
      {data?.folder && (
        <section className="drawer" aria-labelledby="projects-heading">
          <h2 className="visually-hidden" id="projects-heading">Projects</h2>
          <div className="drawer-body">
            <div className="col-head project-row" aria-hidden="true">
              <span>Project</span>
              <span>Feed</span>
              <span>Items per day</span>
              <span>Focused search</span>
            </div>
            {data.projects.length === 0 && <p className="drawer-note">No project folders were found there.</p>}
            <ol className="cards">
              {data.projects.map((p) => (
                <li className="card project-row" key={p.id}>
                  <div className="item">
                    <h3 className="title-line">
                      <span className="title">{p.name}</span>
                    </h3>
                    <p className="facts">{profileState(p)}</p>
                    <SearchResults project={p} />
                  </div>
                  <span className="view">
                    <span className="visually-hidden" aria-hidden="true">Feed</span>
                    <button className="btn" aria-pressed={p.on} aria-label={`Feed for ${p.name}`} onClick={() => void updateProject(p, { on: !p.on })}>
                      {p.on ? "On" : "Off"}
                    </button>
                  </span>
                  <span className="view">
                    <span className="visually-hidden" aria-hidden="true">Items per day</span>
                    <ItemsPerDay project={p} onSave={(size) => updateProject(p, { editionSize: size })} />
                  </span>
                  <span className="view">
                    <span className="visually-hidden" aria-hidden="true">Focused search</span>
                    <button
                      className="btn"
                      aria-pressed={p.focusedSearch}
                      aria-label={`Focused search for ${p.name}`}
                      title="Sends the approved profile parts, questions, open issue titles and recent commit titles to a model that writes web searches"
                      onClick={() => void updateProject(p, { focusedSearch: !p.focusedSearch })}
                    >
                      {p.focusedSearch ? "On" : "Off"}
                    </button>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}
    </>
  );
}

/** Items listed for a day before the owner asks for the rest. */
const FIRST_ITEMS = 50;

/** The links under a project ("Edit profile", "Search results") and the days focused search ran, one row per day. */
function SearchResults({ project }: { project: ProjectView }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<SearchesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);

  function toggleOpen() {
    const next = !open;
    setOpen(next);
    if (next && !data) {
      setError(null);
      getJson<SearchesResponse>(`/api/searches?project=${encodeURIComponent(project.id)}`)
        .then(setData)
        .catch((err) => setError(`The search results could not be loaded: ${reason(err)}.`));
    }
  }

  return (
    <>
      <div className="more">
        {project.hasProfile && (
          <a className="link-oak" href={`/profiles?project=${encodeURIComponent(project.id)}`}>
            Edit profile
          </a>
        )}
        <button type="button" className="link quiet" aria-expanded={open} onClick={toggleOpen}>
          Search results
        </button>
      </div>
      {open && (
        <div className="panel found-panel">
          {error && (
            <p className="card-error" role="alert">
              {error}
            </p>
          )}
          {!data && !error && <Loading label="Reading the search results…" />}
          {data && data.days.length === 0 && data.failedDays.length === 0 && (
            <p>{project.focusedSearch ? "No searches yet. The next run makes them." : "No searches. Focused search is off for this project."}</p>
          )}
          {data && data.days.length > 0 && (
            <table className="found">
              <caption className="visually-hidden">Search results for {project.name}, by day</caption>
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  <th scope="col" className="count">Items found</th>
                </tr>
              </thead>
              <tbody>
                {data.days.map((d) => (
                  <tr key={d.date}>
                    <th scope="row">
                      <button type="button" className="link-oak" aria-expanded={day === d.date} onClick={() => setDay(day === d.date ? null : d.date)}>
                        {shortDate(d.date)}
                      </button>
                    </th>
                    <td className="count">{d.items}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {day && <FoundItems key={day} project={project} date={day} />}
          {data && data.failedDays.length > 0 && (
            <p className="panel-foot">{data.failedDays.map((d) => `No searches on ${shortDate(d.date)}: ${d.reason}.`).join(" ")}</p>
          )}
        </div>
      )}
    </>
  );
}

/** What one day's searches found: one row per item, best ranking score first. */
function FoundItems({ project, date }: { project: ProjectView; date: string }) {
  const [items, setItems] = useState<FoundItemView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    getJson<FoundItemsResponse>(`/api/searches/items?project=${encodeURIComponent(project.id)}&date=${date}`)
      .then((body) => setItems(body.items))
      .catch((err) => setError(`The items could not be loaded: ${reason(err)}.`));
  }, [project.id, date]);

  if (error) {
    return (
      <p className="card-error" role="alert">
        {error}
      </p>
    );
  }
  if (!items) return <Loading label="Reading the items…" />;
  if (items.length === 0) return <p className="found-lead">The searches on {shortDate(date)} found nothing.</p>;
  const shown = all ? items : items.slice(0, FIRST_ITEMS);
  return (
    <>
      <h4 className="found-day">
        Found on {shortDate(date)}, best score first
      </h4>
      <table className="found found-items">
        <caption className="visually-hidden">
          Items found for {project.name} on {shortDate(date)}
        </caption>
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col">Published</th>
            <th scope="col" className="num">Score</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((item) => (
            <tr key={item.itemId}>
              <td>
                <a className="title" href={item.url} target="_blank" rel="noopener noreferrer">
                  {item.title}
                </a>
              </td>
              <td className="when">{item.publishedAt ? publishedDay(item.publishedAt) : "no date"}</td>
              {item.score === null ? <td className="score-none">none</td> : <td className="num">{item.score.toFixed(2)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {!all && items.length > FIRST_ITEMS && (
        <button type="button" className="link-oak" onClick={() => setAll(true)}>
          Show all {items.length} items
        </button>
      )}
    </>
  );
}

/** "29 Nov 2026" */
function publishedDay(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? "no date" : at.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** How many items the project's next edition holds. The number is saved when the owner leaves the box or presses Enter. */
function ItemsPerDay({ project, onSave }: { project: ProjectView; onSave: (size: number) => Promise<boolean> }) {
  const [text, setText] = useState(String(project.editionSize));
  useEffect(() => setText(String(project.editionSize)), [project.editionSize]);

  async function commit() {
    const size = Number(text);
    if (!isEditionSize(size)) {
      setText(String(project.editionSize));
      return;
    }
    if (size === project.editionSize) return;
    if (!(await onSave(size))) setText(String(project.editionSize));
  }

  return (
    <input
      className="size"
      type="number"
      inputMode="numeric"
      min={MIN_EDITION_SIZE}
      max={MAX_EDITION_SIZE}
      step={1}
      value={text}
      aria-label={`Items per day for ${project.name}`}
      title={`How many items the next run puts in this project's edition, from ${MIN_EDITION_SIZE} to ${MAX_EDITION_SIZE}`}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

function profileState(p: ProjectView): string {
  if (p.hasProfile && p.profileEmpty) {
    if (p.profileWriteStopped) {
      return "Profile file has no summary or search terms yet. Profile writing stopped after three failed days in a row. Edit the profile or change the project's files to try again.";
    }
    if (!p.on) return "Profile file has no summary or search terms yet · no feed.";
    if (p.profileWriting) return "Profile file has no summary or search terms yet. The next run writes one.";
    return "Profile file has no summary or search terms yet. Profile writing is switched off, so this project gets no items until paid.profiles is switched on in config.json.";
  }
  if (p.profileWriteStopped) {
    if (p.hasProfile) {
      return `Profile file in the project folder${p.on ? "" : " · no feed"}. Profile writing stopped after three failed days in a row. Edit the profile or change the project's files to try again.`;
    }
    return `Profile writing stopped after three failed days in a row${p.on ? "" : " · no feed"}. Change the project's files or add a profile file to try again.`;
  }
  if (p.hasProfile) return `Profile file in the project folder${p.on ? "" : " · no feed"}`;
  if (!p.profileWriting) {
    return p.on
      ? "No profile yet. Profile writing is switched off, so this project gets no profile and no items until paid.profiles is switched on in config.json."
      : "No profile yet · no feed. Profile writing is switched off, so switching it on gives no profile and no items until paid.profiles is switched on in config.json.";
  }
  if (!p.on) return "No profile yet · no feed";
  return "No profile yet. The next run writes one.";
}
