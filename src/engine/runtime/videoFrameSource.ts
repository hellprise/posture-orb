import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { computeMetrics } from '../core/metrics';
import { DEFAULT_POSE_CONVENTION } from '../core/poseConvention';
import { closeCamera, listCameras, openCamera, type CameraHandle } from './camera';
import { createFreshness, openWithFallback, toCameraError, type FrameSource } from './frameSource';
import { createLandmarker, detectFrame } from './landmarker';

/** A `<video>` fed by getUserMedia, read by one FaceLandmarker for the life of the source. */
export function createVideoFrameSource(): FrameSource {
  let loading: Promise<FaceLandmarker> | null = null;
  let landmarker: FaceLandmarker | null = null;
  let camera: CameraHandle | null = null;
  let isFresh = createFreshness();
  const lost = new Set<() => void>();

  const loadLandmarker = () =>
    (loading ??= createLandmarker('GPU').then(
      (created) => (landmarker = created.landmarker),
      (e: unknown) => {
        loading = null; // try again next time
        console.warn('could not create the FaceLandmarker', e);
        throw e;
      },
    ));

  const close = () => {
    if (camera) closeCamera(camera);
    camera = null;
  };

  return {
    async open(want) {
      close();
      try {
        await loadLandmarker();
        const handle = await openWithFallback(want, { open: openCamera, list: listCameras, close: closeCamera });
        camera = handle;
        isFresh = createFreshness();
        const track = handle.stream.getVideoTracks()[0];
        track.addEventListener('ended', () => {
          if (camera === handle) for (const cb of [...lost]) cb();
        });
        return { deviceId: handle.deviceId, label: track.label };
      } catch (e) {
        throw toCameraError(e);
      }
    },
    close,
    grab() {
      if (!camera || !landmarker || !isFresh(camera.video.currentTime)) return { fresh: false, metrics: null };
      const { video } = camera;
      const found = detectFrame(landmarker, video);
      const frame = { width: video.videoWidth, height: video.videoHeight };
      return {
        fresh: true,
        metrics: computeMetrics(found?.landmarks, found?.matrix, frame, DEFAULT_POSE_CONVENTION),
      };
    },
    onLost(cb) {
      lost.add(cb);
      return () => {
        lost.delete(cb);
      };
    },
    preview: () => camera?.video ?? null,
  };
}
