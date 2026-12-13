// Records real Claude Haiku 5.5 replies to profile-writing requests as test
// fixtures, in place of the hand-written "-derived" ones the tests use now.
// It makes paid requests (a fraction of a cent each): run it only with the
// owner's approval. The key is read from the secrets file and never printed.
//   node scripts/record-profile-replies.ts [name ...]
// Each case builds its request from the fixture projects and recorded git and
// gh output, as the tests do, and writes test/fixtures/model/<name>.json and,
// for a reply that can be used, the profile file the run would write to
// test/fixtures/profiles/<profile>.md. After recording: point the tests at the
// new names, run scripts/record-embeddings.ts --only profiles for the new
// profile texts, and take out the "-derived" fixtures they replace.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModelRequest } from "../src/engine/model/model-client.ts";
import { createAnthropicClient } from "../src/engine/model/anthropic-client.ts";
import { costOfReply } from "../src/engine/paid/prices.ts";
import { formatProfile, otherText, parseProfile } from "../src/engine/profile.ts";
import { buildProfileRequest, buildRewriteRequest, readProfileReply } from "../src/engine/profile-prompt.ts";
import type { CommandRunner } from "../src/engine/projects/command-runner.ts";
import { gatherMaterial } from "../src/engine/projects/project-material.ts";
import { DEFAULT_SECRETS_FILE, readSecrets } from "../src/engine/secrets.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const FIXTURES = join(ROOT, "test/fixtures");

/** The material of a fixture project copied to a temporary folder named as the tests name it, with recorded git and gh output. */
async function material(fixtureProject: string, name: string, git: string, gh: string) {
  const dir = join(mkdtempSync(join(tmpdir(), "source-feed-record-")), name);
  cpSync(join(FIXTURES, "projects", fixtureProject), dir, { recursive: true });
  const commands: CommandRunner = { run: async (command) => readFileSync(join(FIXTURES, "commands", command === "git" ? git : gh), "utf8") };
  return (await gatherMaterial({ id: name, name, path: dir }, commands)).material;
}

const HOSTILE = "tide-tables-hostile-derived";
const cases: Record<string, { name: string; request: () => Promise<ModelRequest>; profile: string }> = {
  "profile-written": {
    name: "source-feed",
    request: async () => buildProfileRequest("source-feed", await material("source-feed", "source-feed", "source-feed-git-log.txt", "source-feed-gh-issues.json")),
    profile: "source-feed-written",
  },
  "profile-rewritten": {
    name: "source-feed",
    request: async () => {
      const current = readFileSync(join(FIXTURES, "profiles", "source-feed-v1.md"), "utf8");
      const fresh = await material("source-feed", "source-feed", "source-feed-git-log.txt", "source-feed-gh-issues.json");
      return buildRewriteRequest("source-feed", fresh, parseProfile(current), otherText(current));
    },
    profile: "source-feed-rewritten",
  },
  "profile-hostile": {
    name: HOSTILE,
    request: async () =>
      buildProfileRequest(HOSTILE, await material(HOSTILE, HOSTILE, "tide-tables-hostile-git-log-derived.txt", "tide-tables-hostile-gh-issues-derived.json")),
    profile: "tide-tables-hostile-written",
  },
};

const key = readSecrets(DEFAULT_SECRETS_FILE).get("ANTHROPIC_API_KEY");
if (!key) throw new Error("ANTHROPIC_API_KEY is not in the secrets file");
const client = createAnthropicClient(key);

let total = 0;
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(cases);
for (const name of names) {
  const c = cases[name];
  if (!c) throw new Error(`Unknown case ${name}`);
  const request = await c.request();
  const reply = await client.send(request);
  const cost = costOfReply(request.model, reply);
  total += cost ?? 0;
  writeFileSync(join(FIXTURES, "model", `${name}.json`), `${JSON.stringify({ recordedAt: new Date().toISOString(), request, reply }, null, 2)}\n`);
  const outcome = readProfileReply(reply);
  if (outcome.status === "written") writeFileSync(join(FIXTURES, "profiles", `${c.profile}.md`), formatProfile(c.name, outcome.parts));
  console.log(`${name}: ${outcome.status}${outcome.status === "written" ? "" : ` (${outcome.reason})`}, cost ${cost === null ? "unknown" : `$${cost.toFixed(6)}`}`);
}
console.log(`Total: $${total.toFixed(6)}`);
