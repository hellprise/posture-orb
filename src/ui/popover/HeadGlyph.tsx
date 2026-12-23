import type { ComponentPropsWithoutRef } from 'react';

const MAX_ROLL_DEG = 30;
const MAX_TUCK_PX = 14;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

type HeadGlyphProps = ComponentPropsWithoutRef<'g'> & {
  /** Positive tilts to the right on screen. */
  rollDeg: number;
  /** 0 (neutral) to 1 (chin fully tucked). */
  tuck: number;
};

/** Head and neck, turning about the base of the neck, in the 346×156 stretch drawing. */
export function HeadGlyph({ rollDeg, tuck, style, ...props }: HeadGlyphProps) {
  const roll = clamp(rollDeg, -MAX_ROLL_DEG, MAX_ROLL_DEG);
  // `0 -` rather than a minus sign, so that no tuck is 0 and not -0.
  const shift = 0 - clamp(tuck, 0, 1) * MAX_TUCK_PX;
  return (
    <g
      fill="none"
      {...props}
      style={{ ...style, transformOrigin: '173px 134px', transform: `rotate(${roll}deg) translateX(${shift}px)` }}
    >
      <path d="M173 134 V102" />
      <circle cx="173" cy="76" r="26" />
    </g>
  );
}
