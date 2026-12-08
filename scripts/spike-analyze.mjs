#!/usr/bin/env node
// Analyzes spike.log: per tick kind, checks the sampling cadence held while the window was hidden.
// Log line: "<unix_ms> <kind> key=value key=value ..."
import { readFileSync } from "node:fs";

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

/** @param {{ t: number, fields: Record<string, string> }[]} ticks */
export function analyze(ticks) {
  const times = ticks.map((e) => e.t).sort((a, b) => a - b);
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  const faces = ticks.filter((e) => e.fields.face === "1").length;
  const maxGap = gaps.length ? Math.max(...gaps) : 0;
  const meanJitter = gaps.length ? gaps.reduce((s, g) => s + Math.abs(g - EXPECTED_MS), 0) / gaps.length : 0;
  const bigGaps = gaps.filter((g) => g > MAX_GAP_MS);
  const faceRate = ticks.length ? faces / ticks.length : 0;
  const pass = ticks.length > 1 && bigGaps.length === 0 && meanJitter < MAX_MEAN_JITTER_MS && faceRate > 0;
  return { count: ticks.length, maxGap, meanJitter, bigGaps, faceRate, pass };
}

function main() {
  const file = process.argv[2];
  if (!file) {
    console.error("usage: node scripts/spike-analyze.mjs <spike.log>");
    process.exit(2);
  }
  const events = parseLog(readFileSync(file, "utf8"));
  for (const e of events.filter((e) => e.kind === "start")) {
    console.log(`start ${new Date(e.t).toISOString()} delegate=${e.fields.delegate} audio=${e.fields.audio} lock=${e.fields.lock}`);
  }
  for (const e of events.filter((e) => e.kind === "chime")) console.log(`chime audio=${e.fields.audio}`);

  let allPass = true;
  for (const kind of KINDS) {
    const ticks = events.filter((e) => e.kind === kind);
    const hidden = ticks.filter((e) => e.fields.vis === "hidden").length;
    const r = analyze(ticks);
    allPass &&= r.pass;
    console.log(`\n${kind}: count=${r.count} (hidden=${hidden})`);
    console.log(`  max gap: ${r.maxGap} ms`);
    console.log(`  mean |gap - ${EXPECTED_MS}|: ${r.meanJitter.toFixed(1)} ms`);
    console.log(`  gaps > ${MAX_GAP_MS} ms: ${r.bigGaps.length}${r.bigGaps.length ? ` (${r.bigGaps.join(", ")})` : ""}`);
    console.log(`  face rate: ${r.faceRate.toFixed(2)}`);
    console.log(`  ${r.pass ? "PASS" : "FAIL"}`);
  }
  process.exit(allPass ? 0 : 1);
}

import { pathToFileURL } from "node:url";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
