// Values from the design's chime(); one context is shared by every chime.
let context: AudioContext | null = null;

function ring(ac: AudioContext, level: 'mild' | 'severe'): void {
  const t0 = ac.currentTime;
  (level === 'severe' ? [523.25, 392] : [659.25]).forEach((frequency, i) => {
    const at = t0 + i * 0.2;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = 'sine';
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(0.12, at + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(at);
    osc.stop(at + 1);
  });
}

export function createChime(): { play(level: 'mild' | 'severe'): void } {
  return {
    play(level) {
      const fail = (e: unknown) => console.warn('chime failed', e);
      try {
        const ac = (context ??= new AudioContext());
        ac.resume()
          .then(() => ring(ac, level))
          .catch(fail);
      } catch (e) {
        fail(e);
      }
    },
  };
}
