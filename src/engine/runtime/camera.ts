export interface CameraInfo {
  deviceId: string;
  label: string;
}

export interface CameraHandle {
  stream: MediaStream;
  video: HTMLVideoElement;
  deviceId: string;
}

const PLAY_TIMEOUT_MS = 8000;

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("camera did not start in time")), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Lists video inputs. Labels are empty until camera permission has been granted. */
export async function listCameras(): Promise<CameraInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === "videoinput")
    .map((d) => ({ deviceId: d.deviceId, label: d.label }));
}

/** Opens a camera (default device when `deviceId` is omitted) into a detached, muted `<video>`. */
export async function openCamera(deviceId?: string): Promise<CameraHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      width: { ideal: 640 },
      height: { ideal: 480 },
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
  });

  try {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;

    const loaded = new Promise<void>((resolve, reject) => {
      video.addEventListener("loadeddata", () => resolve(), { once: true });
      video.addEventListener("error", () => reject(new Error("video element error")), {
        once: true,
      });
    });
    // Only playback is timed: getUserMedia above may wait on a permission prompt for as long as it takes.
    await withTimeout(Promise.all([video.play(), loaded]), PLAY_TIMEOUT_MS);

    const actual = stream.getVideoTracks()[0]?.getSettings().deviceId;
    return { stream, video, deviceId: actual ?? deviceId ?? "" };
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    throw err;
  }
}

/** Stops all tracks and detaches the stream from the video element. */
export function closeCamera(h: CameraHandle): void {
  h.stream.getTracks().forEach((t) => t.stop());
  h.video.pause();
  h.video.srcObject = null;
}
