// The keyboard shortcut overlay, opened with "?" or from the rail. A native
// dialog: it traps focus, closes on Escape and gives focus back on close.
import { useEffect, useRef } from "react";
import { SHORTCUTS } from "./triage.ts";

export function ShortcutOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} className="shortcuts" aria-labelledby="shortcuts-title" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <h2 id="shortcuts-title">Keyboard shortcuts</h2>
      <p className="shortcuts-lead">Move to a card, then react without reaching for the mouse.</p>
      <table className="shortcut-table">
        <tbody>
          {SHORTCUTS.map((s) => (
            <tr key={s.keys.join()}>
              <th scope="row">
                {s.keys.map((k, i) => (
                  <span key={k}>
                    {i > 0 && " "}
                    <kbd translate="no">{k}</kbd>
                  </span>
                ))}
              </th>
              <td>{s.does}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form method="dialog" className="shortcuts-actions">
        <button className="btn" type="submit">
          Close
        </button>
      </form>
    </dialog>
  );
}
