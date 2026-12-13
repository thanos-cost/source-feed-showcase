// The Save button from DESIGN.md: white face, and when pressed a Saved Wash
// face with an oak border, a filled bookmark and the label "Saved".
export function SaveButton({ saved, busy, onToggle }: { saved: boolean; busy?: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="btn save" aria-pressed={saved} disabled={busy} onClick={onToggle}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4 2h8v12l-4-3-4 3V2Z" />
      </svg>
      {saved ? "Saved" : "Save"}
    </button>
  );
}
