import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FFMPEG_HINT, ffmpegBin, findFfmpeg, hasCommand, run } from './proc.ts';

/** How `say()` speaks: which text-to-speech, and which voice. */
export interface VoiceOptions {
  /**
   * `'system'` (default): the computer's own voice, `say` on macOS or `espeak-ng` on
   * Linux. `'openai'`: OpenAI's speech API, with the key in `OPENAI_API_KEY`.
   */
  provider?: 'system' | 'openai';
  /** A voice name: one `say -v '?'` lists, an espeak-ng voice, or an OpenAI voice such as "alloy". */
  voice?: string;
  /** Speaking speed, 1 = normal. */
  speed?: number;
  /** OpenAI model. Default "gpt-4o-mini-tts". */
  model?: string;
  /** For OpenAI models that take them: how to speak, such as "Calm and friendly". */
  instructions?: string;
  /**
   * Your own text-to-speech, used instead of `provider`: write `text`, spoken, to
   * `file` in any format FFmpeg reads (WAV, MP3, AIFF…).
   */
  tts?: (text: string, file: string) => Promise<void>;
}

/** One spoken line, ready to place on the video. */
export interface Line {
  /** Relative to the take's out folder. */
  file: string;
  ms: number;
}

/** Sample rate of every line: what the video's audio track is mixed at. */
const RATE = 48000;

/**
 * Turns lines into audio files in `<outDir>/voice`, one per distinct line and voice,
 * kept between takes so a line that didn't change isn't spoken again.
 */
export class Narrator {
  private readonly dir: string;
  private readonly opts: VoiceOptions;
  private readonly used = new Set<string>();
  private ready: Promise<void> | undefined;

  constructor(outDir: string, opts: VoiceOptions = {}) {
    this.dir = path.join(outDir, 'voice');
    this.opts = opts;
  }

  /** The line as a 48 kHz mono WAV, and how long it plays. */
  async speak(text: string): Promise<Line> {
    this.ready ??= this.check();
    await this.ready;
    const o = this.opts;
    const key = createHash('sha256')
      .update(JSON.stringify([o.provider ?? 'system', o.voice, o.speed, o.model, o.instructions, o.tts?.toString(), text]))
      .digest('hex')
      .slice(0, 16);
    const name = `${key}.wav`;
    const file = path.join(this.dir, name);
    this.used.add(name);
    let bytes = await readFile(file).catch(() => undefined);
    if (!bytes) {
      await mkdir(this.dir, { recursive: true });
      const source = path.join(this.dir, `${key}.source`);
      try {
        await this.synthesize(text, source);
        await run(await ffmpegBin(), ['-y', '-loglevel', 'error', '-i', source, '-ar', String(RATE), '-ac', '1', '-c:a', 'pcm_s16le', '-map_metadata', '-1', '-f', 'wav', file]);
      } finally {
        await rm(source, { force: true });
      }
      bytes = await readFile(file);
    }
    return { file: `voice/${name}`, ms: Math.round(wavMs(bytes)) };
  }

  /** Removes lines this take no longer speaks. */
  async prune(): Promise<void> {
    const files = await readdir(this.dir).catch(() => [] as string[]);
    for (const f of files) if (!this.used.has(f)) await rm(path.join(this.dir, f), { force: true });
    if (this.used.size === 0) await rm(this.dir, { recursive: true, force: true });
  }

  private async check(): Promise<void> {
    if (!(await findFfmpeg())) throw new Error(`say() needs FFmpeg, to measure and mix the voice: ${FFMPEG_HINT}`);
    const o = this.opts;
    if (o.tts || o.provider === 'openai') {
      if (!o.tts && !process.env.OPENAI_API_KEY) throw new Error("voice: { provider: 'openai' } needs OPENAI_API_KEY in the environment");
      return;
    }
    if (o.provider !== undefined && o.provider !== 'system') throw new Error(`voice.provider must be 'system' or 'openai', got ${String(o.provider)}`);
    if (await this.systemVoice()) return;
    throw new Error(
      "say() found no voice on this computer. Install espeak-ng, use voice: { provider: 'openai' } with OPENAI_API_KEY, or pass your own voice.tts",
    );
  }

  private async systemVoice(): Promise<'say' | 'espeak-ng' | 'espeak' | undefined> {
    if (process.platform === 'darwin' && (await hasCommand('say'))) return 'say';
    if (await hasCommand('espeak-ng')) return 'espeak-ng';
    if (await hasCommand('espeak')) return 'espeak';
    return undefined;
  }

  private async synthesize(text: string, file: string): Promise<void> {
    const o = this.opts;
    if (o.tts) {
      await o.tts(text, file);
      return;
    }
    if (o.provider === 'openai') {
      const base = process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1';
      const res = await fetch(`${base}/audio/speech`, {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: o.model ?? 'gpt-4o-mini-tts',
          voice: o.voice ?? 'alloy',
          input: text,
          response_format: 'wav',
          ...(o.speed ? { speed: o.speed } : {}),
          ...(o.instructions ? { instructions: o.instructions } : {}),
        }),
      });
      if (!res.ok) throw new Error(`OpenAI speech returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
      return;
    }
    const cmd = await this.systemVoice();
    const wpm = o.speed ? String(Math.round(175 * o.speed)) : undefined;
    // say and espeak pick the format from the extension: write there, then move it in place.
    const out = cmd === 'say' ? `${file}.aiff` : `${file}.wav`;
    if (cmd === 'say') {
      await run('say', [...(o.voice ? ['-v', o.voice] : []), ...(wpm ? ['-r', wpm] : []), '-o', out, '--', text]);
    } else if (cmd) {
      await run(cmd, [...(o.voice ? ['-v', o.voice] : []), ...(wpm ? ['-s', wpm] : []), '-w', out, '--', text]);
    }
    await rename(out, file);
  }
}

/** Length of a PCM WAV, ms, from its fmt and data chunks. */
export function wavMs(bytes: Buffer): number {
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  let byteRate = 0;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = bytes.toString('ascii', at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    if (id === 'fmt ') byteRate = bytes.readUInt32LE(at + 16);
    if (id === 'data') {
      if (!byteRate) break;
      // A streamed WAV can leave the size unset: count to the end of the file.
      const len = size === 0 || size === 0xffffffff ? bytes.length - at - 8 : Math.min(size, bytes.length - at - 8);
      return (len / byteRate) * 1000;
    }
    at += 8 + size + (size % 2);
  }
  throw new Error('a WAV file without audio data');
}
