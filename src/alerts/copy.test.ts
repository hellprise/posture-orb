import { describe, expect, it } from 'vitest';
import { formatTimer, statusText, toastCopy } from './copy';

describe('copy', () => {
  it('names each level', () => {
    expect((['good', 'mild', 'severe'] as const).map(statusText)).toEqual(['Upright', 'Ease back up', 'Straighten up']);
  });

  it('formats m:ss', () => {
    expect([0, 999, 9_000, 65_000, 600_000, -5].map(formatTimer)).toEqual(['0:00', '0:00', '0:09', '1:05', '10:00', '0:00']);
  });

  it('writes the toast', () => {
    expect(toastCopy('mild', 13.64, 65_000)).toEqual({
      title: 'Ease back up',
      body: 'Head tilt 13.6° for 1:05. Roll your shoulders back.',
    });
  });
});
