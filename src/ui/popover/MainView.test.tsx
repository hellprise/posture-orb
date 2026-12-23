import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type NotificationStyle } from '../../contracts';
import { mockActions, mockState } from '../../dev/fixtures';
import { formatHm } from '../../engine/core/stats';
import { MainView } from './MainView';
import { Popover } from './Popover';

const render = (state = mockState()) => renderToStaticMarkup(<MainView state={state} actions={mockActions} />);
const tags = (html: string, attr: string) => html.match(new RegExp(`<button[^>]*${attr}[^>]*>`, 'g')) ?? [];
const styled = (style: NotificationStyle) => mockState({ snapshot: { settings: { ...DEFAULT_SETTINGS, style } } });
/** The switch button whose accessible name is `name`. */
const switchTag = (html: string, name: string) =>
  [...html.matchAll(/<button[^>]*role="switch"[^>]*>.*?<\/button>/g)].map((m) => m[0]).find((b) => b.includes(name));

describe('MainView', () => {
  it("shows today's upright time", () => {
    const html = render(mockState({ snapshot: { uprightTodaySec: 3 * 3600 + 5 * 60 } }));
    expect(html).toContain('Today&#x27;s Upright Time');
    expect(html).toContain(formatHm(3 * 3600 + 5 * 60));
  });

  it('draws 12 chart columns', () => {
    expect(render().match(/data-hour="/g)).toHaveLength(12);
  });

  it.each([
    ['zero hours', mockState().snapshot.todayHours.map((h) => ({ ...h, uprightSec: 0, slouchSec: 0 }))],
    ['no hours', []],
  ])('renders an empty day (%s) without NaN', (_, todayHours) => {
    const html = render(mockState({ snapshot: { todayHours, uprightTodaySec: 0 } }));
    expect(html.match(/data-hour="/g)).toHaveLength(12);
    expect(html).not.toContain('NaN');
  });

  it('scales a column so that one hour is full height', () => {
    const html = render(mockState({ snapshot: { todayHours: [{ hour: 9, uprightSec: 1800, slouchSec: 900 }] } }));
    expect(html).toContain('height:50%');
    expect(html).toContain('height:25%');
  });

  it('offers the notch style on macOS only', () => {
    expect(render()).toContain('macOS Notch Capsule');
    expect(render(mockState({ platform: 'windows' }))).not.toContain('macOS Notch Capsule');
  });

  it.each<NotificationStyle>(['orb', 'blur', 'notch', 'toast'])('marks only %s as selected', (style) => {
    const selected = tags(render(styled(style)), 'data-style=').filter((t) => t.includes('aria-pressed="true"'));
    expect(selected).toHaveLength(1);
    expect(selected[0]).toContain(`data-style="${style}"`);
  });

  it('has the orb accordion body only when the orb is selected', () => {
    expect(render(styled('orb'))).toContain('Orb look');
    expect(render(styled('orb'))).not.toContain('Mild slouch tint');
    expect(render(styled('blur'))).not.toContain('Orb look');
    expect(render(styled('blur'))).toContain('Mild slouch tint');
    expect(render(styled('toast'))).not.toContain('Orb look');
  });

  it('exposes switches with their state', () => {
    const html = render();
    expect(switchTag(html, 'Pause monitoring')).toContain('aria-checked="false"');
    expect(switchTag(html, 'Auto-pause on calls / AFK')).toContain('aria-checked="true"');
    expect(switchTag(html, 'Wave Glow')).toContain('aria-checked="true"');
    expect(switchTag(html, 'Ambient Sound')).toContain('aria-checked="false"');
  });

  it('turns the pause switch on when paused', () => {
    const html = render(mockState({ snapshot: { mode: 'paused' } }));
    expect(switchTag(html, 'Pause monitoring')).toContain('aria-checked="true"');
  });
});

describe('Popover', () => {
  const popover = (state = mockState()) => renderToStaticMarkup(<Popover state={state} actions={mockActions} />);

  it('wraps the main view in header and footer', () => {
    const html = popover();
    expect(html).toContain('PostureOrb');
    expect(html).toContain('Monitoring · 1.5s interval');
    expect(html).toContain('45s Guided Neck Stretch');
    expect(html).toContain('100% local · zero cloud');
    expect(html).toContain('Quit');
  });

  it.each([
    ['calibrate', 'Calibrate neutral posture'],
    ['stretch', 'Guided Neck Stretch'],
  ] as const)('shows a placeholder for %s', (view, heading) => {
    const html = popover(mockState({ view }));
    expect(html).toContain(heading);
    expect(html).not.toContain('Pause monitoring');
  });

  it.each([
    [{ mode: 'monitoring', level: 'severe' }, 'bg-severe'],
    [{ mode: 'monitoring', level: 'good' }, 'bg-good'],
    [{ mode: 'paused', level: 'severe' }, 'bg-idle'],
  ] as const)('colours the pill dot for %j', (snapshot, cls) => {
    expect(popover(mockState({ snapshot }))).toContain(cls);
  });
});
