import { describe, expect, it } from 'vitest';
import { statusText } from './status';

describe('statusText', () => {
  it('names each level', () => {
    expect([statusText('good'), statusText('mild'), statusText('severe')]).toEqual(['Upright', 'Ease back up', 'Straighten up']);
  });
});
