import { describe, expect, it } from 'vitest';
import { formatTimer, statusText, toastCopy } from './copy';

describe('copy', () => {
  it('names each level', () => {
    expect((['good', 'mild', 'severe'] as const).map(statusText)).toEqual(['Upright', 'Ease back up', 'Straighten up']);
  });

  it('formats m:ss', () => {
    expect([0, 999, 9_000, 65_000, 600_000, -5].map(formatTimer)).toEqual(['0:00', '0:00', '0:09', '1:05', '10:00', '0:00']);
  });

  it('leaves out a duration under 10 s and a tilt under 3 degrees', () => {
    expect(toastCopy('mild', 13.6, 9_999).body).toBe('Head tilt 13.6°. Roll your shoulders back.');
    expect(toastCopy('mild', 3, 10_000).body).toBe('Head tilt 3.0° for 0:10. Roll your shoulders back.');
    expect(toastCopy('severe', 2.9, 65_000).body).toBe('Roll your shoulders back.');
    expect(toastCopy('severe', 0, 0).body).toBe('Roll your shoulders back.');
  });

  it('writes the toast', () => {
    expect(toastCopy('mild', 13.64, 65_000)).toEqual({
      title: 'Ease back up',
      body: 'Head tilt 13.6° for 1:05. Roll your shoulders back.',
    });
  });
});
