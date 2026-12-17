import { rename, rm, writeFile } from 'node:fs/promises';
import { run } from './proc.ts';

/** A stretch of an audio file placed on the video. Times in ms. */
export interface Cue {
  /** Absolute path. */
  file: string;
  /** Where it starts in the video. */
  at: number;
  /** Where to start in the file. Default 0. */
  from?: number;
  /** How much of it to play. */
  ms: number;
}

export interface Chapter {
  /** Output ms. */
  t: number;
  title: string;
}

/** Captions this many characters or shorter fit on two lines. */
const CAPTION_CHARS = 84;

/**
 * Splits a spoken line into captions short enough to read: at sentence ends, then
 * evenly at spaces, each shown for its share of the line by length.
 */
export function captionsFor(text: string, t: number, end: number): { t: number; end: number; text: string }[] {
  const sentences = text.replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text];
  const chunks: string[] = [];
  for (const raw of sentences) {
    const s = raw.trim();
    if (!s) continue;
    if (s.length <= CAPTION_CHARS) {
      chunks.push(s);
      continue;
    }
    const words = s.split(' ');
    const parts = Math.ceil(s.length / CAPTION_CHARS);
    const target = s.length / parts;
    let line = '';
    for (const w of words) {
      if (line && `${line} ${w}`.length > target + 8) {
        chunks.push(line);
        line = w;
      } else line = line ? `${line} ${w}` : w;
    }
    if (line) chunks.push(line);
  }
  const total = chunks.reduce((n, c) => n + c.length, 0) || 1;
  const out: { t: number; end: number; text: string }[] = [];
  let at = t;
  for (const c of chunks) {
    const next = at + ((end - t) * c.length) / total;
    out.push({ t: Math.round(at), end: Math.round(next), text: c });
    at = next;
  }
  return out;
}

/** SubRip captions. */
export function toSrt(captions: { t: number; end: number; text: string }[]): string {
  const ts = (ms: number) => {
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor(ms / 60_000) % 60;
    const s = Math.floor(ms / 1000) % 60;
    const pad = (n: number, w = 2) => String(n).padStart(w, '0');
    return `${pad(h)}:${pad(m)}:${pad(s)},${pad(Math.round(ms) % 1000, 3)}`;
  };
  return captions.map((c, i) => `${i + 1}\n${ts(c.t)} --> ${ts(c.end)}\n${c.text}\n`).join('\n');
}

/**
 * Chapters as YouTube reads them from a description: "0:00 Title" a line, starting
 * at 0:00. A first chapter within 2 s of the start moves to 0:00; a later one gets an "Intro" before it.
 */
export function toYouTube(chapters: Chapter[]): string {
  const list = chapters.slice().sort((a, b) => a.t - b.t);
  if (!list.length) return '';
  if (list[0]!.t <= 2000) list[0] = { ...list[0]!, t: 0 };
  else list.unshift({ t: 0, title: 'Intro' });
  const ts = (ms: number) => {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor(s / 60) % 60;
    const ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  };
  return list.map((c) => `${ts(c.t)} ${c.title}`).join('\n') + '\n';
}

/**
 * Mixes the cues into the video as its audio track and writes the chapters into its
 * metadata, without re-encoding the picture. Does nothing when there's neither.
 */
export async function addSoundtrack(ffmpeg: string, video: string, durationMs: number, cues: Cue[], chapters: Chapter[]): Promise<void> {
  const playable = cues.filter((c) => c.ms > 0);
  if (!playable.length && !chapters.length) return;
  const tmp = video.replace(/\.mp4$/, '') + '.mixing.mp4';
  const meta = video.replace(/\.mp4$/, '') + '.chapters.txt';
  const args = ['-y', '-loglevel', 'error', '-i', video];
  for (const c of playable) args.push('-i', c.file);
  try {
    if (chapters.length) {
      await writeFile(meta, ffmetadata(chapters, durationMs));
      args.push('-f', 'ffmetadata', '-i', meta, '-map_chapters', String(playable.length + 1));
    }
    if (playable.length) {
      const d = (ms: number) => (ms / 1000).toFixed(3);
      const parts = playable.map(
        (c, i) =>
          `[${i + 1}:a]atrim=start=${d(c.from ?? 0)}:duration=${d(c.ms)},asetpts=PTS-STARTPTS,adelay=delays=${Math.round(c.at)}:all=1[a${i}]`,
      );
      const inputs = playable.map((_, i) => `[a${i}]`).join('');
      // The lines are mixed over silence exactly as long as the video, which sets the length:
      // padding the mix with apad afterwards sometimes stopped short of the end.
      parts.push(`aevalsrc=0:c=stereo:s=48000:d=${d(durationMs)}[bed]`);
      parts.push(`[bed]${inputs}amix=inputs=${playable.length + 1}:duration=first:normalize=0:dropout_transition=0,atrim=end=${d(durationMs)}[aout]`);
      args.push('-filter_complex', parts.join(';'), '-map', '0:v', '-map', '[aout]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ac', '2');
    } else {
      args.push('-map', '0', '-c', 'copy');
    }
    args.push('-movflags', '+faststart', tmp);
    await run(ffmpeg, args);
    await rename(tmp, video);
  } finally {
    await rm(tmp, { force: true });
    await rm(meta, { force: true });
  }
}

function ffmetadata(chapters: Chapter[], durationMs: number): string {
  const esc = (s: string) => s.replace(/[=;#\\\n]/g, (c) => (c === '\n' ? ' ' : `\\${c}`));
  const list = chapters.slice().sort((a, b) => a.t - b.t);
  const lines = [';FFMETADATA1'];
  list.forEach((c, i) => {
    const end = i + 1 < list.length ? list[i + 1]!.t : durationMs;
    lines.push('[CHAPTER]', 'TIMEBASE=1/1000', `START=${Math.round(c.t)}`, `END=${Math.round(Math.max(end, c.t + 1))}`, `title=${esc(c.title)}`);
  });
  return lines.join('\n') + '\n';
}
