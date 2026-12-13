// Learn: a small per-profile classifier trained on the owner's thumbs over the
// local item vectors. It adjusts the closeness score up or down; it never
// removes an item. Until a profile has enough reactions, the score is plain
// closeness. Reactions are read only through learningReactions().
import type { Db } from "./db.ts";
import { learningReactions } from "./reactions.ts";

/** A profile needs this many reactions, with at least one up and one down, before learning adjusts its scores. */
export const MIN_REACTIONS = 5;
/** The largest change learning can make to a score, up or down. Closeness lies between 0 and 1. */
export const LEARNING_WEIGHT = 0.1;

/** What learning added to one item's score. adjustment is null while the profile has too few reactions. */
export type LearningPart = { adjustment: number | null; reactions: number };

/** A trained classifier: the adjustment it gives an item vector. */
export type Learner = { reactions: number; adjust(vector: Float32Array): number };

export type Example = { vector: Float32Array; up: boolean };

const STEPS = 400;
const RATE = 0.5;
const L2 = 0.01;

/**
 * Train a logistic classifier on liked and disliked vectors. Returns undefined
 * when there are too few examples. Vectors are centred on the examples' mean,
 * because the model's vectors share a large common direction. Up and down are
 * weighted equally whatever their counts, and training is deterministic.
 */
export function train(examples: Example[]): Learner | undefined {
  const ups = examples.filter((e) => e.up).length;
  const downs = examples.length - ups;
  if (examples.length < MIN_REACTIONS || ups === 0 || downs === 0) return undefined;
  const dim = examples[0]!.vector.length;
  const mean = new Float64Array(dim);
  for (const e of examples) for (let i = 0; i < dim; i++) mean[i]! += e.vector[i]! / examples.length;
  const xs = examples.map((e) => Float64Array.from(e.vector, (v, i) => v - mean[i]!));
  const weightOf = (up: boolean) => examples.length / (2 * (up ? ups : downs));
  const w = new Float64Array(dim);
  let bias = 0;
  for (let step = 0; step < STEPS; step++) {
    const grad = new Float64Array(dim);
    let gradBias = 0;
    examples.forEach((e, n) => {
      const x = xs[n]!;
      const error = (sigmoid(dotWith(w, x) + bias) - (e.up ? 1 : 0)) * weightOf(e.up);
      for (let i = 0; i < dim; i++) grad[i]! += error * x[i]!;
      gradBias += error;
    });
    for (let i = 0; i < dim; i++) w[i]! -= RATE * (grad[i]! / examples.length + L2 * w[i]!);
    bias -= (RATE * gradBias) / examples.length;
  }
  return {
    reactions: examples.length,
    adjust(vector) {
      let z = bias;
      for (let i = 0; i < dim; i++) z += w[i]! * (vector[i]! - mean[i]!);
      return round(LEARNING_WEIGHT * (2 * sigmoid(z) - 1));
    },
  };
}

/** Train a profile's classifier from its current reactions, using the stored item vectors of one model. */
export function learnerFor(db: Db, profileId: string, vectors: Map<number, Float32Array>): { learner?: Learner; reactions: number } {
  const reactions = learningReactions(db, profileId);
  const examples = reactions.flatMap((r) => {
    const vector = vectors.get(r.itemId);
    return vector ? [{ vector, up: r.reaction === "up" }] : [];
  });
  return { learner: train(examples), reactions: reactions.length };
}

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

function dotWith(w: Float64Array, x: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < w.length; i++) sum += w[i]! * x[i]!;
  return sum;
}

function round(x: number): number {
  return Math.round(x * 10000) / 10000;
}
