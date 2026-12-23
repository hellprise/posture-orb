import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { mockState } from '../../dev/fixtures';
import type { Level, Mode } from '../../engine/core/types';
import { Notch } from './Notch';

const NOW = 1_000_000;
const render = (mode: Mode, level: Level, agoMs = 75_900) =>
  renderToStaticMarkup(<Notch snapshot={mockState({ snapshot: { mode, level, levelSince: NOW - agoMs } }).snapshot} now={NOW} />);
const text = (html: string) => html.replace(/<[^>]*>/g, '');

const OTHER_MODES: Mode[] = ['paused', 'away', 'call', 'calibrating', 'stretching', 'no-camera', 'needs-calibration'];

describe('Notch', () => {
  it.each([
    ['good', 'Upright · 1:15'],
    ['mild', 'Ease back up · 1:15'],
    ['severe', 'Straighten up · 1:15'],
  ] as const)('reads the status and the time at %s', (level, label) => {
    expect(text(render('monitoring', level))).toBe(label);
  });

  it('never counts below zero', () => {
    expect(text(render('monitoring', 'good', -5000))).toBe('Upright · 0:00');
  });

  it.each([
    ['good', 250, 34],
    ['mild', 330, 40],
    ['severe', 370, 44],
  ] as const)('is sized for %s', (level, w, h) => {
    expect(render('monitoring', level)).toContain(`width:${w}px;height:${h}px`);
  });

  it('glows only while slouching', () => {
    expect(render('monitoring', 'good')).toContain('box-shadow:0 0 0 transparent');
    expect(render('monitoring', 'mild')).toContain('box-shadow:0 6px 28px #F59E0B66');
    expect(render('monitoring', 'severe')).toContain('box-shadow:0 6px 28px #EF444466');
  });

  it('animates five bars at the pace of the level', () => {
    const html = render('monitoring', 'mild');
    expect(html.match(/animate-bars motion-reduce:animate-none/g)).toHaveLength(5);
    expect(html).toContain('animation-duration:2s;animation-delay:-0.3s');
  });

  it('keeps the bars still while upright', () => {
    const html = render('monitoring', 'good');
    expect(html).not.toContain('animate-bars');
    expect(html).not.toContain('animation');
  });

  it('draws in a box with room for the glow', () => {
    expect(render('monitoring', 'severe')).toContain('h-[90px] w-[460px]');
  });

  it.each(OTHER_MODES)('shows only the pill text in mode %s', (mode) => {
    const html = render(mode, 'severe');
    expect(html).toContain('width:250px;height:34px');
    expect(html).toContain('box-shadow:0 0 0 transparent');
    expect(html).not.toContain('animate-bars');
    expect(html).not.toContain('Straighten up');
    expect(text(html)).not.toContain('·');
    expect(text(html).length).toBeGreaterThan(0);
  });

  it('names the mode as the popover pill does', () => {
    expect(text(render('paused', 'good'))).toBe('Paused');
    expect(text(render('call', 'mild'))).toBe('On a call');
  });
});
