import { computeMetrics } from '../core/metrics';
import { DEFAULT_POSE_CONVENTION } from '../core/poseConvention';
import { closeCamera, listCameras, openCamera, type CameraHandle } from './camera';
import {
  CameraError, CameraUnwanted, createDetector, createFreshness, openWithFallback, toCameraError, type FrameSource,
} from './frameSource';
import { createLandmarker, detectFrame } from './landmarker';

/** A `<video>` fed by getUserMedia, read by one FaceLandmarker until it throws. */
export function createVideoFrameSource(): FrameSource {
  const detector = createDetector(async () => (await createLandmarker('GPU')).landmarker);
  let camera: CameraHandle | null = null;
  let isFresh = createFreshness();
  const lost = new Set<() => void>();

  const close = () => {
    if (camera) closeCamera(camera);
    camera = null;
  };

  return {
    async open(want, stillWanted) {
      close();
      try {
        await detector.load().catch((e: unknown) => {
          console.warn('could not create the FaceLandmarker', e);
          throw new CameraError('missing');
        });
        const devices = { open: openCamera, list: listCameras, close: closeCamera };
        const handle = await openWithFallback(want, devices, stillWanted);
        try {
          detector.verify((landmarker) => detectFrame(landmarker, handle.video));
        } catch (e) {
          console.warn('the new FaceLandmarker does not work either', e);
          closeCamera(handle);
          throw new CameraError('missing');
        }
        camera = handle;
        isFresh = createFreshness();
        const track = handle.stream.getVideoTracks()[0];
        track.addEventListener('ended', () => {
          if (camera === handle) for (const cb of [...lost]) cb();
        });
        return { deviceId: handle.deviceId, label: track.label };
      } catch (e) {
        throw e instanceof CameraUnwanted ? e : toCameraError(e);
      }
    },
    close,
    grab() {
      if (!camera || !isFresh(camera.video.currentTime)) return { fresh: false, metrics: null };
      const { video } = camera;
      const result = detector.run((landmarker) => detectFrame(landmarker, video));
      if (!result) return { fresh: false, metrics: null };
      const found = result.value;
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
