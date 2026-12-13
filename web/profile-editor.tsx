// One project's profile on the Profiles page (/profiles?project=ID). It edits
// the profile file's four parts and approves the summary and search terms by
// an explicit action. The file stays the source:
// every save sends the version it was loaded from, and a stale one is refused.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type TextareaHTMLAttributes } from "react";
import type { ApprovalView, ProfileApproveRequest, ProfileEditRequest, ProfileParts, ProfileView } from "./api-types.ts";

type Draft = { approvedSummary: string; approvedSearchTerms: string; questions: string; avoid: string };

const toDraft = (p: ProfileParts): Draft => ({
  approvedSummary: p.approvedSummary,
  approvedSearchTerms: p.approvedSearchTerms.join("\n"),
  questions: p.questions.join("\n"),
  avoid: p.avoid.join("\n"),
});
const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

/** Only the parts the owner changed, so an untouched section is never rewritten. */
function changedParts(draft: Draft, saved: ProfileParts): Partial<ProfileParts> {
  const parts: Partial<ProfileParts> = {};
  if (draft.approvedSummary.trim() !== saved.approvedSummary) parts.approvedSummary = draft.approvedSummary;
  for (const key of ["approvedSearchTerms", "questions", "avoid"] as const) {
    if (lines(draft[key]).join("\n") !== saved[key].join("\n")) parts[key] = lines(draft[key]);
  }
  return parts;
}

async function postJson(url: string, body: unknown): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

export function ProfileEditor({ id }: { id: string }) {
  const [profile, setProfile] = useState<ProfileView | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/profiles/${encodeURIComponent(id)}`;

  function load(next: ProfileView) {
    setProfile(next);
    setDraft(toDraft(next.parts));
  }

  useEffect(() => {
    fetch(url)
      .then(async (res) => (res.ok ? load((await res.json()) as ProfileView) : setMessage(((await res.json()) as { error: string }).error)))
      .catch((err: Error) => setMessage(`The profile could not be loaded: ${err.message}`));
  }, [url]);

  if (!profile || !draft) {
    return (
      <>
        <Head name={id} />
        {message && <p role="alert">{message}</p>}
      </>
    );
  }

  const changes = changedParts(draft, profile.parts);
  const unsaved = Object.keys(changes).length > 0;

  /** Sends a write and shows the result. A 409 means the file changed underneath the page. */
  async function send(path: string, body: unknown, done: string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await postJson(path, body);
      if (res.status === 200) {
        load(res.body as ProfileView);
        setMessage(done);
      } else if (res.status === 409) {
        const conflict = res.body as { error: string; profile: ProfileView };
        setProfile(conflict.profile);
        setMessage(conflict.error);
      } else {
        setMessage((res.body as { error?: string } | null)?.error ?? `HTTP ${res.status}`);
      }
    } catch (err) {
      setMessage(`Nothing was saved: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  const save = () => send(url, { version: profile.version, parts: changes } satisfies ProfileEditRequest, "Saved to the profile file.");
  const approve = (part: ProfileApproveRequest["part"]) =>
    send(`${url}/approve`, { version: profile.version, part } satisfies ProfileApproveRequest, part === "summary" ? "Summary approved." : "Search terms approved.");
  const field = (key: keyof Draft) => ({
    id: `part-${key}`,
    value: draft[key],
    onChange: (e: { target: { value: string } }) => setDraft({ ...draft, [key]: e.target.value }),
  });

  return (
    <>
      <Head name={profile.name} file={profile.file} />
      <section className="drawer" aria-label="Profile">
        <div className="drawer-body profile-body">
          <div className="col-head profile-row" aria-hidden="true">
            <span>Part</span>
            <span>Text</span>
          </div>
          <Field
            for="part-approvedSummary"
            label="Approved summary"
            hint="A few sentences on what this project is and needs. Explanations receive this text. After you edit it, they receive it again once you approve it."
            approval={profile.approval.summary}
            onApprove={() => approve("summary")}
            approveDisabled={busy || unsaved}
          >
            <GrowingTextarea rows={6} {...field("approvedSummary")} />
          </Field>
          <Field
            for="part-approvedSearchTerms"
            label="Approved search terms"
            hint="One per line. Only approved terms are sent to public search services. After you edit them, approve them again."
            approval={profile.approval.searchTerms}
            onApprove={() => approve("searchTerms")}
            approveDisabled={busy || unsaved}
          >
            <GrowingTextarea rows={6} {...field("approvedSearchTerms")} />
          </Field>
          <Field for="part-questions" label="Questions and interests" hint="One per line. Items that answer these rank higher.">
            <GrowingTextarea rows={6} {...field("questions")} />
          </Field>
          <Field for="part-avoid" label="Things to avoid" hint="One per line. Items about these rank lower.">
            <GrowingTextarea rows={6} {...field("avoid")} />
          </Field>
          <div className="actions save-row">
            <button type="button" className="btn" disabled={busy || !unsaved} onClick={save}>
              Save to file
            </button>
            {unsaved && (
              <button type="button" className="link-oak" onClick={() => setDraft(toDraft(profile.parts))}>
                Discard changes
              </button>
            )}
            <p className="summary" role="status">
              {message ?? (unsaved ? "Unsaved changes. Save before approving." : "")}
            </p>
          </div>
        </div>
      </section>
    </>
  );
}

/**
 * A text box as tall as its text, so nothing scrolls inside it. rows is its
 * starting height when the text is short. It can still be dragged taller.
 */
function GrowingTextarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  function fit(box: HTMLTextAreaElement) {
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight + 2}px`;
  }
  useLayoutEffect(() => {
    if (ref.current) fit(ref.current);
  }, [props.value]);
  useEffect(() => {
    const box = ref.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    let lastWidth = box.clientWidth;
    const observer = new ResizeObserver(() => {
      if (box.clientWidth === lastWidth) return;
      lastWidth = box.clientWidth;
      fit(box);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return <textarea ref={ref} {...props} />;
}

function Head({ name, file }: { name: string; file?: string }) {
  return (
    <header className="page-head">
      <h1>{name}</h1>
      <p className="summary">{file ? `Profile file: ${file}` : "Profile"}</p>
      <a className="link-oak" href="/profiles">
        All projects
      </a>
    </header>
  );
}

const APPROVAL_TEXT: Record<ApprovalView["status"], string> = {
  empty: "Nothing written yet",
  unapproved: "Not approved",
  approved: "Approved",
  changed: "Edited since approval",
};

function Field(props: {
  for: string;
  label: string;
  hint: string;
  children: ReactNode;
  approval?: ApprovalView;
  onApprove?: () => void;
  approveDisabled?: boolean;
}) {
  const { approval } = props;
  return (
    <div className="card profile-row">
      <span className="item">
        <label className="field-label" htmlFor={props.for}>
          {props.label}
        </label>
        <span className="facts">{props.hint}</span>
        {approval && (
          <span className="approval">
            <span className="stamp" data-status={approval.status}>
              {APPROVAL_TEXT[approval.status]}
              {approval.status === "approved" && approval.approvedAt ? ` · ${approval.approvedAt.slice(0, 10)}` : ""}
            </span>
            {approval.status !== "approved" && approval.status !== "empty" && (
              <button type="button" className="btn" disabled={props.approveDisabled} onClick={props.onApprove}>
                Approve
              </button>
            )}
          </span>
        )}
      </span>
      {props.children}
    </div>
  );
}
