// Writes a trained brain as an ONNX file: Gemm → Tanh → Gemm → Tanh.
// ONNX is protobuf; a model this small needs only a handful of fields, so there is
// no library here. Field numbers come from onnx.proto3.
import { offsets } from './net.js';

/** A whole number in seven bits per byte, the lowest first. */
export const varint = (n) => {
  const out = [];
  do {
    out.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0));
    n = Math.floor(n / 128);
  } while (n > 0);
  return out;
};
const int = (field, n) => Uint8Array.from([...varint(field * 8), ...varint(n)]);
const join = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const bytes = (field, data) => join([Uint8Array.from([...varint(field * 8 + 2), ...varint(data.length)]), data]);
const text = (field, s) => bytes(field, new TextEncoder().encode(s));
const message = (field, ...parts) => bytes(field, join(parts));

const FLOAT = 1;

const tensor = (name, dims, values) => {
  const raw = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((v, i) => raw.setFloat32(i * 4, v, true));
  // GraphProto.initializer { dims, data_type, name, raw_data }
  return message(5, ...dims.map((d) => int(1, d)), int(2, FLOAT), text(8, name), bytes(9, new Uint8Array(raw.buffer)));
};

// NodeProto { input, output, name, op_type, attribute }
const node = (op, inputs, output, ...attributes) =>
  message(1, ...inputs.map((i) => text(1, i)), text(2, output), text(3, output), text(4, op), ...attributes);

// ValueInfoProto { name, type { tensor_type { elem_type, shape { "batch", size } } } }
const value = (field, name, size) =>
  message(field, text(1, name), message(2, message(1, int(1, FLOAT), message(2, message(1, text(2, 'batch')), message(1, int(1, size))))));

/**
 * @param brain what toJSON/fromJSON return
 * @returns {Uint8Array} input `observation` [batch, inputs], output `action` [batch, outputs] in -1..1
 */
export function toONNX(brain) {
  const { inputs, hidden, outputs } = brain.shape;
  const w = Float32Array.from(brain.weights);
  const o = offsets(brain.shape);
  const transB = message(5, text(1, 'transB'), int(3, 1), int(20, 2)); // AttributeProto { name, i, type: INT }
  const graph = [
    node('Gemm', ['observation', 'w1', 'b1'], 'h', transB),
    node('Tanh', ['h'], 'hidden'),
    node('Gemm', ['hidden', 'w2', 'b2'], 'a', transB),
    node('Tanh', ['a'], 'action'),
    text(2, `darwin-gpu ${brain.env}`),
    tensor('w1', [hidden, inputs], w.subarray(0, o.hiddenBias)),
    tensor('b1', [hidden], w.subarray(o.hiddenBias, o.out)),
    tensor('w2', [outputs, hidden], w.subarray(o.out, o.outBias)),
    tensor('b2', [outputs], w.subarray(o.outBias)),
    value(11, 'observation', inputs),
    value(12, 'action', outputs),
  ];
  const note = (key, v) => message(14, text(1, key), text(2, JSON.stringify(v)));
  // ModelProto { ir_version, producer_name, graph, opset_import, metadata_props }
  return join([int(1, 8), text(2, 'darwin-gpu'), message(7, ...graph), message(8, int(2, 13)), note('sensors', brain.sensors), note('actions', brain.actions)]);
}
