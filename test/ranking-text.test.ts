// What local ranking reads from a profile. The local model (bge-small-en-v1.5)
// keeps only the first 512 tokens of a text, so the approved summary and
// search terms come before any other text the owner keeps in the file. The
// retired private description section is never part of it.
// Tokens are counted with the model's real tokenizer, recorded in
// test/fixtures/tokenizer/ from the installed model; it loads offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AutoTokenizer, env } from "@huggingface/transformers";
import { LOCAL_MODEL } from "../src/engine/embed/local-embedder.ts";
import { formatProfile, otherText, parseProfile, rankingText } from "../src/engine/profile.ts";

const MAX_TOKENS = 512;

async function tokenizer() {
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = new URL("./fixtures/tokenizer/", import.meta.url).pathname;
  return AutoTokenizer.from_pretrained(LOCAL_MODEL);
}

const SUMMARY = "A native Swift app that keeps a personal knowledge base as plain files and writes cited wiki pages.";
const TERMS = ["local language models", "citation accuracy"];
const WRITTEN = formatProfile("kb-llm-web", { approvedSummary: SUMMARY, approvedSearchTerms: TERMS, questions: ["Which models run well on a Mac?"], avoid: ["crypto"] });

const paragraph =
  "The app stores every Source and Topic as a plain Markdown file on disk, watches the folder for changes, " +
  "rebuilds its index in the background and asks a language model to write a synthesised page with citations. ";
const LONG = Array.from({ length: 20 }, (_, i) => `${i + 1}. ${paragraph}`).join("\n");

test("a profile the run writes has the four parts under their headings, and reads back as written", () => {
  assert.deepEqual(parseProfile(WRITTEN), { approvedSummary: SUMMARY, approvedSearchTerms: TERMS, questions: ["Which models run well on a Mac?"], avoid: ["crypto"] });
  assert.deepEqual(WRITTEN.match(/^## .+$/gm), ["## Approved summary", "## Approved search terms", "## Questions and interests", "## Things to avoid"]);
  assert.match(WRITTEN, /^# kb-llm-web\n/);
});

test("with notes longer than the model reads, the approved summary and search terms still fall inside the first 512 tokens", async () => {
  const tok = await tokenizer();
  const text = rankingText(`${WRITTEN}\n## Notes\n\n${LONG}\n`);

  assert.ok(tok.encode(text).length > MAX_TOKENS, "the test profile must be longer than the model's limit");

  // What the model actually sees: the first 512 tokens, including its start and end markers.
  const kept = tok.decode(tok.encode(text).slice(0, MAX_TOKENS), { skip_special_tokens: true });
  assert.ok(kept.includes(SUMMARY.toLowerCase().replace(/\.$/, "")), "approved summary is inside the first 512 tokens");
  for (const term of TERMS) assert.ok(kept.includes(term), `search term "${term}" is inside the first 512 tokens`);
});

test("ranking text is the title, approved summary and approved search terms, without questions, things to avoid or guidance", () => {
  const text = rankingText(WRITTEN);

  assert.equal(text, `# kb-llm-web\n\n## Approved summary\n\n${SUMMARY}\n\n## Approved search terms\n\n- ${TERMS[0]}\n- ${TERMS[1]}`);
  assert.ok(!text.includes("Which models run well"), "questions are scored on their own");
  assert.ok(!text.includes("crypto"), "things to avoid are scored on their own");
  assert.ok(!text.includes("<!--"), "guidance comments are left out");
});

test("a private description section left in an older file is not ranked on, wherever it sits, and is not counted as the owner's other text", () => {
  const section = `## Private description\n\n<!-- Drafted on this Mac. -->\n\n${LONG}\n`;
  const first = WRITTEN.replace("## Approved summary", `${section}\n## Approved summary`);
  const last = `${WRITTEN}\n${section.replace("## Private", "##  private")}`;

  for (const text of [first, last]) {
    assert.equal(rankingText(text), rankingText(WRITTEN));
    assert.equal(otherText(text), "");
    assert.deepEqual(parseProfile(text), parseProfile(WRITTEN));
  }
});

test("a profile written as free text, without the template's sections, is ranked on all of its text", () => {
  const free = "# kb-llm-web\n\nA native Swift app for macOS.\n\nCares about: citation accuracy.\n";

  assert.equal(rankingText(free), free.trimEnd());
  assert.equal(otherText(free), "A native Swift app for macOS.\n\nCares about: citation accuracy.");
});

test("a section the owner added comes after the summary and search terms, and is the other text a rewrite reads", () => {
  const text = rankingText(`${WRITTEN}\n## Notes\n\nAn extra section the owner added.\n`);

  assert.ok(text.indexOf(TERMS[1]!) < text.indexOf("An extra section the owner added."));
  assert.equal(otherText(`${WRITTEN}\n## Notes\n\nAn extra section the owner added.\n`), "## Notes\n\nAn extra section the owner added.");
});
