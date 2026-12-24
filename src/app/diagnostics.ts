// PURE: no Tauri, React or DOM imports.
import { slouchScore } from '../engine/core/classifier';
import type { Mode } from '../engine/core/types';
import type { AuthorityState, TickInput } from '../state/reducer';

const round = (v: number): number => Math.round(v * 1000) / 1000;

/** With its sign; what rounds to zero is "+0". */
function signed(v: number, digits: number): string {
  const text = v.toFixed(digits);
  if (Number(text) === 0) return `+${(0).toFixed(digits)}`;
  return v > 0 ? `+${text}` : text;
}

/** One line for the metrics log and one for the popover. The angles and offsets read out are against the baseline. */
export function describeTick(t: TickInput, s: AuthorityState, mode: Mode): { json: string; readout: string } {
  const m = t.metrics;
  const b = s.baseline;
  const score = m && b ? slouchScore(m, b, s.settings.sensitivity) : null;
  const value = (v: number | undefined) => (v === undefined ? null : round(v));

  const json = JSON.stringify({
    t: t.now,
    mode,
    fresh: t.fresh,
    level: s.tracker.level,
    score: score === null ? null : round(score),
    pitch: value(m?.pitchDeg),
    yaw: value(m?.yawDeg),
    roll: value(m?.rollDeg),
    noseY: value(m?.noseY),
    ipd: value(m?.ipd),
    dPitch: m && b ? round(m.pitchDeg - b.pitchDeg) : null,
  });

  if (!t.fresh) return { json, readout: 'no picture' };
  if (!m) return { json, readout: 'no face' };
  const angles = [`pitch ${signed(m.pitchDeg - (b?.pitchDeg ?? 0), 1)}°`, `roll ${signed(m.rollDeg - (b?.rollDeg ?? 0), 1)}°`];
  const offsets =
    b && score !== null
      ? [`sink ${signed(m.noseY - b.noseY, 3)}`, `lean ${signed((m.ipd / b.ipd - 1) * 100, 0)}%`, `score ${score.toFixed(2)}`]
      : [];
  return { json, readout: [...angles, ...offsets].join(' · ') };
}
