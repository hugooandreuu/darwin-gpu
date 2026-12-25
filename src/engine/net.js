// The brain: one hidden layer, tanh everywhere.
//
// Weight layout, shared by the shader, the CPU version and the exporters:
//   [hidden × inputs]  input → hidden, row per hidden unit
//   [hidden]           hidden biases
//   [outputs × hidden] hidden → output, row per output
//   [outputs]          output biases

export const weightCount = ({ inputs, hidden, outputs }) =>
  hidden * inputs + hidden + outputs * hidden + outputs;

export function offsets({ inputs, hidden, outputs }) {
  const hiddenBias = hidden * inputs;
  const out = hiddenBias + hidden;
  return { hiddenBias, out, outBias: out + outputs * hidden };
}

/** Runs the network on the CPU. Must match the shader (test/gpu checks it). */
export function forward(shape, weights, input) {
  const { inputs, hidden, outputs } = shape;
  const o = offsets(shape);
  const h = new Float32Array(hidden);
  for (let j = 0; j < hidden; j++) {
    let v = weights[o.hiddenBias + j];
    for (let k = 0; k < inputs; k++) v += weights[j * inputs + k] * input[k];
    h[j] = Math.tanh(v);
  }
  const out = new Float32Array(outputs);
  for (let j = 0; j < outputs; j++) {
    let v = weights[o.outBias + j];
    for (let k = 0; k < hidden; k++) v += weights[o.out + j * hidden + k] * h[k];
    out[j] = Math.tanh(v);
  }
  return { hidden: h, output: out };
}

export const FORMAT = 'darwin-gpu/net@1';
/** Mutations stop here and files with more are refused. Evolved weights stay around 10; huge ones overflow, and then every machine answers differently. */
export const LARGEST = 1000;

/** Plain JSON for a trained brain: enough to run it anywhere. */
export function toJSON({ env, shape, sensors, actions, weights, meta = {} }) {
  return { format: FORMAT, env, shape, sensors, actions, weights: Array.from(weights), meta };
}

/** Validates a brain file. Throws an Error with a readable reason. */
export function fromJSON(data) {
  if (!data || data.format !== FORMAT) throw new Error('Not a darwin-gpu brain file');
  const { env, shape, sensors, actions, weights } = data;
  const isSize = (n) => Number.isInteger(n) && n > 0 && n <= 256;
  if (typeof env !== 'string' || !shape || ![shape.inputs, shape.hidden, shape.outputs].every(isSize))
    throw new Error('Brain file has an invalid shape');
  if (![sensors, actions].every((l) => Array.isArray(l) && l.every((x) => typeof x === 'string')))
    throw new Error('Brain file is missing its sensors or actions');
  if (!Array.isArray(weights) || weights.length !== weightCount(shape)) throw new Error('Brain file has the wrong number of weights');
  if (!weights.every((w) => typeof w === 'number' && Math.abs(w) <= LARGEST)) throw new Error('Brain file has weights that are not numbers or are too large');
  return { ...data, weights: Float32Array.from(weights) };
}
