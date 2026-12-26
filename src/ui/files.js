// Saving brains, and reading files that may contain anything.
import { fromJSON } from '../engine/net.js';
import { shapeFor } from '../engine/codegen.js';
import { environments } from '../envs/index.js';
import { MAX_HIDDEN } from './link.js';

export function download(data, name, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  Object.assign(a, { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** An error whose message is a key of the dictionary. */
export class FileError extends Error {
  constructor(key, env) {
    super(key);
    this.env = env;
  }
}

/** Turns the text of a file into {env, options, weights}, or throws a FileError. */
export function readBrain(text) {
  let brain;
  try {
    brain = fromJSON(JSON.parse(text));
  } catch {
    throw new FileError('fileBroken');
  }
  const env = environments.find((e) => e.id === brain.env);
  if (!env) throw new FileError('fileOther');

  // Same ids and same order as the environment: the order decides what each weight means.
  const { sensors, actions, shape } = brain;
  const fits = (ids, all) => {
    const known = all.map((x) => x.id).filter((id) => ids.includes(id));
    return ids.length > 0 && ids.length === known.length && known.every((id, i) => id === ids[i]);
  };
  const options = { sensors, actions, hidden: shape.hidden };
  if (!fits(sensors, env.sensors) || !fits(actions, env.actions) || shape.hidden > MAX_HIDDEN) throw new FileError('fileMismatch', env);
  const expected = shapeFor(env, options);
  if (expected.inputs !== shape.inputs || expected.outputs !== shape.outputs) throw new FileError('fileMismatch', env);

  const rewards = {};
  for (const { id, min, max } of env.rewards) {
    const weight = brain.meta?.rewards?.[id];
    if (Number.isFinite(weight)) rewards[id] = Math.min(max, Math.max(min, weight));
  }
  return { env, options: { ...options, rewards }, weights: brain.weights };
}
