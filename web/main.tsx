// The local page. The oak rail picks the page from location.pathname
// (DESIGN.md). Each page is its own module:
//   today.tsx    Today: the editions as drawers of cards (card.tsx is the Entry)
//   saved.tsx    Saved: the read-later list, searchable
//   sources.tsx  Sources: what is followed and when each source last worked
//   profiles.tsx Profiles: projects, their profile and feed switch
// To add a page: a STATIC entry in src/server/server.ts, a PAGES entry in
// rail.tsx, and a branch below.
import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useState } from "react";
import type { PaidResponse, SavedResponse } from "./api-types.ts";
import { getJson } from "./http.ts";
import { ProfilesPage } from "./profiles.tsx";
import { Rail, type Page } from "./rail.tsx";
import { SavedPage } from "./saved.tsx";
import { SourcesPage } from "./sources.tsx";
import { TodayPage, type TodayStatus } from "./today.tsx";

function currentPage(): Page {
  if (location.pathname === "/saved") return "saved";
  if (location.pathname === "/profiles") return "profiles";
  if (location.pathname === "/sources") return "sources";
  return "today";
}

const TITLES: Record<Page, string> = { today: "Today", saved: "Saved", sources: "Sources", profiles: "Profiles" };

function App() {
  const page = currentPage();
  const [savedCount, setSavedCount] = useState<number | null>(null);
  const [paid, setPaid] = useState<PaidResponse | null>(null);
  const [status, setStatus] = useState<TodayStatus>({ left: null, lastRunAt: undefined });
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    document.title = `${TITLES[page]} · Source Feed`;
    getJson<SavedResponse>("/api/saved")
      .then((body) => setSavedCount(body.entries.length))
      .catch(() => setSavedCount(null));
    getJson<PaidResponse>("/api/paid")
      .then(setPaid)
      .catch(() => setPaid(null));
  }, [page]);
  const onCountChange = useCallback((delta: number) => setSavedCount((n) => (n === null ? n : n + delta)), []);
  const onStatus = useCallback((s: TodayStatus) => setStatus(s), []);

  return (
    <>
      <a className="skip" href="#main">
        Skip to the page
      </a>
      <Rail
        page={page}
        counts={{ today: status.left, saved: savedCount }}
        lastRunAt={status.lastRunAt}
        paid={paid}
        onShortcuts={page === "today" ? () => setHelpOpen(true) : null}
      />
      <main className="main" id="main" tabIndex={-1}>
        {page === "saved" ? (
          <SavedPage onCountChange={onCountChange} />
        ) : page === "sources" ? (
          <SourcesPage />
        ) : page === "profiles" ? (
          <ProfilesPage />
        ) : (
          <TodayPage paid={paid} onCountChange={onCountChange} onStatus={onStatus} helpOpen={helpOpen} setHelpOpen={setHelpOpen} />
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
