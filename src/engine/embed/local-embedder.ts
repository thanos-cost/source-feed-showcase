// Production Embedder: a small open embedding model run inside the engine by
// transformers.js (ONNX), with no separate service. Weights live in the data
// folder. Ranking loads them with remote downloads switched off, so it makes
// no network request; installLocalModel() is the one-off download, run only
// from the command line.
import { env, pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";
import type { Embedder } from "./embedder.ts";

export const LOCAL_MODEL = "Xenova/bge-small-en-v1.5";
const DTYPE = "q8";
const BATCH = 32;

export function createLocalEmbedder({ modelDir }: { modelDir: string }): Embedder {
  let loading: Promise<FeatureExtractionPipeline> | undefined;
  return {
    model: LOCAL_MODEL,
    async embed(texts) {
      loading ??= load(modelDir, false).catch((err: unknown) => {
        loading = undefined;
        throw new Error(
          `Local model ${LOCAL_MODEL} is not installed in ${modelDir} or could not be loaded ` +
            `(${err instanceof Error ? err.message : String(err)}). Run: npm run install-model`,
        );
      });
      const extract = await loading;
      const vectors: Float32Array[] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const out = await extract(texts.slice(i, i + BATCH), { pooling: "cls", normalize: true });
        const [rows, dims] = out.dims as [number, number];
        const data = out.data as Float32Array;
        for (let r = 0; r < rows; r++) vectors.push(data.slice(r * dims, (r + 1) * dims));
      }
      return vectors;
    },
  };
}

/** Download the model's weights into the data folder. Free; needs the network once. */
export async function installLocalModel({ modelDir }: { modelDir: string }): Promise<void> {
  await load(modelDir, true);
}

async function load(modelDir: string, allowDownload: boolean): Promise<FeatureExtractionPipeline> {
  env.allowLocalModels = true;
  env.localModelPath = modelDir;
  env.cacheDir = modelDir;
  env.allowRemoteModels = allowDownload;
  // Calling pipeline() through a narrowed signature: its full overload set is too large for the type checker.
  const load = pipeline as unknown as (task: "feature-extraction", model: string, options: { dtype: string }) => Promise<FeatureExtractionPipeline>;
  return load("feature-extraction", LOCAL_MODEL, { dtype: DTYPE });
}
