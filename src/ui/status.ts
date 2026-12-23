// PURE: no Tauri, React or DOM imports.
// To be replaced by `statusText` of src/alerts/copy.ts once the two branches are merged.
import type { Level } from '../engine/core/types';

const STATUS = { good: 'Upright', mild: 'Ease back up', severe: 'Straighten up' } as const;

export const statusText = (level: Level): (typeof STATUS)[Level] => STATUS[level];
