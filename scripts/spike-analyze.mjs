#!/usr/bin/env node
// Analyzes spike.log. The log is append-only, so it is split into runs at each `proc-start` line (or `start` in older logs).
// Log line: "<unix_ms> <kind> key=value key=value ..."
// Kinds: proc-start (Rust, run boundary), start, js-tick, rust-tick, rust-emit (Rust thread, ground truth), quit, pose, chime.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const EXPECTED_MS = 1500;
const MAX_GAP_MS = 5000;
const MAX_MEAN_JITTER_MS = 500;
const KINDS = ["js-tick", "rust-tick"];

/** @param {string} text */
export function parseLog(text) {
  const events = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const [ts, kind, ...rest] = line.split(/\s+/);
    const t = Number(ts);
    if (!Number.isFinite(t) || !kind) continue;
    const fields = {};
    for (const part of rest) {
      const i = part.indexOf("=");
      if (i > 0) fields[part.slice(0, i)] = part.slice(i + 1);
    }
    events.push({ t, kind, fields });
  }
  return events;
}

/**
 * Splits events into runs. A run begins at `proc-start` (written by Rust at process launch, before any
 * rust-emit); logs without it fall back to splitting at the JS `start` line. Earlier events are dropped.
 */
export function splitRuns(events) {
  const marker = events.some((e) => e.kind === "proc-start") ? "proc-start" : "start";
  const runs = [];
  for (const e of events) {
    if (e.kind === marker) runs.push([e]);
    else if (runs.length) runs[runs.length - 1].push(e);
  }
  return runs;
}

/** Ground-truth end of a run: the first `quit`, else the last line. */
export function runEndOf(run) {
  return (run.find((e) => e.kind === "quit") ?? run.at(-1)).t;
}

/** A hidden tick is stale when the camera frame did not advance or the track is not live. */
function staleTicks(ticks) {
  const stale = [];
  let prevVt = null;
  for (const e of ticks) {
    const vt = e.fields.vt === undefined ? null : Number(e.fields.vt);
    if (e.fields.vis === "hidden") {
      const frozen = vt !== null && prevVt !== null && !(vt > prevVt);
      const dead = (e.fields.tm !== undefined && e.fields.tm !== "live") || e.fields.mu === "1";
      if (frozen || dead) stale.push(e);
    }
    if (vt !== null) prevVt = vt;
  }
  return stale;
}

/**
 * @param {{ t: number, fields: Record<string, string> }[]} ticks ticks of one kind in one run
 * @param {number} runEnd time of the last event of the run (any kind): the ground-truth end
 */
export function analyze(ticks, runEnd = ticks.at(-1)?.t ?? 0) {
  const times = ticks.map((e) => e.t).sort((a, b) => a - b);
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  if (times.length) gaps.push(Math.max(0, runEnd - times.at(-1))); // trailing gap: ticks stopped before the run ended
  const interior = gaps.slice(0, times.length ? -1 : 0);
  const hidden = ticks.filter((e) => e.fields.vis === "hidden");
  const hiddenFaces = hidden.filter((e) => e.fields.face === "1").length;
  const errors = ticks.filter((e) => e.fields.face === "err").length;
  const faces = ticks.filter((e) => e.fields.face === "1").length;
  const maxGap = gaps.length ? Math.max(...gaps) : 0;
  const meanJitter = interior.length
    ? interior.reduce((s, g) => s + Math.abs(g - EXPECTED_MS), 0) / interior.length
    : 0;
  const bigGaps = gaps.filter((g) => g > MAX_GAP_MS);
  const faceRate = ticks.length ? faces / ticks.length : 0;
  const hiddenFaceRate = hidden.length ? hiddenFaces / hidden.length : 0;
  const stale = staleTicks(ticks).length;
  const pass =
    ticks.length > 1 &&
    bigGaps.length === 0 &&
    meanJitter < MAX_MEAN_JITTER_MS &&
    hidden.length >= 1 &&
    hiddenFaceRate > 0 &&
    stale === 0;
  return {
    count: ticks.length, hidden: hidden.length, maxGap, meanJitter, bigGaps,
    faceRate, hiddenFaceRate, errors, stale, pass,
  };
}

function main() {
  const file = process.argv[2];
  if (!file) {
    console.error("usage: node scripts/spike-analyze.mjs <spike.log>");
    process.exit(2);
  }
  const runs = splitRuns(parseLog(readFileSync(file, "utf8")));
  if (!runs.length) {
    console.log("no runs (no `start` line) found");
    process.exit(1);
  }
  let allPass = true;
  runs.forEach((run, i) => {
    const s = run.find((e) => e.kind === "start") ?? run[0];
    const runEnd = runEndOf(run);
    console.log(
      `\n=== run ${i + 1}: ${new Date(s.t).toISOString()} delegate=${s.fields.delegate} audio=${s.fields.audio} lock=${s.fields.lock} duration=${((runEnd - s.t) / 1000).toFixed(0)}s quit=${run.some((e) => e.kind === "quit")}`,
    );
    for (const e of run.filter((e) => e.kind === "chime")) console.log(`chime audio=${e.fields.audio}`);
    for (const kind of KINDS) {
      const r = analyze(run.filter((e) => e.kind === kind), runEnd);
      allPass &&= r.pass;
      console.log(`${kind}: count=${r.count} hidden=${r.hidden} errors=${r.errors} stale-hidden=${r.stale}`);
      console.log(`  max gap (incl. trailing to run end): ${r.maxGap} ms`);
      console.log(`  mean |gap - ${EXPECTED_MS}|: ${r.meanJitter.toFixed(1)} ms`);
      console.log(`  gaps > ${MAX_GAP_MS} ms: ${r.bigGaps.length}${r.bigGaps.length ? ` (${r.bigGaps.join(", ")})` : ""}`);
      console.log(`  face rate: ${r.faceRate.toFixed(2)} (hidden: ${r.hiddenFaceRate.toFixed(2)})`);
      console.log(`  ${r.pass ? "PASS" : "FAIL"}`);
    }
  });
  process.exit(allPass ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
