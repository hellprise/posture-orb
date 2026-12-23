import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { mockActions, mockState } from '../../dev/fixtures';
import { HeadGlyph } from './HeadGlyph';
import type { StretchUi } from './model';
import { StretchView } from './StretchView';

const STEP: StretchUi = { index: 1, stepLeftSec: 14, totalLeftSec: 29, reached: false, rollDeg: 9, tuck: 0 };
const render = (stretch: StretchUi | null) =>
  renderToStaticMarkup(<StretchView state={mockState({ view: 'stretch', stretch })} actions={mockActions} />);
const text = (html: string) => html.replace(/<[^>]*>/g, '');
const glyph = (rollDeg: number, tuck: number) =>
  renderToStaticMarkup(
    <svg>
      <HeadGlyph rollDeg={rollDeg} tuck={tuck} />
    </svg>,
  );

describe('StretchView', () => {
  it('shows the step and the times', () => {
    const html = render(STEP);
    expect(text(html)).toContain('Step 2 of 3 · Tilt head right');
    expect(html).toContain('>0:29<');
    expect(html).toContain('>0:14<');
    for (const label of ['1 · Tilt head left', '2 · Tilt head right', '3 · Chin tuck']) expect(html).toContain(label);
    expect(html.match(/aria-current="step"[^>]*>2 · /g)).toHaveLength(1);
  });

  it('switches the hint when the angle is reached', () => {
    expect(render(STEP)).toContain('Camera tracking · follow the outline');
    expect(render(STEP)).not.toContain('Angle reached · hold');
    const reached = render({ ...STEP, reached: true });
    expect(reached).toContain('Angle reached · hold');
    expect(reached).not.toContain('Camera tracking');
  });

  it('draws the target outline and the live head', () => {
    const html = render(STEP);
    expect(html).toContain('aria-label="Target head position and your current position"');
    expect(html).toContain('transform:rotate(22deg) translateX(0px)');
    expect(html).toContain('transform:rotate(9deg) translateX(0px)');
  });

  it('moves the live head in 100 ms and leaves room above the hint', () => {
    const html = render(STEP);
    expect(html).toContain('[transition:transform_100ms_linear,stroke_.3s]');
    expect(html).toContain('viewBox="0 14 346 156"');
  });

  it('fills the progress bar as the step goes', () => {
    expect(render({ ...STEP, stepLeftSec: 15 })).toMatch(/width:6\.6+\d*%/);
    expect(render({ ...STEP, stepLeftSec: 0 })).toContain('width:100%');
  });

  it('renders without a stretch', () => {
    const html = render(null);
    expect(text(html)).toContain('Step 1 of 3 · Tilt head left');
    expect(html).toContain('>0:45<');
    expect(html).toContain('Stop');
    expect(html).not.toContain('NaN');
  });
});

describe('HeadGlyph', () => {
  it.each([
    [0, 0, 'rotate(0deg) translateX(0px)'],
    [-12, 0.5, 'rotate(-12deg) translateX(-7px)'],
    [50, 1, 'rotate(30deg) translateX(-14px)'],
    [-50, 2, 'rotate(-30deg) translateX(-14px)'],
  ])('follows roll %s and tuck %s', (rollDeg, tuck, transform) => {
    expect(glyph(rollDeg, tuck)).toContain(`transform:${transform}`);
  });
});
