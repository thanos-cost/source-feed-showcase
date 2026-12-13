// The local scorer's one interface. Rank calls only this, so another
// embedding model can replace the current one without touching the rest.
export type Embedder = {
  /** Names the model; stored with every vector and score so a model change is visible. */
  model: string;
  /** One vector per text, in order. Throws if the model cannot run. */
  embed(texts: string[]): Promise<Float32Array[]>;
};
