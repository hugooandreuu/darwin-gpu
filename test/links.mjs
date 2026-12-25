// What the tests of both kinds of link share. The checksum is worked out apart from the code that they test.
import assert from 'node:assert/strict';
import { LinkError } from '../src/ui/link.js';

export const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
/** One character that takes 769 bytes: only the limit in bytes stops it. */
export const LONG_NAME = 'a' + '\u0301'.repeat(384);

export const fails = (fn, code) => assert.throws(fn, (err) => err instanceof LinkError && err.message === code);

export const decode = (link) => Buffer.from(link.slice(link.indexOf('.') + 1), 'base64url');

/** A record with its checksum put right, as a link. */
export function sign(prefix, bytes) {
  const end = bytes.length - 4;
  let crc = 0xffffffff;
  for (const byte of bytes.subarray(0, end)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  bytes.writeUInt32LE(~crc >>> 0, end);
  return prefix + bytes.toString('base64url');
}

export function changesOfOneCharacter(link) {
  return Array.from(link, (char, i) => link.slice(0, i) + (char === 'A' ? 'B' : 'A') + link.slice(i + 1));
}
