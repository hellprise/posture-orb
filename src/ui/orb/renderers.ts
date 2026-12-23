// The orb drawing of the design prototype (Desktop.dc.html), ported as it is. Canvas 2D only; no React.
import type { OrbLook } from '../../contracts';

export type OrbState = 'good' | 'mild' | 'severe' | 'paused';

type Rgb = [number, number, number];

interface Row {
  c: Rgb;
  m: Rgb;
  sp: number;
  amp: number;
  tl: number;
  vib: number;
  per: number;
  b: [number, number][];
}

const ORB: Record<OrbState, Row> = {
  good: { c: [16, 185, 129], m: [62, 170, 136], sp: 0.12, amp: 0.015, tl: 0.05, vib: 0, per: 1, b: [] },
  mild: { c: [245, 158, 11], m: [210, 152, 62], sp: 0.45, amp: 0.05, tl: 0.24, vib: 1, per: 2.6, b: [[0, 0.18]] },
  severe: { c: [239, 68, 68], m: [204, 92, 84], sp: 0.9, amp: 0.09, tl: 0.44, vib: 1.8, per: 1.4, b: [[0, 0.16], [0.26, 0.42]] },
  paused: { c: [107, 116, 130], m: [122, 130, 142], sp: 0.015, amp: 0, tl: 0, vib: 0, per: 1, b: [] },
};

/** Canvas size in CSS px. */
export const ORB_CANVAS = 200;

const PTS: Rgb[] = (() => {
  const N = 1300, a: Rgb[] = [], ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) { const y = 1 - 2 * (i + 0.5) / N, r = Math.sqrt(1 - y * y), th = i * ga; a.push([Math.cos(th) * r, y, Math.sin(th) * r]); }
  return a;
})();

export interface OrbParams {
  state: OrbState;
  look: OrbLook;
  glow: boolean;
  /** Micro-Vibration; pass false under reduced motion. */
  vib: boolean;
  dpr: number;
  scale?: number;
}

/** What one canvas remembers between frames. */
export interface OrbAnim {
  c: Rgb;
  sp: number;
  amp: number;
  tl: number;
  ph: number;
  wp: number;
  /** The look being drawn; it follows `params.look` through a crossfade. */
  kind: OrbLook;
  kv: number;
  gl: number;
}

const targetColour = (row: Row, look: OrbLook): Rgb => (look === 'quiet' ? row.m : row.c);

export function createOrbState({ state, look, glow }: OrbParams): OrbAnim {
  const tg = ORB[state];
  return {
    c: [...targetColour(tg, look)],
    sp: tg.sp,
    amp: tg.amp,
    tl: tg.tl,
    ph: Math.random() * 6,
    wp: Math.random() * 6,
    kind: look,
    kv: 1,
    gl: glow ? 1 : 0,
  };
}

/** Draws one frame on a canvas of 200×200 CSS px, resizing its bitmap to the pixel ratio. Advances `a` by `dt` seconds. */
export function drawOrb(ctx: CanvasRenderingContext2D, a: OrbAnim, params: OrbParams, dt: number, T: number): void {
  const tg = ORB[params.state], sc = params.scale ?? 1;
  const kind = params.look, tcol = targetColour(tg, kind);
  if (a.kind !== kind) { a.kv -= dt * 7; if (a.kv <= 0) { a.kv = 0; a.kind = kind; } } else if (a.kv < 1) a.kv = Math.min(1, a.kv + dt * 4.5);
  a.gl += ((params.glow ? 1 : 0) - a.gl) * Math.min(1, dt * 6);
  const dk = a.kind, ev = a.kv * a.kv * (3 - 2 * a.kv), zs = 0.8 + 0.2 * ev;
  const k = Math.min(1, dt * 3);
  for (let i = 0; i < 3; i++) a.c[i] += (tcol[i] - a.c[i]) * k;
  a.sp += (tg.sp - a.sp) * k; a.amp += (tg.amp - a.amp) * k; a.tl += (tg.tl - a.tl) * k;
  a.ph += a.sp * dt; a.wp += a.sp * dt * 1.7;
  const dpr = Math.min(2, params.dpr), W = ORB_CANVAS, H = ORB_CANVAS;
  const cv = ctx.canvas;
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = ctx;
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.clearRect(0, 0, W, H);
  g.setTransform(dpr * zs, 0, 0, dpr * zs, dpr * W / 2 * (1 - zs), dpr * H / 2 * (1 - zs));
  let env = 0; const tc = T % tg.per;
  if (params.vib) for (const b of tg.b) if (tc >= b[0] && tc <= b[1]) env = Math.sin(Math.PI * (tc - b[0]) / (b[1] - b[0]));
  const cx = W / 2 + Math.sin(T * 119) * tg.vib * env * sc, cy = H / 2 + Math.sin(T * 151 + 1.3) * tg.vib * 0.7 * env * sc, R = 36 * sc;
  const col = (a.c[0] | 0) + ',' + (a.c[1] | 0) + ',' + (a.c[2] | 0);
  if (dk !== 'blob') { g.fillStyle = 'rgba(9,11,15,.86)'; g.beginPath(); g.arc(cx, cy, R, 0, 6.2832); g.fill(); }
  g.globalCompositeOperation = 'lighter';
  if (a.gl > 0.01) {
    const hg = g.createRadialGradient(cx, cy, R * 0.7, cx, cy, R * 1.38);
    hg.addColorStop(0, 'rgba(' + col + ',0)'); hg.addColorStop(0.44, 'rgba(' + col + ',' + a.gl * (dk === 'quiet' ? 0.1 + a.amp * 0.5 : 0.2 + a.amp * 2.4) + ')'); hg.addColorStop(1, 'rgba(' + col + ',0)');
    g.fillStyle = hg; g.fillRect(0, 0, W, H);
  }
  const brc = Math.min(255, (a.c[0] | 0) + 80) + ',' + Math.min(255, (a.c[1] | 0) + 80) + ',' + Math.min(255, (a.c[2] | 0) + 80);
  RENDERERS[dk](g, a, cx, cy, R, sc, col, brc, T);
  if (dk === 'lines' || dk === 'liquid' || dk === 'wave') {
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = 1; g.strokeStyle = 'rgba(' + col + ',.55)'; g.lineWidth = 1;
    g.beginPath(); g.arc(cx, cy, R, 0, 6.2832); g.stroke();
  }
  if (ev < 0.999) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalCompositeOperation = 'destination-in'; g.globalAlpha = 1;
    g.fillStyle = 'rgba(0,0,0,' + ev + ')'; g.fillRect(0, 0, W, H);
  }
}

type Renderer = (
  g: CanvasRenderingContext2D,
  a: OrbAnim,
  cx: number,
  cy: number,
  R: number,
  sc: number,
  col: string,
  brc: string,
  T: number,
) => void;

const lines: Renderer = (g, a, cx, cy, R, sc, col) => {
  const ct = Math.cos(0.9), st = Math.sin(0.9), cp = Math.cos(a.ph), sp = Math.sin(a.ph), wob = 0.02 + a.amp * 2.2, N = 15, S = 56;
  const f = new Path2D(), b = new Path2D();
  for (let j = 1; j <= N; j++) {
    const lat0 = -1.45 + 2.9 * j / (N + 1); let px = 0, py = 0, pz = 0, cur: Path2D | null = null;
    for (let i = 0; i <= S; i++) {
      const th = i / S * 6.2832, lat = lat0 + wob * Math.sin(3 * th + a.wp * 1.6 + lat0 * 2.2), cl = Math.cos(lat);
      let x = cl * Math.cos(th), y = Math.sin(lat), z = cl * Math.sin(th);
      const y2 = y * ct - z * st; z = y * st + z * ct; y = y2;
      const x2 = x * cp + z * sp; z = -x * sp + z * cp; x = x2;
      const X = cx + x * R, Y = cy + y * R;
      if (i > 0) { const p: Path2D = z + pz > 0 ? f : b; if (p !== cur) { p.moveTo(px, py); cur = p; } p.lineTo(X, Y); }
      px = X; py = Y; pz = z;
    }
  }
  g.strokeStyle = 'rgb(' + col + ')'; g.lineWidth = sc < 1.5 ? 0.9 : 1.2; g.lineJoin = 'round';
  g.globalAlpha = 0.16; g.stroke(b); g.globalAlpha = 0.62; g.stroke(f);
};

const liquid: Renderer = (g, a, cx, cy, R, _sc, col, brc) => {
  g.save(); g.beginPath(); g.arc(cx, cy, R - 0.5, 0, 6.2832); g.clip();
  const B: [number, number, number, string, number][] = [[0.42, 1, 0, col, 0.5 + a.amp * 3], [0.5, 0.7, 2.1, col, 0.38 + a.amp * 3], [0.36, 1.3, 4.2, brc, 0.28 + a.amp * 2.5]];
  for (const q of B) {
    const bx = cx + Math.cos(a.wp * q[1] + q[2]) * R * q[0], by = cy + Math.sin(a.wp * q[1] * 0.8 + q[2] * 1.7) * R * q[0];
    const gr = g.createRadialGradient(bx, by, 0, bx, by, R * 0.85);
    gr.addColorStop(0, 'rgba(' + q[3] + ',' + Math.min(1, q[4]) + ')'); gr.addColorStop(1, 'rgba(' + q[3] + ',0)');
    g.fillStyle = gr; g.fillRect(cx - R, cy - R, 2 * R, 2 * R);
  }
  const hl = g.createRadialGradient(cx - R * 0.35, cy - R * 0.42, 0, cx - R * 0.35, cy - R * 0.42, R * 0.55);
  hl.addColorStop(0, 'rgba(255,255,255,.13)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = hl; g.fillRect(cx - R, cy - R, 2 * R, 2 * R);
  g.restore();
};

const quiet: Renderer = (g, a, cx, cy, R) => {
  const m = a.c.map((v) => v | 0).join(','), al = 0.46 + a.amp * 0.6, t = a.wp * 0.35;
  g.save(); g.beginPath(); g.arc(cx, cy, R - 0.5, 0, 6.2832); g.clip();
  g.fillStyle = 'rgba(' + m + ',.12)'; g.fillRect(cx - R, cy - R, 2 * R, 2 * R);
  for (const q of [[0.38, 1, 0], [0.46, 0.6, 2.4]]) {
    const bx = cx + Math.cos(t * q[1] + q[2]) * R * q[0], by = cy + Math.sin(t * q[1] * 0.8 + q[2] * 1.7) * R * q[0];
    const gr = g.createRadialGradient(bx, by, 0, bx, by, R);
    gr.addColorStop(0, 'rgba(' + m + ',' + al + ')'); gr.addColorStop(1, 'rgba(' + m + ',0)');
    g.fillStyle = gr; g.fillRect(cx - R, cy - R, 2 * R, 2 * R);
  }
  g.restore();
  g.globalAlpha = 1; g.strokeStyle = 'rgba(' + m + ',.5)'; g.lineWidth = 1;
  g.beginPath(); g.arc(cx, cy, R, 0, 6.2832); g.stroke();
};

const wave: Renderer = (g, a, cx, cy, R, sc, col, brc) => {
  g.save(); g.beginPath(); g.arc(cx, cy, R - 0.5, 0, 6.2832); g.clip();
  g.translate(cx, cy); g.rotate(a.tl);
  const A = R * (0.03 + a.amp * 3.2) * 0.7, S = 40;
  const L: [number, number, number, number, number][] = [[1, 1.5, 0, 0.9, 1.6], [1.4, -1.1, 1.9, 0.5, 1.2], [0.8, 2.2, 4, 0.3, 1]];
  const curve = (q: (typeof L)[number]) => {
    g.beginPath();
    for (let i = 0; i <= S; i++) {
      const u = i / S * 2 - 1, y = A * q[4] * Math.sin(u * 3.1 * q[0] + a.wp * q[1] * 1.5 + q[2]) * (1 - u * u * 0.6);
      if (i) g.lineTo(u * R, y); else g.moveTo(u * R, y);
    }
  };
  curve(L[0]); g.lineTo(R, R); g.lineTo(-R, R); g.closePath();
  const gr = g.createLinearGradient(0, -A, 0, R);
  gr.addColorStop(0, 'rgba(' + col + ',.36)'); gr.addColorStop(1, 'rgba(' + col + ',.07)');
  g.fillStyle = gr; g.fill();
  for (let n = 2; n >= 0; n--) {
    curve(L[n]); g.strokeStyle = 'rgba(' + (n === 0 ? brc : col) + ',' + L[n][3] + ')';
    g.lineWidth = (sc < 1.5 ? 1.1 : 1.6) * (n === 0 ? 1 : 0.8); g.stroke();
  }
  g.restore();
};

const blob: Renderer = (g, a, cx, cy, R, sc, col, brc, T) => {
  const wob = 0.004 + a.amp * 0.9, S = 72, r0 = 0.86 * (1 + 0.012 * Math.min(1, a.sp * 8) * Math.sin(T * 0.9));
  const path = (o: number, m: number) => {
    g.beginPath();
    for (let i = 0; i < S; i++) {
      const th = i / S * 6.2832, r = R * (r0 * m + wob * (0.5 * Math.sin(3 * th + a.wp * 1.3 + o) + 0.3 * Math.sin(5 * th - a.wp * 1.9 + o * 2) + 0.4 * Math.sin(2 * th + a.wp * 0.7)));
      if (i) g.lineTo(cx + Math.cos(th) * r, cy + Math.sin(th) * r); else g.moveTo(cx + Math.cos(th) * r, cy + Math.sin(th) * r);
    }
    g.closePath();
  };
  g.lineJoin = 'round';
  g.globalCompositeOperation = 'source-over'; path(0, 1); g.fillStyle = 'rgba(9,11,15,.86)'; g.fill();
  g.globalCompositeOperation = 'lighter';
  g.strokeStyle = 'rgba(' + col + ',.14)'; g.lineWidth = 9 * sc; g.stroke();
  g.strokeStyle = 'rgba(' + col + ',.22)'; g.lineWidth = 5 * sc; g.stroke();
  g.strokeStyle = 'rgb(' + col + ')'; g.lineWidth = 2 * sc; g.stroke();
  path(2.1, 0.84); g.strokeStyle = 'rgba(' + brc + ',.45)'; g.lineWidth = 0.8 * sc; g.stroke();
};

const dots: Renderer = (g, a, cx, cy, R, sc, col, brc) => {
  const cp = Math.cos(a.ph), sp = Math.sin(a.ph), ct = Math.cos(0.38), st = Math.sin(0.38);
  const nx = Math.cos(a.wp * 0.5) * 0.6, ny = 0.8, nz = Math.sin(a.wp * 0.5) * 0.6;
  const ds = Math.max(0.7, 0.62 * sc), ak = sc < 1.5 ? 1.35 : 1, Rd = R * 0.92;
  const base = 'rgb(' + col + ')', br = 'rgb(' + brc + ')';
  for (let i = 0; i < PTS.length; i++) {
    const p = PTS[i];
    let x = p[0] * cp + p[2] * sp, z = -p[0] * sp + p[2] * cp, y = p[1];
    const y2 = y * ct - z * st; z = y * st + z * ct; y = y2;
    const d = x * nx + y * ny + z * nz, band = Math.exp(-d * d / 0.05);
    const w = Math.min(1, Math.abs(z) * 2.2);
    const r = 1 - w * (band * (0.09 + a.amp * 1.5) + a.amp * 0.6 * (0.5 + 0.5 * Math.sin(p[1] * 7 + a.wp * 2.3 + p[0] * 3)));
    const front = z > 0, lim = 1 - Math.abs(z);
    g.globalAlpha = Math.min(1, ((front ? 0.5 : 0.2) * (0.3 + 0.7 * lim) + band * 0.45) * ak);
    const s = ds * (front ? 1 : 0.75) * (1 + band * 0.5);
    g.fillStyle = band > 0.4 ? br : base;
    g.fillRect(cx + x * r * Rd - s / 2, cy + y * r * Rd - s / 2, s, s);
  }
  g.globalAlpha = 1; g.strokeStyle = 'rgba(' + col + ',.55)'; g.lineWidth = 1;
  g.beginPath(); g.arc(cx, cy, R, 0, 6.2832); g.stroke();
};

const RENDERERS: Record<OrbLook, Renderer> = { dots, lines, liquid, wave, blob, quiet };
