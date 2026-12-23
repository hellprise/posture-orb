import { describe, expect, it } from 'vitest';
import type { Mode } from '../../engine/core/types';
import { pillText } from './labels';

describe('pillText', () => {
  it.each<[Mode, string]>([
    ['monitoring', 'Monitoring · 1.5s interval'],
    ['paused', 'Paused'],
    ['calibrating', 'Calibrating…'],
    ['stretching', 'Neck stretch'],
    ['away', 'Away'],
    ['call', 'On a call'],
    ['no-camera', 'Camera off'],
    ['needs-calibration', 'Setup needed'],
  ])('%s → %s', (mode, text) => {
    expect(pillText(mode)).toBe(text);
  });
});
