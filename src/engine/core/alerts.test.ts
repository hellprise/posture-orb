import { describe, it, expect } from 'vitest';
import { INITIAL_ALERTS, stepAlerts } from './alerts';

const t = 1_000_000;

describe('stepAlerts', () => {
  it('good to mild fires mild; mild again does not', () => {
    const a = stepAlerts(INITIAL_ALERTS, 'mild', 'monitoring', t);
    expect(a.fire).toBe('mild');
    expect(stepAlerts(a.state, 'mild', 'monitoring', t + 1_000).fire).toBeNull();
  });

  it('mild to severe 60 s after last fire is suppressed', () => {
    const r = stepAlerts({ lastLevel: 'mild', lastFireAt: t }, 'severe', 'monitoring', t + 60_000);
    expect(r.fire).toBeNull();
  });

  it('mild to severe 180 s after last fire fires severe', () => {
    const s = { lastLevel: 'mild' as const, lastFireAt: t };
    expect(stepAlerts(s, 'severe', 'monitoring', t + 179_999).fire).toBeNull();
    expect(stepAlerts(s, 'severe', 'monitoring', t + 180_000).fire).toBe('severe');
  });

  it('steady severe repeats every 300 s', () => {
    const s = { lastLevel: 'severe' as const, lastFireAt: t };
    expect(stepAlerts(s, 'severe', 'monitoring', t + 299_999).fire).toBeNull();
    const r = stepAlerts(s, 'severe', 'monitoring', t + 300_000);
    expect(r.fire).toBe('severe');
    expect(r.state.lastFireAt).toBe(t + 300_000);
  });

  it('non-monitoring mode resets lastLevel, then severe fires again', () => {
    const away = stepAlerts({ lastLevel: 'severe', lastFireAt: t }, 'severe', 'away', t + 10_000);
    expect(away.fire).toBeNull();
    expect(away.state.lastLevel).toBe('good');
    expect(stepAlerts(away.state, 'severe', 'monitoring', t + 200_000).fire).toBe('severe');
  });

  it('recovery to good stores lastLevel without firing', () => {
    const r = stepAlerts({ lastLevel: 'mild', lastFireAt: t }, 'good', 'monitoring', t + 1);
    expect(r.fire).toBeNull();
    expect(r.state.lastLevel).toBe('good');
  });

  it('suppressed escalation fires as soon as the gap allows', () => {
    const a = stepAlerts(INITIAL_ALERTS, 'mild', 'monitoring', t);
    expect(a.fire).toBe('mild');
    const b = stepAlerts(a.state, 'severe', 'monitoring', t + 60_000);
    expect(b.fire).toBeNull();
    expect(stepAlerts(b.state, 'severe', 'monitoring', t + 180_000).fire).toBe('severe');
  });
});
