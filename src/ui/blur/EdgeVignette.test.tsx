import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../contracts';
import { mockState } from '../../dev/fixtures';
import type { Level, Mode } from '../../engine/core/types';
import { EdgeVignette } from './EdgeVignette';

const render = (mode: Mode, level: Level) =>
  renderToStaticMarkup(
    <EdgeVignette
      snapshot={mockState({ snapshot: { mode, level, settings: { ...DEFAULT_SETTINGS, blurMild: '#0096FF', blurSevere: '#EC4899' } } }).snapshot}
    />,
  );

describe('EdgeVignette', () => {
  it.each([
    ['good', 0],
    ['mild', 0.7],
    ['severe', 1],
  ] as const)('has the opacity of %s', (level, opacity) => {
    expect(render('monitoring', level)).toMatch(new RegExp(`opacity:${opacity}[";]`));
  });

  it.each(['paused', 'away', 'call', 'calibrating', 'stretching', 'no-camera', 'needs-calibration'] as const)(
    'is invisible in mode %s',
    (mode) => {
      expect(render(mode, 'severe')).toMatch(/opacity:0[";]/);
    },
  );

  it.each([
    ['mild', '#0096FF', '55%'],
    ['severe', '#EC4899', '30%'],
  ] as const)('tints %s from the settings', (level, tint, hole) => {
    const html = render('monitoring', level);
    expect(html).toContain(`radial-gradient(ellipse at center, transparent ${hole}, ${tint}59 100%)`);
    expect(html).toContain(`box-shadow:inset 0 0 180px 40px ${tint}59`);
  });

  it('lets the cursor through and blurs nothing', () => {
    const html = render('monitoring', 'severe');
    expect(html).toContain('pointer-events-none');
    expect(html).toContain('transition:opacity .9s, box-shadow .6s');
    expect(html).not.toContain('backdrop');
  });
});
