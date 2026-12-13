// The designed loading and error states every page uses. Loading waits a moment
// before it shows, so a fast answer never flashes a message.
import { useEffect, useState } from "react";

export function Loading({ label }: { label: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 300);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p className="loading" role="status">
      {shown ? label : ""}
    </p>
  );
}

/** what: "Today's editions", "Your saved entries". detail: the reason in words. */
export function LoadError({ what, detail, onRetry }: { what: string; detail: string; onRetry: () => void }) {
  return (
    <div className="state" role="alert">
      <h2 className="state-title">{what} could not be loaded.</h2>
      <p>
        The reason: {detail}. If the server has stopped, start it again with <code>npm run serve</code>. Nothing you did
        before this was lost.
      </p>
      <div className="state-actions">
        <button type="button" className="btn" onClick={onRetry}>
          Try again
        </button>
      </div>
    </div>
  );
}
