import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let oscillators: { onended: (() => void) | null }[];
let resumed: () => void;
let suspend: ReturnType<typeof vi.fn<() => Promise<void>>>;

class FakeAudioContext {
  currentTime = 0;
  destination = {};
  resume = () => new Promise<void>((r) => (resumed = r));
  suspend = () => suspend();
  createOscillator() {
    const osc = { frequency: { value: 0 }, type: '', onended: null, connect() {}, start() {}, stop() {} };
    oscillators.push(osc);
    return osc;
  }
  createGain() {
    const gain = { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} };
    return { gain, connect() {} };
  }
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const chime = async () => (await import('./chime')).createChime();

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  oscillators = [];
  suspend = vi.fn(async () => {});
  vi.stubGlobal('AudioContext', FakeAudioContext);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('chime', () => {
  it('suspends the context after the last tone ends', async () => {
    (await chime()).play('severe');
    resumed();
    await settle();
    expect(oscillators).toHaveLength(2);
    oscillators[0].onended?.();
    expect(suspend).not.toHaveBeenCalled();
    oscillators[1].onended?.();
    expect(suspend).toHaveBeenCalledOnce();
  });

  it('does not suspend under a chime that is about to start', async () => {
    const c = await chime();
    c.play('mild');
    resumed();
    await settle();
    c.play('mild');
    oscillators[0].onended?.();
    expect(suspend).not.toHaveBeenCalled();
    resumed();
    await settle();
    oscillators[1].onended?.();
    expect(suspend).toHaveBeenCalledOnce();
  });

  it('skips a chime when the context resumes more than 2 s late', async () => {
    const c = await chime();
    c.play('mild');
    await vi.advanceTimersByTimeAsync(2001);
    resumed();
    await settle();
    expect(oscillators).toHaveLength(0);
    expect(suspend).toHaveBeenCalledOnce();
    c.play('mild');
    await vi.advanceTimersByTimeAsync(2000);
    resumed();
    await settle();
    expect(oscillators).toHaveLength(1);
  });

  it('still suspends after a chime that could not be scheduled', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const c = await chime();
    c.play('mild');
    vi.spyOn(FakeAudioContext.prototype, 'createOscillator').mockImplementationOnce(() => {
      throw new Error('no oscillator');
    });
    resumed();
    await settle();
    expect(console.warn).toHaveBeenCalled();
    c.play('mild');
    resumed();
    await settle();
    oscillators[0].onended?.();
    expect(suspend).toHaveBeenCalled();
  });
});
