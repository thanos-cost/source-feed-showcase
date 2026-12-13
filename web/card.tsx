// The Entry: one catalogue card in a drawer (DESIGN.md, Card row). Columns: call
// number with its stamps, the item (title, facts, note, links and panels), age,
// and your view (Up, Down, Save). The card owns only what is open on it; the
// reaction and the save live in the Today page, which also answers the keyboard.
//
// Keyboard triage reaches a card as a "triage" DOM event on its element (see
// today.tsx). Later tickets add a panel beside BriefingPanel and WhyPanel,
// opened from a link in the .more row.
import { useEffect, useRef, useState } from "react";
import type { EntryView, FoundByView, PaidResponse, Reaction, WhyView } from "./api-types.ts";
import { BriefingPanel } from "./briefing.tsx";
import { callNumber, stampDate } from "./catalogue.ts";
import { SaveButton } from "./save-button.tsx";
import { SendButton, useSendToTasks } from "./send-button.tsx";
import type { TriageAction } from "./triage.ts";

export const TRIAGE_EVENT = "triage";

type CardProps = {
  profileId: string;
  profileName: string;
  paid: PaidResponse | null;
  entry: EntryView;
  error: string | null;
  saving: boolean;
  onReact: (next: Reaction) => void;
  onSave: () => void;
};

export function Card({ profileId, profileName, paid, entry, error, saving, onReact, onSave }: CardProps) {
  const ref = useRef<HTMLLIElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [whyOpen, setWhyOpen] = useState(false);
  const send = useSendToTasks(profileId, entry.itemId);
  const no = callNumber(profileName, entry.itemId);
  const reacted = entry.reaction !== "neutral";

  // Read more opens the briefing panel (#69) and, with no note, lifts the two-line clamp on the source summary.
  const handle = useRef<(action: TriageAction) => void>(() => {});
  handle.current = (action) => {
    if (action === "up" || action === "down") onReact(entry.reaction === action ? "neutral" : action);
    else if (action === "save") onSave();
    else if (action === "more") setMoreOpen((o) => !o);
    else if (action === "why") setWhyOpen((o) => !o);
    else if (action === "open") window.open(entry.url, "_blank", "noopener,noreferrer");
  };
  useEffect(() => {
    const el = ref.current!;
    const listener = (e: Event) => handle.current((e as CustomEvent<TriageAction>).detail);
    el.addEventListener(TRIAGE_EVENT, listener);
    return () => el.removeEventListener(TRIAGE_EVENT, listener);
  }, []);

  const titleId = `title-${entry.itemId}`;
  return (
    <li ref={ref} className={reacted ? "card today-row reacted" : "card today-row"} tabIndex={0} data-card aria-labelledby={titleId}>
      <div className="callno-cell">
        <span className="callno" translate="no">{no}</span>
        <Stamps entry={entry} />
      </div>
      <div className="item">
        <h3 className="title-line" id={titleId}>
          <a className="title" href={entry.url} target="_blank" rel="noopener noreferrer">
            {entry.title}
          </a>
        </h3>
        <p className="facts">
          {entry.type} · {entry.source}
          {entry.why.exploration && " · exploration pick"}
          {entry.fromEarlierDay && (
            <>
              {" · "}
              <b className="carried">from an earlier day</b>
            </>
          )}
        </p>
        {entry.foundBy && <p className="facts found-by">{foundByText(entry.foundBy)}</p>}
        {entry.note ? (
          <p className="note">{entry.note}</p>
        ) : entry.summary ? (
          <p className={moreOpen ? "note" : "note clamp"}>
            {entry.summary}
          </p>
        ) : (
          <p className="note none">No summary came with this item; the title is all the source gave.</p>
        )}
        <div className="more">
          <button type="button" className="link" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>
            {moreOpen ? "Show less" : "Read more"}
          </button>
          <button type="button" className="link quiet" aria-expanded={whyOpen} onClick={() => setWhyOpen(!whyOpen)}>
            Why shown
          </button>
        </div>
        {moreOpen && <BriefingPanel profileId={profileId} itemId={entry.itemId} initial={entry.briefing} paid={paid} />}
        {whyOpen && <WhyPanel why={entry.why} foundBy={entry.foundBy} />}
        {error && (
          <p className="card-error" role="alert">
            {error}
          </p>
        )}
        {send.error && (
          <p className="card-error" role="alert">
            {send.error}
          </p>
        )}
      </div>
      <span className="age" title={entry.publishedAt ? new Date(entry.publishedAt).toLocaleString("en-GB") : undefined}>
        <span className="visually-hidden">Age: </span>
        {entry.age}
      </span>
      <div className="view" role="group" aria-label="Your view">
        <button type="button" className="btn" aria-pressed={entry.reaction === "up"} onClick={() => onReact(entry.reaction === "up" ? "neutral" : "up")}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 7v7H2.5V7H5Zm0 0 3-5c1 0 1.8.8 1.6 1.8L9.2 6.5h3.6c.9 0 1.5.8 1.3 1.6l-1.2 4.8c-.2.6-.7 1.1-1.4 1.1H5" /></svg>
          Up
        </button>
        <button type="button" className="btn" aria-pressed={entry.reaction === "down"} onClick={() => onReact(entry.reaction === "down" ? "neutral" : "down")}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11 9V2h2.5v7H11Zm0 0-3 5c-1 0-1.8-.8-1.6-1.8l.4-2.7H3.2c-.9 0-1.5-.8-1.3-1.6l1.2-4.8C3.3 2.5 3.8 2 4.5 2H11" /></svg>
          Down
        </button>
        <SaveButton saved={entry.saved} busy={saving} onToggle={onSave} />
        <SendButton state={send} />
        {reacted && (
          <button type="button" className="link-oak undo" onClick={() => onReact("neutral")}>
            Undo
          </button>
        )}
      </div>
    </li>
  );
}

/** Typed stamps filed under the call number: the reaction with its day, and SAVED. */
function Stamps({ entry }: { entry: EntryView }) {
  const reaction = entry.reaction !== "neutral" ? `${entry.reaction.toUpperCase()}${entry.reactedAt ? ` · ${stampDate(entry.reactedAt)}` : ""}` : null;
  if (!reaction && !entry.saved) return null;
  return (
    <div className="stamps">
      {reaction && <span className="stamp">{reaction}</span>}
      {entry.saved && <span className="stamp">Saved</span>}
    </div>
  );
}

/** What an entry found by focused search answers: the issue or question behind its search. */
function foundByText(foundBy: FoundByView): string {
  return foundBy.kind === "specific" ? `Answers: ${foundBy.answers}` : `Found by search: ${foundBy.answers}`;
}

export function WhyPanel({ why, foundBy }: { why: WhyView; foundBy: FoundByView | null }) {
  return (
    <div className="panel">
      <table className="score">
        <caption className="visually-hidden">How this card's place was worked out</caption>
        <tbody>
          {foundBy && (
            <tr>
              <th scope="row">Found by the search</th>
              <td>{foundBy.query}</td>
            </tr>
          )}
          <tr>
            <th scope="row">Closeness to profile</th>
            <td>{why.closeness === null ? "not measured" : why.closeness.toFixed(2)}</td>
          </tr>
          {why.question !== undefined && (
            <tr>
              <th scope="row">Closeness to your nearest question</th>
              <td>{why.question.toFixed(2)}</td>
            </tr>
          )}
          {why.avoid !== undefined && (
            <tr>
              <th scope="row">Closeness to your nearest thing to avoid</th>
              <td>{why.avoid.toFixed(2)}</td>
            </tr>
          )}
          {(why.question !== undefined || why.avoid !== undefined) && why.score !== null && (
            <tr>
              <th scope="row">Score</th>
              <td>{why.score.toFixed(2)}</td>
            </tr>
          )}
          <tr>
            <th scope="row">Learned from your reactions</th>
            <td>{learningFigure(why.learning)}</td>
          </tr>
          {why.usefulness && (
            <tr>
              <th scope="row">Usefulness for this project</th>
              <td>{why.usefulness.score === null ? "not rated" : why.usefulness.score.toFixed(2)}</td>
            </tr>
          )}
          {why.usefulness && why.score !== null && (
            <tr>
              <th scope="row">Combined score</th>
              <td>{why.score.toFixed(2)}</td>
            </tr>
          )}
          <tr>
            <th scope="row">Rank in the day’s pool</th>
            <td>{why.rank === null || why.poolSize === null ? "unknown" : `${why.rank} of ${why.poolSize}`}</td>
          </tr>
        </tbody>
      </table>
      {why.usefulness?.disagree && (
        <p className="why-flag">The local model and the scorer strongly disagree about this item, so judge it for yourself.</p>
      )}
      {why.exploration && (
        <p className="panel-foot">
          The exploration pick: chosen from outside the top of the ranking, so the feed does not narrow to one pattern.
        </p>
      )}
      <p className="panel-foot">
        {why.model ? `Closeness measured on this Mac by ${why.model}.` : "The local model did not run, so this edition is newest first."}
        {why.learning && ` ${learningNote(why.learning)}`}
        {why.usefulness && ` ${usefulnessNote(why.usefulness)}`}
      </p>
    </div>
  );
}

function learningFigure(learning: WhyView["learning"]): string {
  if (!learning) return "not measured";
  if (learning.adjustment === null) return "not yet";
  return `${learning.adjustment >= 0 ? "+" : "−"}${Math.abs(learning.adjustment).toFixed(2)}`;
}

function learningNote(learning: NonNullable<WhyView["learning"]>): string {
  const count = `${learning.reactions} ${learning.reactions === 1 ? "reaction" : "reactions"}`;
  return learning.adjustment === null
    ? `Learning starts once this project has a few thumbs up and down; it has ${count} so far.`
    : `Learning adjusted the score from your ${count} on this project.`;
}

function usefulnessNote(u: NonNullable<WhyView["usefulness"]>): string {
  const share = `${Math.round(u.weight * 100)}%`;
  return u.score === null
    ? `This item was not rated by the scorer, so it keeps its local score, with this project’s average rating (${u.average.toFixed(2)}) in place of one.`
    : `${u.model} rated how likely the item is to help this project; its rating makes up ${share} of the combined score.`;
}
