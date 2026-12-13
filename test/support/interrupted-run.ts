// Run in a child process by the resume test. It starts a run and kills its own
// process, with no chance to clean up, when the run reaches the URL given as the
// second argument. That is what a closed laptop lid or a crash does to a run.
import { runDay } from "../../src/engine/run.ts";
import { fixedClock, recordedEmbedder, recordedFetcher } from "./world.ts";

const [dataDir, killAt, clockIso, ...routes] = process.argv.slice(2);
const recorded = recordedFetcher(Object.fromEntries(routes.map((r) => r.split("=") as [string, string])));
await runDay({
  dataDir: dataDir!,
  clock: fixedClock(clockIso!),
  fetcher: {
    async fetchText(url) {
      if (url === killAt) process.kill(process.pid, "SIGKILL");
      return recorded.fetchText(url);
    },
  },
  embedder: recordedEmbedder(),
});
