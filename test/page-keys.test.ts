// The page interface, keyboard side: which key does what during triage, and the
// call number filed on each card. Plain functions the page calls; no browser needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { triageAction, SHORTCUTS } from "../web/triage.ts";
import { callNumber, stampDate } from "../web/catalogue.ts";

const plain = { metaKey: false, ctrlKey: false, altKey: false, inField: false };

test("an edition is triaged from the keyboard: move, react, save, open, undo and help", () => {
  const got = ["j", "k", "u", "d", "s", "o", "w", "Enter", "z", "?"].map((key) => triageAction({ key, ...plain }));
  assert.deepEqual(got, ["next", "previous", "up", "down", "save", "more", "why", "open", "undo", "help"]);
});

test("keys typed into a field, or with a modifier, are left to the browser", () => {
  assert.equal(triageAction({ ...plain, key: "j", inField: true }), null);
  assert.equal(triageAction({ ...plain, key: "s", metaKey: true }), null);
  assert.equal(triageAction({ ...plain, key: "d", ctrlKey: true }), null);
  assert.equal(triageAction({ ...plain, key: "x" }), null);
});

test("the shortcut overlay lists every key the page answers", () => {
  const listed = SHORTCUTS.flatMap((s) => s.keys);
  for (const key of ["j", "k", "u", "d", "s", "o", "w", "Enter", "z", "?"]) assert.ok(listed.includes(key), key);
});

test("each card carries a call number: three letters from the project name and the item number", () => {
  assert.equal(callNumber("source-feed", 31), "SRF 031");
  assert.equal(callNumber("kb-llm-web", 118), "KLW 118");
  assert.equal(callNumber("SynthesisKB", 7), "SNK 007");
  assert.equal(callNumber("notes", 1204), "NTS 1204");
  assert.equal(callNumber("2026", 5), "ITM 005");
});

test("a reaction stamp names the day it was given, in the reader's time zone", () => {
  assert.equal(stampDate("2026-11-29T09:15:00.000Z", "UTC"), "29 NOV");
  assert.equal(stampDate("2026-11-29T23:30:00.000Z", "Europe/Athens"), "30 NOV");
});

test("an old item's age reads in months past two months and in years past two years, not as a raw day count", async () => {
  const { formatAge } = await import("../src/engine/age.ts");
  const now = new Date("2026-11-29T09:00:00Z");
  assert.equal(formatAge(new Date("2026-11-20T09:00:00Z"), now), "9d");
  assert.equal(formatAge(new Date("2026-10-01T09:00:00Z"), now), "59d");
  assert.equal(formatAge(new Date("2026-05-29T09:00:00Z"), now), "6mo");
  assert.equal(formatAge(new Date("2023-01-01T00:00:00Z"), now), "3y");
});
