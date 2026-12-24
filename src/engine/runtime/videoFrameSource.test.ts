import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createVideoFrameSource } from './videoFrameSource';

const fakes = vi.hoisted(() => ({
  videos: [] as { play: ReturnType<typeof import('vitest').vi.fn>; fire(type: string): void; currentTime: number }[],
  delegates: [] as string[],
  broken: false,
  openError: null as Error | null,
}));

vi.mock('./camera', () => ({
  openCamera: async () => {
    if (fakes.openError) throw fakes.openError;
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
  fakes.openError = null;
  vi.spyOn(console, 'warn').mockReset().mockImplementation(() => {});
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

describe('an open that fails', () => {
  const failure = (name: string, message: string) => Object.assign(new Error(message), { name });
  const warnings = () => vi.mocked(console.warn).mock.calls.map((c) => c.join(' '));

  it('is logged with the original error, once until it changes or an open succeeds', async () => {
    const source = createVideoFrameSource();
    const fail = () => expect(source.open(WANT, wanted)).rejects.toMatchObject({ kind: 'missing' });
    fakes.openError = failure('NotReadableError', 'device in use');
    await fail();
    await fail();
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain('NotReadableError: device in use');
    fakes.openError = failure('AbortError', 'gave up');
    await fail();
    expect(warnings()).toHaveLength(2);
    fakes.openError = null;
    await source.open(WANT, wanted);
    fakes.openError = failure('AbortError', 'gave up');
    await fail();
    expect(warnings()).toHaveLength(3);
  });

  it('says nothing when the camera only stopped being wanted', async () => {
    const source = createVideoFrameSource();
    await expect(source.open(WANT, () => false)).rejects.toThrow('camera no longer wanted');
    expect(warnings()).toEqual([]);
  });
});
