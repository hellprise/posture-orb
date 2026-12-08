#!/usr/bin/env node
// Analyzes spike.log. The log is append-only, so it is split into runs at each `proc-start` line (or `start` in older logs).
// Log line: "<unix_ms> <kind> key=value key=value ..."
// Kinds: mode=<visible|hidden-system|hidden-invisible> (bare key=value line), proc-start (Rust, run boundary), start, js-tick, rust-tick, rust-emit (Rust thread, ground truth), quit, pose, chime.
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

const SOURCES = ["vt", "hv", "hf", "hw"];
const FRESH_RATE = 0.9;
const HW_MAX_AGE_MS = 3000;

/**
 * Frame-freshness table. Segments are delimited by `mode=` lines (ticks before the first one are `visible`);
 * segments of the same mode are merged. Fresh = value differs from the previous tick of the same kind within
 * the same segment (a segment's first tick is not counted); for hw, hwAge > 3000 also counts as stale.
 * @returns {{ mode: string, kind: string, ticks: number, hiddenShare: number, cells: Record<string, string> }[]}
 */
export function freshnessTable(run) {
  const order = [];
  const acc = new Map();
  let mode = "visible";
  const prev = new Map(); // kind -> previous tick in the current segment
  const cell = (m, kind) => {
    const key = `${m}|${kind}`;
    if (!acc.has(key)) {
      order.push(key);
      const src = {};
      for (const name of SOURCES) src[name] = { fresh: 0, compared: 0, seen: false, vals: 0, errs: 0 };
      acc.set(key, { mode: m, kind, ticks: 0, hidden: 0, src });
    }
    return acc.get(key);
  };
  const have = (v) => v !== undefined && v !== "na";
  for (const e of run) {
    if (e.kind.startsWith("mode=")) {
      mode = e.kind.slice("mode=".length);
      prev.clear();
      cell(mode, "js-tick");
      cell(mode, "rust-tick");
      continue;
    }
    if (!KINDS.includes(e.kind)) continue;
    const c = cell(mode, e.kind);
    c.ticks++;
    if (e.fields.vis === "hidden") c.hidden++;
    const p = prev.get(e.kind);
    for (const name of SOURCES) {
      const v = e.fields[name];
      if (have(v)) {
        c.src[name].seen = true;
        c.src[name].vals++;
        if (v === "err") c.src[name].errs++;
      }
      if (!p || !have(v) || !have(p.fields[name])) continue;
      let fresh = v !== p.fields[name];
      if (name === "hw" && Number(e.fields.hwAge) > HW_MAX_AGE_MS) fresh = false;
      c.src[name].compared++;
      if (fresh) c.src[name].fresh++;
    }
    prev.set(e.kind, e);
  }
  return order.map((key) => {
    const c = acc.get(key);
    const cells = {};
    for (const name of SOURCES) {
      const s = c.src[name];
      cells[name] = !s.seen
        ? "n/a"
        : s.errs === s.vals
        ? "err"
        : s.compared === 0
        ? "-"
        : `${s.fresh / s.compared >= FRESH_RATE ? "FRESH" : "STALE"} (${(s.fresh / s.compared).toFixed(2)})`;
    }
    return { mode: c.mode, kind: c.kind, ticks: c.ticks, hiddenShare: c.ticks ? c.hidden / c.ticks : 0, cells };
  }).filter((r) => r.ticks > 0);
}

function printFreshness(run) {
  const rows = freshnessTable(run);
  if (!rows.length) return;
  console.log("\nframe freshness (per mode segment and tick kind):");
  const head = ["mode", "kind", "ticks", "hidden", ...SOURCES];
  const lines = [head, ...rows.map((r) => [r.mode, r.kind, String(r.ticks), r.hiddenShare.toFixed(2), ...SOURCES.map((n) => r.cells[n])])];
  const widths = head.map((_, i) => Math.max(...lines.map((l) => l[i].length)));
  for (const l of lines) console.log("  " + l.map((x, i) => x.padEnd(widths[i])).join("  "));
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
    printFreshness(run);
  });
  process.exit(allPass ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
