import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { installLocalOnlyNetwork } from "../../net/localOnly";

export type Delegate = "GPU" | "CPU";

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export interface TransformMatrix {
  rows: number;
  columns: number;
  data: number[];
}

export interface FrameDetection {
  landmarks: Point3[];
  matrix: TransformMatrix;
}

const WASM_PATH = "/mediapipe/wasm";
const MODEL_PATH = "/mediapipe/face_landmarker.task";

async function create(delegate: Delegate): Promise<FaceLandmarker> {
  // MediaPipe posts usage metrics to Google. The guard goes in first, so it is imported only here.
  installLocalOnlyNetwork();
  const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
  return FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_PATH, delegate },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: true,
  });
}

/** Creates a FaceLandmarker with the preferred delegate, falling back to CPU if that fails. */
export async function createLandmarker(
  prefer: Delegate,
): Promise<{ landmarker: FaceLandmarker; delegate: Delegate }> {
  if (prefer === "GPU") {
    try {
      return { landmarker: await create("GPU"), delegate: "GPU" };
    } catch (err) {
      console.warn("FaceLandmarker GPU delegate failed, falling back to CPU", err);
    }
  }
  return { landmarker: await create("CPU"), delegate: "CPU" };
}

const lastDetectAt = new WeakMap<FaceLandmarker, number>();

/** Runs one detection on the current video frame; `null` when no face is found. */
export function detectFrame(lm: FaceLandmarker, video: HTMLVideoElement): FrameDetection | null {
  // MediaPipe rejects a timestamp that does not grow, and `performance.now()` is coarse in some webviews.
  const at = Math.max(performance.now(), (lastDetectAt.get(lm) ?? -1) + 1);
  lastDetectAt.set(lm, at);
  const result = lm.detectForVideo(video, at);
  const face = result.faceLandmarks[0];
  const m = result.facialTransformationMatrixes?.[0];
  if (!face || !m) return null;
  return {
    landmarks: face.map(({ x, y, z }) => ({ x, y, z })),
    matrix: { rows: m.rows, columns: m.columns, data: Array.from(m.data) },
  };
}
