import type { PoseConvention } from './types';

// Verified by the 2026-12-08 spike (docs/superpowers/spikes/2026-12-08-background-findings.md):
// layout and pitchSign measured; rollSign derived, to be confirmed with one deliberate tilt in Wave 2 (R6).
export const DEFAULT_POSE_CONVENTION: PoseConvention = { layout: 'column-major', pitchSign: 1, rollSign: 1 };
