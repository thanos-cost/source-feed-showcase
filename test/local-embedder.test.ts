// The production embedder adapter. It loads the model only from the data
// folder, so ranking never makes a network request. The model itself is not
// in the repository; scripts/record-embeddings.ts runs it to make fixtures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalEmbedder, LOCAL_MODEL } from "../src/engine/embed/local-embedder.ts";

test("with no model installed in the data folder, the embedder fails plainly and does not try to download one", async () => {
  const modelDir = mkdtempSync(join(tmpdir(), "source-feed-models-"));
  const embedder = createLocalEmbedder({ modelDir });

  assert.equal(embedder.model, LOCAL_MODEL);
  await assert.rejects(embedder.embed(["a local-first knowledge base"]), /not installed.*install-model/s);
});
