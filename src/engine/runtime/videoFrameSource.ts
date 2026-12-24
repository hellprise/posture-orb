import { computeMetrics } from '../core/metrics';
import { DEFAULT_POSE_CONVENTION } from '../core/poseConvention';
import { closeCamera, listCameras, openCamera, type CameraHandle } from './camera';
import {
  CameraError, CameraUnwanted, createDetector, createFreshness, openWithFallback, toCameraError, type FrameSource,
} from './frameSource';
import { createLandmarker, detectFrame } from './landmarker';

/** A `<video>` fed by getUserMedia, read by one FaceLandmarker until it throws. */
export function createVideoFrameSource(): FrameSource {
  const detector = createDetector(async (prefer) => (await createLandmarker(prefer)).landmarker);
  let camera: CameraHandle | null = null;
  let isFresh = createFreshness();
  const lost = new Set<() => void>();
  /** The last failure logged: a camera that is off is retried for as long as it is off. */
  let logged = '';

  const logFailure = (e: CameraError) => {
    const cause = (e.cause ?? e) as { name?: string; message?: string };
    const line = `could not open the camera: ${cause.name}: ${cause.message}`;
    if (line !== logged) console.warn(line);
    logged = line;
  };

  const close = () => {
    const held = camera;
    camera = null; // first, so that the pause this raises is not undone
    if (held) closeCamera(held);
  };

  return {
    async open(want, stillWanted) {
      close();
      try {
        await detector.load().catch((e: unknown) => {
          throw new CameraError('missing', e);
        });
        const devices = { open: openCamera, list: listCameras, close: closeCamera };
        const handle = await openWithFallback(want, devices, stillWanted);
        try {
          detector.verify((landmarker) => detectFrame(landmarker, handle.video));
        } catch (e) {
          closeCamera(handle);
          throw new CameraError('missing', e);
        }
        camera = handle;
        logged = '';
        isFresh = createFreshness();
        // A video is paused when it leaves the DOM (the preview does), and a paused one gives no new pictures.
        handle.video.addEventListener('pause', () => {
          if (camera === handle) handle.video.play().catch((e: unknown) => console.warn('could not resume the video', e));
        });
        const track = handle.stream.getVideoTracks()[0];
        track.addEventListener('ended', () => {
          if (camera === handle) for (const cb of [...lost]) cb();
        });
        return { deviceId: handle.deviceId, label: track.label };
      } catch (e) {
        if (e instanceof CameraUnwanted) throw e;
        const failure = toCameraError(e);
        logFailure(failure);
        throw failure;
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
