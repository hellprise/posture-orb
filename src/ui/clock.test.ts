import { describe, expect, it } from 'vitest';
import { clock } from './clock';

describe('clock', () => {
  it.each([[0, '0:00'], [9, '0:09'], [14.2, '0:15'], [75, '1:15'], [600, '10:00'], [-3, '0:00']])('%s s → %s', (sec, text) => {
    expect(clock(sec)).toBe(text);
  });
});
