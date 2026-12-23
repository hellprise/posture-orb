import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { OrbLook } from '../../contracts';
import { createOrbState, drawOrb, type OrbParams } from './renderers';

const LOOKS: OrbLook[] = ['dots', 'lines', 'liquid', 'wave', 'blob', 'quiet'];

/** Records calls and property writes; gradients and paths are inert. */
function fakeCtx() {
  const calls: [string, unknown[]][] = [];
  const canvas = { width: 0, height: 0 };
  const gradient = { addColorStop: () => {} };
  const props: Record<string, unknown> = { canvas };
  const ctx = new Proxy(props, {
    get: (target, key: string) =>
      key in target
        ? target[key]
        : (...args: unknown[]) => {
            calls.push([key, args]);
            return gradient;
          },
    set: (target, key: string, value) => {
      calls.push([`set ${key}`, [value]]);
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, canvas };
}

const params = (p: Partial<OrbParams> = {}): OrbParams => ({ state: 'good', look: 'quiet', glow: true, vib: true, dpr: 1, ...p });

/** Centre of the first disc or outline point drawn. */
function firstArc(calls: [string, unknown[]][]) {
  return calls.find(([k]) => k === 'arc')![1].slice(0, 2);
}

describe('drawOrb', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'Path2D',
      class {
        moveTo() {}
        lineTo() {}
      },
    );
  });
  afterAll(() => void vi.unstubAllGlobals());

  it.each(LOOKS)('draws the %s look with finite numbers only', (look) => {
    const { ctx, calls } = fakeCtx();
    const p = params({ look, state: 'severe' });
    drawOrb(ctx, createOrbState(p), p, 0.033, 1.1);
    expect(calls.length).toBeGreaterThan(10);
    for (const [, args] of calls) for (const a of args) if (typeof a === 'number') expect(Number.isFinite(a)).toBe(true);
  });

  it.each([
    [1, 200],
    [1.25, 250],
    [2, 400],
    [3, 400],
  ])('sizes the canvas for a device pixel ratio of %s', (dpr, size) => {
    const { ctx, canvas } = fakeCtx();
    const p = params({ dpr });
    drawOrb(ctx, createOrbState(p), p, 0.033, 0);
    expect([canvas.width, canvas.height]).toEqual([size, size]);
  });

  it.each([
    [true, false],
    [false, true],
  ])('vibration %s keeps the orb still: %s', (vib, still) => {
    const { ctx, calls } = fakeCtx();
    const p = params({ state: 'severe', vib });
    drawOrb(ctx, createOrbState(p), p, 0.033, 1.4 + 0.08); // inside the first burst
    expect(firstArc(calls).every((v) => v === 100)).toBe(still);
  });

  it('drops the halo with the glow off', () => {
    const halo = (glow: boolean) => {
      const { ctx, calls } = fakeCtx();
      const p = params({ glow });
      drawOrb(ctx, createOrbState(p), p, 0.033, 0);
      return calls.filter(([k, a]) => k === 'createRadialGradient' && a[2] === 36 * 0.7).length;
    };
    expect(halo(true)).toBe(1);
    expect(halo(false)).toBe(0);
  });

  it('crossfades to another look through nothing', () => {
    const { ctx } = fakeCtx();
    const state = createOrbState(params());
    const next = params({ look: 'wave' });
    drawOrb(ctx, state, next, 0.1, 0);
    expect(state.kind).toBe('quiet');
    drawOrb(ctx, state, next, 0.1, 0.1);
    expect(state.kind).toBe('wave');
    for (let i = 0; i < 4; i++) drawOrb(ctx, state, next, 0.1, 0.2);
    expect(state.kv).toBe(1);
  });
});
