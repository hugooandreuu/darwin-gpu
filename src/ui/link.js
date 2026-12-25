// A drone challenge occupies one URL fragment, with no server-side state.
import { shapeFor } from '../engine/codegen.js';
import { LARGEST, weightCount } from '../engine/net.js';
import drone from '../envs/drone.js';

const PREFIX = 'dg1.';
const FORMAT = 'darwin-gpu/net@1';
const MAX_HIDDEN = 64; // Same limit as the brain file importer.
// Version 1 assigns bits by identifier and fixes each sensor's width.
// Keep these assignments even if the challenge adds or rearranges controls.
const SENSORS = [['ring', 3], ['after', 3], ['velocity', 3], ['level', 3], ['spin', 3]];
const ACTIONS = [['thrust'], ['pitch'], ['yaw'], ['roll']];
const HEADER_BYTES = 9;
export const CRC_BYTES = 4;
export const MAX_NAME_BYTES = 768; // Bounds combining sequences while leaving room for 24 multi-code-point emoji.
const MAX_NAME_LENGTH = 24;
const MAX_WEIGHTS = weightCount({ inputs: SENSORS.reduce((sum, [, size]) => sum + size, 0), hidden: MAX_HIDDEN, outputs: ACTIONS.length });
const MAX_TEXT = PREFIX.length + Math.ceil((HEADER_BYTES + CRC_BYTES + MAX_NAME_BYTES + MAX_WEIGHTS * 4) * 4 / 3);
const EXACT = 0x80;
const BITS = 22;
const SCALE = 2 ** 17;
const SIGN = 1 << (BITS - 1);
const MASK = (SIGN << 1) - 1;
export const encoder = new TextEncoder();
export const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The code is stable so the caller can translate each reason. */
export class LinkError extends Error {
  constructor(code) {
    super(code);
    this.name = 'LinkError';
    this.code = code;
  }
}

export function cleanName(name) {
  if (typeof name !== 'string' || name.length > MAX_NAME_BYTES) throw new LinkError('damaged');
  const clean = name.replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, '');
  if ([...graphemes.segment(clean)].length > MAX_NAME_LENGTH) throw new LinkError('damaged');
  return clean;
}

export function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}

export const encode = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function maskFor(ids, table) {
  if (!Array.isArray(ids) || !ids.length || ids.length > table.length) throw new LinkError('mismatch');
  let mask = 0;
  for (const id of ids) {
    const bit = table.findIndex(([known]) => known === id);
    if (bit < 0 || (mask & (1 << bit))) throw new LinkError('mismatch');
    mask |= 1 << bit;
  }
  return mask;
}

function idsFor(mask, table, controls) {
  if (!mask || mask >= 1 << table.length) throw new LinkError('mismatch');
  const ids = table.filter((_, bit) => mask & (1 << bit));
  const active = controls.filter(({ id }) => ids.some(([known]) => known === id));
  if (active.length !== ids.length || !ids.every(([id, size], i) =>
    id === active[i].id && (size === undefined || size === active[i].size))) throw new LinkError('mismatch');
  return ids.map(([id]) => id);
}

function challengeShape(sensors, actions, hidden) {
  if (!Number.isInteger(hidden) || hidden < 1 || hidden > MAX_HIDDEN) throw new LinkError('mismatch');
  return shapeFor(drone, { sensors, actions, hidden });
}

function weightBytes(count, exact) {
  return exact ? count * 4 : Math.ceil(count * BITS / 8);
}

function packWeights(bytes, weights) {
  let bits = 0;
  let pending = 0;
  let at = 0;
  for (const weight of weights) {
    pending |= (Math.round(weight * SCALE) & MASK) << bits;
    bits += BITS;
    while (bits >= 8) {
      bytes[at++] = pending & 0xff;
      pending >>>= 8;
      bits -= 8;
    }
  }
  if (bits) bytes[at] = pending;
}

function unpackWeights(bytes, count) {
  const weights = [];
  let bits = 0;
  let pending = 0;
  let at = 0;
  for (let i = 0; i < count; i++) {
    while (bits < BITS) {
      pending |= bytes[at++] << bits;
      bits += 8;
    }
    const value = pending & MASK;
    weights.push(((value ^ SIGN) - SIGN) / SCALE);
    pending >>>= BITS;
    bits -= BITS;
  }
  if (pending) throw new LinkError('damaged');
  return weights;
}

/**
 * Writes a v1 fragment without the leading #. After dg1. comes unpadded base64url.
 * The binary record is [hidden + exact flag, sensor mask, action mask, uint16 UTF-8 name length,
 * uint32 seed, name, weights, CRC-32 of preceding bytes]. Integers and floats are little-endian.
 * Training metadata is omitted. Wide weights use Float32 to preserve sensitive cancellations.
 */
export function writeLink(brain, { seed, name = '' } = {}) {
  if (brain?.format !== FORMAT) throw new LinkError('damaged');
  if (brain.env !== drone.id) throw new LinkError('mismatch');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new LinkError('damaged');
  const { sensors, actions, shape, weights } = brain;
  const sensorMask = maskFor(sensors, SENSORS);
  const actionMask = maskFor(actions, ACTIONS);
  const orderedSensors = idsFor(sensorMask, SENSORS, drone.sensors);
  const orderedActions = idsFor(actionMask, ACTIONS, drone.actions);
  const expected = challengeShape(orderedSensors, orderedActions, shape?.hidden);
  if (shape.inputs !== expected.inputs || shape.outputs !== expected.outputs ||
      !orderedSensors.every((id, i) => id === sensors[i]) || !orderedActions.every((id, i) => id === actions[i]))
    throw new LinkError('mismatch');
  if (!Array.isArray(weights) || weights.length !== weightCount(expected)) throw new LinkError('damaged');

  let exact = false;
  for (const weight of weights) {
    if (!Number.isFinite(weight) || Math.abs(weight) > LARGEST) throw new LinkError('damaged');
    const value = Math.round(weight * SCALE);
    if (value < -SIGN || value >= SIGN) exact = true;
  }
  const nameBytes = encoder.encode(cleanName(name));
  if (nameBytes.length > MAX_NAME_BYTES) throw new LinkError('damaged');
  const start = HEADER_BYTES + nameBytes.length;
  const end = start + weightBytes(weights.length, exact);
  const bytes = new Uint8Array(end + CRC_BYTES);
  const view = new DataView(bytes.buffer);
  bytes.set([shape.hidden | (exact ? EXACT : 0), sensorMask, actionMask]);
  view.setUint16(3, nameBytes.length, true);
  view.setUint32(5, seed, true);
  bytes.set(nameBytes, HEADER_BYTES);
  if (exact) {
    weights.forEach((value, i) => view.setFloat32(start + 4 * i, value, true));
  } else {
    packWeights(bytes.subarray(start, end), weights);
  }
  view.setUint32(end, crc32(bytes.subarray(0, end)), true);
  return PREFIX + encode(bytes);
}

/** Reads a fragment with or without the leading #, or throws LinkError. */
export function readLink(text) {
  if (typeof text !== 'string') throw new LinkError('notChallenge');
  const hash = text.startsWith('#') ? 1 : 0;
  if (!text.startsWith('dg', hash)) throw new LinkError('notChallenge');
  if (text.length > MAX_TEXT + hash) throw new LinkError('damaged');
  const fragment = text.slice(hash);
  if (!fragment.startsWith(PREFIX)) throw new LinkError(/^dg\d+\./.test(fragment) ? 'unknownVersion' : 'notChallenge');
  const payload = fragment.slice(PREFIX.length);
  if (!payload || /[^\w-]/.test(payload) || payload.length % 4 === 1) throw new LinkError('damaged');
  const binary = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (bytes.length < HEADER_BYTES + CRC_BYTES || encode(bytes) !== payload) throw new LinkError('damaged');
  const view = new DataView(bytes.buffer);
  const end = bytes.length - CRC_BYTES;
  if (view.getUint32(end, true) !== crc32(bytes.subarray(0, end))) throw new LinkError('damaged');

  const [flags, sensorMask, actionMask] = bytes;
  const exact = Boolean(flags & EXACT);
  const hidden = flags & ~EXACT;
  const sensors = idsFor(sensorMask, SENSORS, drone.sensors);
  const actions = idsFor(actionMask, ACTIONS, drone.actions);
  const shape = challengeShape(sensors, actions, hidden);
  const count = weightCount(shape);
  const nameLength = view.getUint16(3, true);
  if (nameLength > MAX_NAME_BYTES) throw new LinkError('damaged');
  const start = HEADER_BYTES + nameLength;
  if (end !== start + weightBytes(count, exact)) throw new LinkError('damaged');
  let rawName;
  try {
    rawName = decoder.decode(bytes.subarray(HEADER_BYTES, start));
  } catch {
    throw new LinkError('damaged');
  }
  const name = cleanName(rawName);
  const weights = exact ? Array.from({ length: count }, (_, i) => view.getFloat32(start + 4 * i, true))
    : unpackWeights(bytes.subarray(start, end), count);
  if (!weights.every((weight) => Number.isFinite(weight) && Math.abs(weight) <= LARGEST)) throw new LinkError('damaged');
  const brain = { format: FORMAT, env: drone.id, shape, sensors, actions, weights, meta: {} };
  return { brain, seed: view.getUint32(5, true), name };
}
