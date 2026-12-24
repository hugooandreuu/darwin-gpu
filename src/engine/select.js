// Who gets to have children. Runs on the CPU: it is one small sort per generation.

export const ELITE = 0x80000000; // flag on a parent index: copy it without mutating

/** Weighted sum of the reward terms of every agent. `totals` is [agent × term]. */
export function fitness(totals, terms, weights) {
  const n = totals.length / terms.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let f = 0;
    for (let k = 0; k < terms.length; k++) f += totals[i * terms.length + k] * (weights[terms[k]] ?? 0);
    out[i] = Number.isFinite(f) ? f : -Infinity;
  }
  return out;
}

/** Agent indices, best first. Ties keep their order. */
export function rank(fit) {
  return Uint32Array.from(fit.keys()).sort((a, b) => (fit[b] > fit[a]) - (fit[b] < fit[a]) || a - b);
}

/**
 * Truncation selection: the best `elite` survive untouched in the first slots,
 * the rest are mutated children of a random member of the best `parents`. If the challenge asks for `crossover`,
 * the GPU draws a second one from this same list (see mutateWGSL in codegen.js).
 */
export function nextParents(ranking, { elite, parents }, random) {
  const n = ranking.length;
  const nElite = Math.max(1, Math.round(n * elite));
  const nParents = Math.max(1, Math.round(n * parents));
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++)
    out[i] = i < nElite ? (ranking[i] | ELITE) >>> 0 : ranking[Math.floor(random() * nParents)];
  return out;
}
