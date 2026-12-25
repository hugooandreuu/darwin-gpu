// Optional check, needs Python with onnxruntime: node test/onnx.mjs
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { forward, toJSON, weightCount } from '../src/engine/net.js';
import { toONNX } from '../src/engine/onnx.js';
import { rng } from '../src/engine/rng.js';

const { gauss } = rng(3);
const shape = { inputs: 9, hidden: 12, outputs: 2 };
const weights = Float32Array.from({ length: weightCount(shape) }, gauss);
const x = Array.from({ length: 50 }, () => Array.from({ length: shape.inputs }, gauss));
const dir = mkdtempSync(path.join(tmpdir(), 'darwin-onnx-'));
const [json, onnx] = [path.join(dir, 'case.json'), path.join(dir, 'brain.onnx')];
writeFileSync(json, JSON.stringify({ x, y: x.map((v) => [...forward(shape, weights, v).output]) }));
writeFileSync(onnx, toONNX(toJSON({ env: 'test', shape, sensors: ['a'], actions: ['b'], weights })));
const r = spawnSync('python', [fileURLToPath(new URL('onnx.py', import.meta.url)), json, onnx], { stdio: 'inherit' });
rmSync(dir, { recursive: true, force: true });
if (r.error) console.error(r.error.message);
process.exit(r.status ?? 1);
