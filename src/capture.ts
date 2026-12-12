import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { CDPSession, Page } from 'playwright';
import type { Size } from './types.ts';

/** One captured frame, timed on the wall clock (epoch ms). */
export interface CapturedFrame {
  file: string;
  epochMs: number;
}

export interface FrameCapture {
  /** Stops capturing and waits until every frame is on disk. */
  stop(): Promise<CapturedFrame[]>;
  /** Pixel size of the latest frame Chrome sent (0×0 before the first). */
  frameSize(): Size;
  /** Resolves with the first frame's time (epoch ms), or rejects after `timeoutMs`. */
  firstFrame(timeoutMs: number): Promise<number>;
  /** Films another tab from now on, in the same frame sequence. */
  follow(page: Page): Promise<void>;
}

interface ScreencastFrame {
  data: string;
  sessionId: number;
  metadata: { timestamp?: number };
}

/** Reads the pixel size from a JPEG's start-of-frame segment. */
export function jpegSize(buf: Buffer): Size | undefined {
  let i = 2; // skip the SOI marker
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return undefined;
    const marker = buf[i + 1]!;
    const length = buf.readUInt16BE(i + 2);
    // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC), carry the dimensions.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  return undefined;
}

/**
 * Captures the page through Chrome's screencast. Chrome only sends a frame when
 * the page repaints, so frames are timestamped and resampled to a constant
 * frame rate later; a still page simply holds its last frame. `follow` moves the
 * screencast to another tab; its frames continue the same sequence.
 */
export async function startCapture(
  page: Page,
  dir: string,
  opts: { maxSize: Size; quality: number },
): Promise<FrameCapture> {
  await mkdir(dir, { recursive: true });
  const frames: CapturedFrame[] = [];
  const writes: Promise<void>[] = [];
  let size: Size = { width: 0, height: 0 };
  let stopped = false;
  let onFirst: ((epochMs: number) => void) | undefined;
  const first = new Promise<number>((resolve) => (onFirst = resolve));

  let session: CDPSession | undefined;

  const film = async (target: Page): Promise<CDPSession> => {
    const s = await target.context().newCDPSession(target);
    s.on('Page.screencastFrame', (frame: ScreencastFrame) => {
      // Ack first so Chrome can prepare the next frame while this one is written.
      s.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
      if (s === session) onFrame(frame);
    });
    await s.send('Page.startScreencast', {
      format: 'jpeg',
      quality: opts.quality,
      maxWidth: opts.maxSize.width,
      maxHeight: opts.maxSize.height,
      everyNthFrame: 1,
    });
    return s;
  };
  const release = async (s: CDPSession | undefined): Promise<void> => {
    if (!s) return;
    await s.send('Page.stopScreencast').catch(() => {});
    await s.detach().catch(() => {});
  };

  const onFrame = (frame: ScreencastFrame): void => {
    if (stopped) return;
    const epochMs = frame.metadata.timestamp ? frame.metadata.timestamp * 1000 : Date.now();
    const file = `${String(frames.length).padStart(6, '0')}.jpg`;
    const bytes = Buffer.from(frame.data, 'base64');
    frames.push({ file, epochMs });
    size = jpegSize(bytes) ?? size;
    writes.push(writeFile(path.join(dir, file), bytes));
    onFirst?.(epochMs);
    onFirst = undefined;
  };

  session = await film(page);

  return {
    frameSize: () => size,
    firstFrame: (timeoutMs) => {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`No frame from Chrome within ${timeoutMs} ms`)), timeoutMs);
      });
      return Promise.race([first, timeout]).finally(() => clearTimeout(timer));
    },
    async follow(target) {
      if (stopped) return;
      const old = session;
      // A tab in the background may not paint; bring it forward before filming it.
      await target.bringToFront().catch(() => {});
      const next = await film(target);
      session = next;
      await release(old);
    },
    async stop() {
      stopped = true;
      await release(session);
      await Promise.all(writes);
      // Chrome's timestamps can arrive marginally out of order; the video needs them sorted.
      return frames.slice().sort((a, b) => a.epochMs - b.epochMs);
    },
  };
}
