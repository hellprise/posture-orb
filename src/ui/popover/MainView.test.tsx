import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type NotificationStyle } from '../../contracts';
import { mockActions, mockState } from '../../dev/fixtures';
import { formatHm } from '../../engine/core/stats';
import { MainView } from './MainView';
import { Popover } from './Popover';

const render = (state = mockState(), expanded = true) =>
  renderToStaticMarkup(<MainView state={state} actions={mockActions} expanded={expanded} onExpandedChange={() => {}} />);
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

  it('does not mount the body of a collapsed card', () => {
    const html = render(styled('orb'), false);
    expect(html).not.toContain('Orb look');
    expect(tags(html, 'data-style="orb"')[0]).toContain('aria-expanded="false"');
  });

  it('groups the style cards under the Notification Style heading', () => {
    const html = render();
    const id = html.match(/<h2 id="([^"]+)"[^>]*>Notification Style<\/h2>/)?.[1];
    expect(id).toBeDefined();
    expect(html).toContain(`role="group" aria-labelledby="${id}"`);
  });

  it('shows the compact camera-off block only without a camera', () => {
    expect(render()).not.toContain('Open camera settings');
    const html = render(mockState({ snapshot: { mode: 'no-camera' } }));
    expect(html).toContain('Open camera settings');
    expect(html).toContain('Pause monitoring');
    expect(html.indexOf('Open camera settings')).toBeGreaterThan(html.indexOf('Auto-pause on calls / AFK'));
    expect(html.indexOf('Open camera settings')).toBeLessThan(html.indexOf('Notification Style'));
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
  ] as const)('shows the %s view', (view, heading) => {
    const html = popover(mockState({ view }));
    expect(html).toContain(heading);
    expect(html).not.toContain('Pause monitoring');
  });

  it('is at most as tall as the viewport and scrolls only the body', () => {
    const html = popover();
    expect(html).toMatch(/class="popover[^"]*max-h-dvh/);
    expect(html).toMatch(/<main class="[^"]*min-h-0[^"]*overflow-y-auto/);
    expect(html).toMatch(/<header class="[^"]*shrink-0/);
    expect(html).toMatch(/<footer class="[^"]*shrink-0/);
  });

  it.each([
    [{ mode: 'monitoring', level: 'severe' }, 'bg-severe'],
    [{ mode: 'monitoring', level: 'good' }, 'bg-good'],
    [{ mode: 'paused', level: 'severe' }, 'bg-idle'],
  ] as const)('colours the pill dot for %j', (snapshot, cls) => {
    expect(popover(mockState({ snapshot }))).toContain(cls);
  });

  it.each(['needs-calibration', 'no-camera', 'monitoring', 'paused'] as const)('offers the stretch only when it can run (%s)', (mode) => {
    const html = render(mockState({ snapshot: { mode } }));
    const button = html.match(/<button[^>]*>45s Guided Neck Stretch/)?.[0];
    expect(button?.includes('disabled=""')).toBe(mode === 'needs-calibration' || mode === 'no-camera');
  });
});
