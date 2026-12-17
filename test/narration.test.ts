import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { wavMs } from '../src/narration.ts';
import { record, type RecordResult } from '../src/record.ts';
import { recordReel } from '../src/reel.ts';
import { sceneFrame, type Scene } from '../src/scene-frame.ts';
import { captionsFor, toSrt, toYouTube } from '../src/soundtrack.ts';
import type { SayEvent, Track } from '../src/types.ts';
import { spoken } from './fixtures/tone.take.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'scriptcam-say-'));
let result: RecordResult;
let track: Track;
let scene: Scene;

before(async () => {
  result = await record({ script: path.join(here, 'fixtures/tone.take.ts'), outDir: out, fps: 30 });
  track = JSON.parse(readFileSync(result.track, 'utf8')) as Track;
  scene = JSON.parse(readFileSync(path.join(out, 'scene.json'), 'utf8')) as Scene;
});
after(() => rmSync(out, { recursive: true, force: true }));

/** What ffmpeg prints to stderr for these arguments. */
const stderrOf = (args: string[]) => spawnSync('ffmpeg', args, { encoding: 'utf8' }).stderr;

/** Mean loudness of the video's audio over [from, from + ms), dB. */
function loudness(video: string, from: number, ms: number): number {
  const log = stderrOf(['-nostats', '-ss', String(from / 1000), '-t', String(ms / 1000), '-i', video, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-']);
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(log)?.[1] ?? 'NaN');
}

test('each line is spoken once, logged with its length, and the take waits for it unless told not to', () => {
  const says = track.events.filter((e): e is SayEvent => e.kind === 'say');
  assert.equal(says.length, 2);
  const first = says[0]!;
  // 21 characters at 40 ms each.
  assert.ok(Math.abs(first.end - first.t - 840) <= 25, `${first.end - first.t}`);
  // The take waited for the first line (and a breath) before the second.
  assert.ok(says[1]!.t >= first.end + 200, `${says[1]!.t} vs ${first.end}`);
  // The second didn't wait: the click lands while it speaks.
  const click = track.events.find((e) => e.kind === 'click')!;
  assert.ok(click.t < says[1]!.end, `${click.t} vs ${says[1]!.end}`);
  assert.deepEqual(spoken, ['Everyone on the team.', says[1]!.text]);
  for (const s of says) assert.ok(statSync(path.join(out, s.file)).size > 1000);
});

test('the video has the lines as sound where they were said, and silence elsewhere', () => {
  const video = result.video!;
  const [a, b] = scene.voice!;
  const probe = stderrOf(['-i', video]);
  const [, h, m, sec] = /Duration: (\d+):(\d+):([\d.]+)/.exec(probe)!;
  const length = ((Number(h) * 60 + Number(m)) * 60 + Number(sec)) * 1000;
  const loud = (label: string, from: number, ms: number, check: (db: number) => boolean) => {
    const db = loudness(video, from, ms);
    assert.ok(check(db), `${label}: ${db} dB over ${Math.round(from)}–${Math.round(from + ms)} ms of ${Math.round(length)}`);
  };
  loud('first line', a!.t + 100, 500, (db) => db > -30);
  loud('second line', b!.t + 300, 800, (db) => db > -30);
  loud('gap between', a!.end + 60, Math.max(60, b!.t - a!.end - 120), (db) => db < -60);
  // Audio runs the whole video, so players and joins see one length.
  assert.match(probe, /Audio: aac/);
  const streamMs = (kind: 'a' | 'v') =>
    Number(spawnSync('ffprobe', ['-v', 'error', '-select_streams', kind, '-show_entries', 'stream=duration', '-of', 'csv=p=0', video], { encoding: 'utf8' }).stdout) * 1000;
  const [audio, picture] = [streamMs('a'), streamMs('v')];
  assert.ok(audio >= picture - 50, `audio ${Math.round(audio)} ms, video ${Math.round(picture)} ms`);
  // The quiet stretch after the last line runs to the end of the video, which comes soon after it
  // since idle time is sped up: listen to what there is, not past the end.
  const tail = Math.min(500, length - b!.end - 120);
  assert.ok(tail >= 60, `the video ends ${Math.round(length - b!.end)} ms after the last line`);
  loud('after', b!.end + 60, tail, (db) => db < -60);
});

test('captions split long lines at sentences and play back to back', () => {
  assert.deepEqual(
    scene.captions!.map((c) => c.text),
    ['Everyone on the team.', 'Invite someone.', 'They get an email with a link to sign in, and they can start right away, no setup.'],
  );
  const [, b, c] = scene.captions!;
  assert.equal(b!.end, c!.t);
  // Within a line the caption swaps without fading.
  const k = Math.round((c!.t / 1000) * scene.fps);
  assert.equal(sceneFrame(scene, k).caption?.alpha, 1);
  const srt = readFileSync(path.join(out, 'captions.srt'), 'utf8');
  assert.match(srt, /^1\n00:00:0\d,\d{3} --> 00:00:0\d,\d{3}\nEveryone on the team\.\n/);
});

test('marks become chapters, in the file and in the video', () => {
  const txt = readFileSync(path.join(out, 'chapters.txt'), 'utf8');
  assert.match(txt, /^0:00 Team\n0:0\d Invite\n$/);
  const probe = stderrOf(['-i', result.video!]);
  assert.match(probe, /Chapter #0:0/);
  assert.match(probe, /title\s*: Invite/);
});

test('a second take reuses lines that did not change and drops ones it no longer says', async () => {
  const stale = path.join(out, 'voice', 'old.wav');
  writeFileSync(stale, 'x');
  const before = spoken.length;
  await record({ script: path.join(here, 'fixtures/tone.take.ts'), outDir: out, fps: 30, noVideo: true });
  assert.equal(spoken.length, before, 'nothing spoken again');
  assert.deepEqual(readdirSync(path.join(out, 'voice')).length, 2);
});

test('a reel plays the lines of the part it shows, and its title cards are chapters', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'scriptcam-say-reel-'));
  try {
    const r = await recordReel({ script: path.join(here, 'fixtures/tone.reel.ts'), outDir: dir, fps: 30 });
    const srt = readFileSync(r.captions!, 'utf8');
    assert.ok(!srt.includes('Everyone on the team'), 'the first line is trimmed out');
    assert.match(srt, /Invite someone\./);
    assert.equal(readFileSync(r.chapters!, 'utf8'), '0:00 Inviting people\n');
    const first = /^1\n(\d\d):(\d\d):(\d\d),(\d{3})/m.exec(srt)!;
    const at = Number(first[3]) * 1000 + Number(first[4]);
    assert.ok(at >= 800 && at < 1400, `the line starts after the title card, at ${at}`);
    assert.ok(loudness(r.video, at + 200, 400) > -30);
    assert.ok(loudness(r.video, 100, 500) < -60, 'the title card is silent');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('helpers: WAV length, caption splits, SRT and YouTube chapters', () => {
  const wav = Buffer.alloc(44 + 9600);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + 9600, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(48000, 24);
  wav.writeUInt32LE(96000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(9600, 40);
  assert.equal(wavMs(wav), 100);
  const long = captionsFor('one two three four five six seven eight nine ten '.repeat(4).trim(), 0, 4000);
  assert.ok(long.length >= 3 && long.every((c) => c.text.length <= 92), JSON.stringify(long));
  assert.equal(long.at(-1)!.end, 4000);
  assert.equal(toSrt([{ t: 3_723_004, end: 3_724_500, text: 'Hi' }]), '1\n01:02:03,004 --> 01:02:04,500\nHi\n');
  assert.equal(toYouTube([{ t: 5000, title: 'B' }]), '0:00 Intro\n0:05 B\n');
  assert.equal(toYouTube([{ t: 900, title: 'A' }, { t: 65_000, title: 'B' }]), '0:00 A\n1:05 B\n');
});
