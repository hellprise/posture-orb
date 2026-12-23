// Values from the design's chime(); one context is shared by every chime.
let context: AudioContext | null = null;
let tones = 0; // scheduled and not yet ended
let pending = 0; // chimes waiting for the context to resume

const MAX_DELAY_MS = 2000;

const fail = (e: unknown) => console.warn('chime failed', e);

/** A running context keeps the audio device awake. */
function rest(ac: AudioContext): void {
  if (tones === 0 && pending === 0) ac.suspend().catch(fail);
}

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
    tones++;
    osc.onended = () => {
      tones--;
      rest(ac);
    };
    osc.start(at);
    osc.stop(at + 1);
  });
}

export function createChime(): { play(level: 'mild' | 'severe'): void } {
  return {
    play(level) {
      try {
        const ac = (context ??= new AudioContext());
        const requested = Date.now();
        pending++;
        const settled = () => {
          pending--;
        };
        ac.resume()
          // Counted once, before anything here can throw.
          .finally(settled)
          .then(() => {
            // A context that was blocked for long would ring for a posture that is over.
            if (Date.now() - requested > MAX_DELAY_MS) rest(ac);
            else ring(ac, level);
          })
          .catch(fail);
      } catch (e) {
        fail(e);
      }
    },
  };
}
