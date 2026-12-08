// Copies MediaPipe WASM files and downloads the face landmarker model into public/mediapipe/.
// Idempotent: anything already present is skipped.
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const outDir = join(root, 'public/mediapipe');
const wasmDest = join(outDir, 'wasm');
const modelDest = join(outDir, 'face_landmarker.task');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

mkdirSync(wasmDest, { recursive: true });
for (const name of readdirSync(wasmSrc)) {
  const dest = join(wasmDest, name);
  if (!existsSync(dest)) {
    cpSync(join(wasmSrc, name), dest);
    console.log(`copied ${name}`);
  }
}

if (!existsSync(modelDest)) {
  console.log('downloading face_landmarker.task ...');
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`model download failed: HTTP ${res.status}`);
  writeFileSync(modelDest, Buffer.from(await res.arrayBuffer()));
  console.log('downloaded face_landmarker.task');
}
