// Throwaway spike UI: logs background-sampling behaviour to spike.log via the Rust `spike_log` command.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { closeCamera, openCamera, type CameraHandle } from "../engine/runtime/camera";
import { hash32x24 } from "./hash";
import { createLandmarker, detectFrame, type FrameDetection } from "../engine/runtime/landmarker";

const TICK_MS = 1500;
const LOCK_KEY = "postureorb.holdWebLock";
const IRIS_L = 468;
const IRIS_R = 473;
const NOSE = 168;

function log(line: string): void {
  void invoke("spike_log", { line });
}

const fmt = (n: number) => n.toFixed(4);
const xy = (p?: { x: number; y: number }) => (p ? `${fmt(p.x)},${fmt(p.y)}` : "na");
const matrixStr = (d: FrameDetection | null) =>
  d ? d.matrix.data.map((n) => n.toFixed(5)).join(",") : "na";

function playChime(ac: AudioContext): void {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  const t = ac.currentTime;
  osc.type = "sine";
  osc.frequency.value = 659.25;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.12, t + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
  osc.connect(gain).connect(ac.destination);
  osc.start(t);
  osc.stop(t + 0.95);
}

type Pose = "straight" | "down" | "left";
const POSES: { name: Pose; label: string }[] = [
  { name: "straight", label: "Look straight" },
  { name: "down", label: "Look down" },
  { name: "left", label: "Tilt: left ear toward left shoulder (keep facing the screen)" },
];

export function SpikeApp() {
  const [holdLock, setHoldLock] = useState(() => localStorage.getItem(LOCK_KEY) === "1");
  const [status, setStatus] = useState("starting...");
  const [poseNote, setPoseNote] = useState("");
  const videoHost = useRef<HTMLDivElement>(null);
  const sample = useRef<(() => { face: 0 | 1; ms: number; det: FrameDetection | null }) | null>(null);

  useEffect(() => {
    let cancelled = false;
    let cam: CameraHandle | null = null;
    let landmarker: FaceLandmarker | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unlisten: Array<() => void> = [];
    const ac = new AudioContext();

    let worker: Worker | null = null;
    let hw: { hash: string; at: number; n: number } | null = null;
    let hwState: "pending" | "na" | "err" = "pending";

    const lock = localStorage.getItem(LOCK_KEY) === "1";
    if (lock && navigator.locks) {
      void navigator.locks.request("postureorb-keepalive", () => new Promise<never>(() => {}));
    }

    (async () => {
      cam = await openCamera();
      if (cancelled) return closeCamera(cam);
      cam.video.style.width = "100%";
      videoHost.current?.replaceChildren(cam.video);
      try {
        worker = new Worker(new URL("./frameWorker.ts", import.meta.url), { type: "module" });
        worker.onmessage = (e: MessageEvent) => {
          const d = e.data ?? {};
          if (d.unsupported) hwState = "na";
          else if (d.error) {
            hwState = "err";
            log(`error msg=${String(d.error).replace(/\s+/g, "_")}`);
          } else if (d.hash) hw = { hash: d.hash, at: d.at, n: d.n };
        };
        worker.onerror = (e) => {
          hwState = "err";
          log(`error msg=worker-error:${(e.message || "unknown").replace(/\s+/g, "_")}`);
        };
        const clone = cam.stream.getVideoTracks()[0].clone();
        worker.postMessage({ track: clone }, [clone as unknown as Transferable]);
      } catch (err) {
        hwState = "err";
        log(`error msg=${String((err as Error)?.name ?? err).replace(/\s+/g, "_")}`);
      }
      const created = await createLandmarker("GPU");
      landmarker = created.landmarker;
      if (cancelled) return landmarker.close();

      const run = () => {
        const t0 = performance.now();
        const det = detectFrame(landmarker!, cam!.video);
        return { face: (det ? 1 : 0) as 0 | 1, ms: performance.now() - t0, det };
      };
      sample.current = run;

      // Wait for the first detection so `start` can carry the matrix.
      let first = run();
      for (let i = 0; i < 20 && !first.det && !cancelled; i++) {
        await new Promise((r) => setTimeout(r, 250));
        first = run();
      }
      log(
        `start ua=${navigator.userAgent.replace(/\s+/g, "_")} delegate=${created.delegate} ` +
          `audio=${ac.state} lock=${lock ? 1 : 0} matrix=${matrixStr(first.det)}`,
      );
      setStatus(`running (${created.delegate})`);

      const tick = (kind: "js-tick" | "rust-tick", seq: number) => {
        const v = cam!.video;
        const track = cam!.stream.getVideoTracks()[0];
        const fresh =
          `vt=${v.currentTime.toFixed(2)} rs=${v.readyState} ` +
          `tm=${track?.readyState ?? "none"} mu=${track?.muted ? 1 : 0}`;
        let hv: string;
        try {
          hv = hash32x24(v);
        } catch {
          hv = "err";
        }
        let hf: string;
        if (typeof VideoFrame === "undefined") hf = "na";
        else {
          try {
            const frame = new VideoFrame(v);
            try {
              hf = hash32x24(frame);
            } finally {
              frame.close();
            }
          } catch {
            hf = "err";
          }
        }
        const hwv = hwState === "err" ? "err" : hw ? hw.hash : hwState === "pending" ? "na" : hwState;
        const hwAge = hw ? String(Date.now() - hw.at) : "na";
        const hwN = hw ? String(hw.n) : "na";
        const frames = ` paused=${v.paused ? 1 : 0} hv=${hv} hf=${hf} hw=${hwv} hwAge=${hwAge} hwN=${hwN}`;
        const head = `${kind} seq=${seq} vis=${document.visibilityState}`;
        try {
          const r = run();
          log(`${head} face=${r.face} ms=${r.ms.toFixed(1)} ${fresh}${frames}`);
        } catch (err) {
          log(`${head} face=err msg=${String(err).replace(/\s+/g, "_")} ${fresh}${frames}`);
        }
      };

      let jsSeq = 0;
      const loop = () => {
        timer = setTimeout(() => {
          try {
            tick("js-tick", ++jsSeq);
          } finally {
            loop();
          }
        }, TICK_MS);
      };
      loop();

      unlisten = await Promise.all([
        listen<{ seq: number }>("spike://rust-tick", (e) => tick("rust-tick", e.payload.seq)),
        listen("spike://chime", () => {
          playChime(ac);
          log(`chime audio=${ac.state}`);
        }),
      ]);
      if (cancelled) unlisten.forEach((u) => u());
    })().catch((err) => {
      setStatus(`error: ${String(err)}`);
      log(`error msg=${String(err).replace(/\s+/g, "_")}`);
    });

    return () => {
      cancelled = true;
      clearTimeout(timer);
      worker?.terminate();
      unlisten.forEach((u) => u());
      if (cam) closeCamera(cam);
      landmarker?.close();
      void ac.close();
    };
  }, []);

  const logPose = (name: Pose) => {
    const r = sample.current?.();
    const lm = r?.det?.landmarks;
    log(
      `pose name=${name} matrix=${matrixStr(r?.det ?? null)} nose=${xy(lm?.[NOSE])} ` +
        `irisL=${xy(lm?.[IRIS_L])} irisR=${xy(lm?.[IRIS_R])}`,
    );
    const label = POSES.find((p) => p.name === name)?.label ?? name;
    setPoseNote(
      r?.det
        ? `Recorded "${label}" (face found) at ${new Date().toLocaleTimeString()}`
        : `"${label}" NOT recorded: no face in view. Hold the pose and press again.`,
    );
  };

  return (
    <div className="flex flex-col gap-3 p-4 text-sm">
      <div>Spike: {status}</div>
      <div ref={videoHost} className="aspect-[4/3] w-full bg-black/10" />
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={holdLock}
          onChange={(e) => {
            localStorage.setItem(LOCK_KEY, e.target.checked ? "1" : "0");
            setHoldLock(e.target.checked);
          }}
        />
        Hold Web Lock (applies on next launch)
      </label>
      {POSES.map((p) => (
        <button key={p.name} className="rounded border px-3 py-2" onClick={() => logPose(p.name)}>
          {p.label}
        </button>
      ))}
      {poseNote && <div>{poseNote}</div>}
    </div>
  );
}
