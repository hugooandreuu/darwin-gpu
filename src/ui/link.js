// A drone challenge occupies one URL fragment, with no server-side state.
import { shapeFor } from '../engine/codegen.js';
import { FORMAT, LARGEST, toJSON, weightCount } from '../engine/net.js';
import drone from '../envs/drone.js';

const KIND = 'dg';
/** Hidden neurons that a link or a brain file may bring. A link has seven bits for them. */
export const MAX_HIDDEN = 64;
// Version 1 assigns bits by identifier and fixes each sensor's width.
// Keep these assignments even if the challenge adds or rearranges controls.
const SENSORS = [['ring', 3], ['after', 3], ['velocity', 3], ['level', 3], ['spin', 3]];
const ACTIONS = [['thrust'], ['pitch'], ['yaw'], ['roll']];
const HEADER_BYTES = 9;
const CRC_BYTES = 4;
export const MAX_NAME_BYTES = 768; // Bounds combining sequences while leaving room for 24 multi-code-point emoji.
const MAX_NAME_LENGTH = 24;
const MAX_WEIGHTS = weightCount({ inputs: SENSORS.reduce((sum, [, size]) => sum + size, 0), hidden: MAX_HIDDEN, outputs: ACTIONS.length });
const MAX_BYTES = HEADER_BYTES + MAX_NAME_BYTES + MAX_WEIGHTS * 4 + CRC_BYTES;
const EXACT = 0x80;
const BITS = 22;
const SCALE = 2 ** 17;
const SIGN = 1 << (BITS - 1);
const MASK = (SIGN << 1) - 1;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Its message is a code that never changes, for the caller to translate. */
export class LinkError extends Error {}

function cleanName(name) {
  const clean = name.replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, '').trim();
  if ([...graphemes.segment(clean)].length > MAX_NAME_LENGTH) throw new LinkError('damaged');
  return /[^\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/u.test(clean) ? clean : ''; // a name that nobody can see is no name
}

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}

const encode = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** The bytes of a name that is fit to travel. */
export function nameBytes(name) {
  const bytes = encoder.encode(cleanName(name));
  if (bytes.length > MAX_NAME_BYTES) throw new LinkError('damaged');
  return bytes;
}

export function readName(bytes) {
  if (bytes.length > MAX_NAME_BYTES) throw new LinkError('damaged');
  try {
    return cleanName(decoder.decode(bytes));
  } catch {
    throw new LinkError('damaged');
  }
}

/** Seals a record whose last four bytes are free, and writes it as text: the kind, its version and unpadded base64url. */
export function sealLink(kind, bytes) {
  const end = bytes.length - CRC_BYTES;
  new DataView(bytes.buffer).setUint32(end, crc32(bytes.subarray(0, end)), true);
  return `${kind}1.${encode(bytes)}`;
}

/** The record inside a link, or a LinkError. It ends at `end`, where the checksum begins. */
export function openLink(text, kind, maxBytes) {
  if (!text.startsWith(kind)) throw new LinkError('notChallenge');
  const [head, payload] = [text.slice(0, kind.length + 2), text.slice(kind.length + 2)];
  if (payload.length > Math.ceil((maxBytes * 4) / 3)) throw new LinkError('damaged');
  if (head !== `${kind}1.`) throw new LinkError(/^\d+\./.test(text.slice(kind.length)) ? 'unknownVersion' : 'notChallenge');
  if (/[^\w-]/.test(payload) || payload.length % 4 === 1) throw new LinkError('damaged');
  const bytes = Uint8Array.from(atob(payload.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
  const end = bytes.length - CRC_BYTES;
  if (end < 0 || encode(bytes) !== payload) throw new LinkError('damaged');
  const view = new DataView(bytes.buffer);
  if (view.getUint32(end, true) !== crc32(bytes.subarray(0, end))) throw new LinkError('damaged');
  return { bytes, view, end };
}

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
export function writeLink(brain, { seed, name = '' }) {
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
  const title = nameBytes(name);
  const start = HEADER_BYTES + title.length;
  const end = start + weightBytes(weights.length, exact);
  const bytes = new Uint8Array(end + CRC_BYTES);
  const view = new DataView(bytes.buffer);
  bytes.set([shape.hidden | (exact ? EXACT : 0), sensorMask, actionMask]);
  view.setUint16(3, title.length, true);
  view.setUint32(5, seed, true);
  bytes.set(title, HEADER_BYTES);
  if (exact) {
    weights.forEach((value, i) => view.setFloat32(start + 4 * i, value, true));
  } else {
    packWeights(bytes.subarray(start, end), weights);
  }
  return sealLink(KIND, bytes);
}

/** Reads a fragment without its leading #, or throws LinkError. */
export function readLink(text) {
  const { bytes, view, end } = openLink(text, KIND, MAX_BYTES);
  if (end < HEADER_BYTES) throw new LinkError('damaged');
  const [flags, sensorMask, actionMask] = bytes;
  const exact = Boolean(flags & EXACT);
  const hidden = flags & ~EXACT;
  const sensors = idsFor(sensorMask, SENSORS, drone.sensors);
  const actions = idsFor(actionMask, ACTIONS, drone.actions);
  const shape = challengeShape(sensors, actions, hidden);
  const count = weightCount(shape);
  const start = HEADER_BYTES + view.getUint16(3, true);
  if (end !== start + weightBytes(count, exact)) throw new LinkError('damaged');
  const name = readName(bytes.subarray(HEADER_BYTES, start));
  const weights = exact ? Array.from({ length: count }, (_, i) => view.getFloat32(start + 4 * i, true))
    : unpackWeights(bytes.subarray(start, end), count);
  if (!weights.every((weight) => Math.abs(weight) <= LARGEST)) throw new LinkError('damaged');
  const brain = toJSON({ env: drone.id, shape, sensors, actions, weights });
  return { brain, seed: view.getUint32(5, true), name };
}
