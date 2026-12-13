// Keyboard triage: which key does what on the Today page. The page turns an
// action into a move or a dispatch to the focused card (see today.tsx).
// To add a key, add it to KEY_ACTIONS and to SHORTCUTS, which the overlay lists.
export type TriageAction = "next" | "previous" | "up" | "down" | "save" | "more" | "why" | "open" | "undo" | "help";

const KEY_ACTIONS: Record<string, TriageAction> = {
  j: "next",
  k: "previous",
  u: "up",
  d: "down",
  s: "save",
  o: "more",
  w: "why",
  Enter: "open",
  z: "undo",
  "?": "help",
};

export type KeyInput = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; inField: boolean };

/** The triage action for a key press, or null when the page should leave it alone. */
export function triageAction(e: KeyInput): TriageAction | null {
  if (e.metaKey || e.ctrlKey || e.altKey || e.inField) return null;
  return Object.hasOwn(KEY_ACTIONS, e.key) ? KEY_ACTIONS[e.key]! : null;
}

/** Actions that act on the focused card, as opposed to moving or page-wide ones. */
export const CARD_ACTIONS: readonly TriageAction[] = ["up", "down", "save", "more", "why", "open"];

/** What the shortcut overlay and the rail legend show, in reading order. */
export const SHORTCUTS: { keys: string[]; does: string }[] = [
  { keys: ["j", "k"], does: "Next card, previous card" },
  { keys: ["u"], does: "Thumbs up, or clear it" },
  { keys: ["d"], does: "Thumbs down, or clear it" },
  { keys: ["z"], does: "Undo the last reaction" },
  { keys: ["s"], does: "Save to read later, or remove from Saved" },
  { keys: ["o"], does: "Read more, or show less" },
  { keys: ["w"], does: "Why shown" },
  { keys: ["Enter"], does: "Open the original in a new tab" },
  { keys: ["?"], does: "Show or hide this list" },
];
