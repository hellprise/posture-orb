// Copies MediaPipe WASM files and downloads the face landmarker model into public/mediapipe/.
// Idempotent: valid files already present are skipped. Writes are atomic (tmp file + rename)
// so an interrupted run never leaves a corrupt file behind.
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const outDir = join(root, 'public/mediapipe');
const wasmDest = join(outDir, 'wasm');
const modelDest = join(outDir, 'face_landmarker.task');
const MODEL_URL = process.env.POSTUREORB_MODEL_URL ??
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const TIMEOUT_MS = 60_000;

function fail(msg) {
  console.error(`fetch-assets: ${msg}`);
  process.exit(1);
}

const sizeOf = (p) => (existsSync(p) ? statSync(p).size : -1);

mkdirSync(wasmDest, { recursive: true });
for (const name of readdirSync(wasmSrc)) {
  const src = join(wasmSrc, name);
  const dest = join(wasmDest, name);
  const expected = statSync(src).size;
  if (expected > 0 && sizeOf(dest) === expected) continue;
  const tmp = `${dest}.tmp`;
  try {
    cpSync(src, tmp);
    if (sizeOf(tmp) !== expected) throw new Error('size mismatch after copy');
    renameSync(tmp, dest);
    console.log(`copied ${name}`);
  } catch (err) {
    rmSync(tmp, { force: true });
    fail(`could not copy ${name}: ${err.message}`);
  }
}

if (sizeOf(modelDest) <= 0) {
  console.log('downloading face_landmarker.task ...');
  const tmp = `${modelDest}.tmp`;
  try {
    const res = await fetch(MODEL_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const declared = Number(res.headers.get('content-length'));
    if (buf.length === 0) throw new Error('empty response body');
    if (declared > 0 && buf.length !== declared) {
      throw new Error(`truncated download (${buf.length} of ${declared} bytes)`);
    }
    writeFileSync(tmp, buf);
    renameSync(tmp, modelDest);
    console.log('downloaded face_landmarker.task');
  } catch (err) {
    rmSync(tmp, { force: true });
    const cause = err.cause?.code ? ` (${err.cause.code})` : '';
    fail(
      `could not download the face landmarker model from ${MODEL_URL}: ${err.message}${cause}.\n` +
        `Check your network connection and re-run "pnpm assets". Once public/mediapipe/face_landmarker.task exists, dev/build work offline.`,
    );
  }
}
