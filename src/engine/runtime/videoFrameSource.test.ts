import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createVideoFrameSource } from './videoFrameSource';

const fakes = vi.hoisted(() => ({
  videos: [] as { play: ReturnType<typeof import('vitest').vi.fn>; fire(type: string): void; currentTime: number }[],
  delegates: [] as string[],
  broken: false,
}));

vi.mock('./camera', () => ({
  openCamera: async () => {
    const heard: Record<string, (() => void)[]> = {};
    const video = {
      currentTime: 0,
      videoWidth: 640,
      videoHeight: 480,
      play: vi.fn(async () => {}),
      addEventListener: (type: string, cb: () => void) => void (heard[type] ??= []).push(cb),
      fire: (type: string) => heard[type]?.forEach((cb) => cb()),
    };
    fakes.videos.push(video);
    const track = { label: 'Cam', addEventListener: () => {} };
    return { video, deviceId: 'cam-1', stream: { getVideoTracks: () => [track] } };
  },
  listCameras: async () => [],
  // A real element fires `pause` here; delivered at once, the harshest order.
  closeCamera: (h: { video: { fire(type: string): void } }) => h.video.fire('pause'),
}));

vi.mock('./landmarker', () => ({
  createLandmarker: async (prefer: string) => {
    fakes.delegates.push(prefer);
    return { landmarker: { close() {} }, delegate: prefer };
  },
  detectFrame: () => {
    if (fakes.broken) throw new Error('context lost');
    return null;
  },
}));

const WANT = { cameraId: null, label: null };
const wanted = () => true;

beforeEach(() => {
  fakes.videos.length = 0;
  fakes.delegates.length = 0;
  fakes.broken = false;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('the video of the current camera', () => {
  it('plays again when it is paused, as happens when it leaves the DOM', async () => {
    const source = createVideoFrameSource();
    await source.open(WANT, wanted);
    fakes.videos[0].fire('pause');
    expect(fakes.videos[0].play).toHaveBeenCalledOnce();
  });

  it('stays paused after close and after another open', async () => {
    const source = createVideoFrameSource();
    await source.open(WANT, wanted);
    source.close();
    expect(fakes.videos[0].play).not.toHaveBeenCalled();
    await source.open(WANT, wanted);
    await source.open(WANT, wanted);
    fakes.videos[1].fire('pause');
    expect(fakes.videos.flatMap((v) => v.play.mock.calls)).toHaveLength(0);
  });

  it('survives a play that is refused', async () => {
    const source = createVideoFrameSource();
    await source.open(WANT, wanted);
    fakes.videos[0].play.mockRejectedValueOnce(new Error('not allowed'));
    fakes.videos[0].fire('pause');
    await new Promise((r) => setTimeout(r, 0));
    expect(console.warn).toHaveBeenCalled();
  });
});

describe('the delegate', () => {
  /** Advances the picture and grabs. */
  const grab = (source: ReturnType<typeof createVideoFrameSource>) => {
    fakes.videos[fakes.videos.length - 1].currentTime += 1;
    return source.grab();
  };

  it('moves to the CPU when the GPU detector never managed a detection', async () => {
    const source = createVideoFrameSource();
    await source.open(WANT, wanted);
    fakes.broken = true;
    grab(source);
    expect(() => grab(source)).toThrow('context lost');
    fakes.broken = false;
    await source.open(WANT, wanted);
    expect(fakes.delegates).toEqual(['GPU', 'CPU']);
  });

  it('keeps the GPU when a detector that had worked is lost', async () => {
    const source = createVideoFrameSource();
    await source.open(WANT, wanted);
    grab(source);
    expect(grab(source).fresh).toBe(true);
    fakes.broken = true;
    expect(() => grab(source)).toThrow('context lost');
    fakes.broken = false;
    await source.open(WANT, wanted);
    expect(fakes.delegates).toEqual(['GPU', 'GPU']);
  });
});
