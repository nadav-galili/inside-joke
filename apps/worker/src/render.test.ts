import { spawnSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { ffmpeg, probe } from './ffmpeg.ts';
import { extractFrames, renderFilm } from './render.ts';
import { beatsInFilm, takeGain } from './takes.ts';
import { sampleFilm } from './test/orders.ts';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const cast = [{ id: crypto.randomUUID() }, { id: crypto.randomUUID() }];

/** When a tone near `hz` is heard in a file, in seconds: the first and last loud moment. */
async function heard(file: string, hz: number): Promise<[number, number]> {
  const { stderr } = await ffmpeg([
    ...['-v', 'info', '-nostats', '-i', file, '-map', '0:a:0'],
    // Narrow enough to tell the test tones apart; whatever is left below -40 dB is silence.
    ...['-af', `bandpass=f=${hz}:w=40,bandpass=f=${hz}:w=40,silencedetect=n=-40dB:d=0.3`],
    ...['-f', 'null', '-'],
  ]);
  const times = (what: string) =>
    [...stderr.matchAll(new RegExp(`silence_${what}: ([\\d.]+)`, 'g'))].map((m) => Number(m[1]));
  const starts = times('start');
  const ends = times('end');
  const { duration } = await probe(file);
  const from = starts[0] !== undefined && starts[0] < 0.1 ? ends[0]! : 0;
  return [from, starts.find((s) => s > from) ?? duration];
}

// Encoding is slow on a busy machine.
describe.skipIf(!hasFfmpeg)('joining takes', { timeout: 60_000 }, () => {
  let dir: string;
  /** A test clip; `hz` null leaves it without a sound track. */
  async function clip(
    name: string,
    o: {
      seconds: number;
      hz: number | null;
      size?: string;
      rate?: number;
      volume?: number;
      sound?: number;
    },
  ) {
    const file = path.join(dir, `${name}.mp4`);
    await ffmpeg([
      ...['-v', 'error', '-f', 'lavfi'],
      ...['-i', `testsrc=size=${o.size ?? '432x768'}:rate=${o.rate ?? 24}:duration=${o.seconds}`],
      ...(o.hz
        ? [
            ...['-f', 'lavfi', '-i', `sine=frequency=${o.hz}:duration=${o.sound ?? o.seconds}`],
            ...['-af', `volume=${o.volume ?? 1}`, '-c:a', 'aac'],
          ]
        : []),
      ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', file],
    ]);
    return file;
  }
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'render-test-'));
  });

  it('joins takes that differ in size, length, rate and sound, without losing sync', async () => {
    const takes = [
      await clip('a', { seconds: 4, hz: 440 }),
      // No sound track at all, a little smaller, at another frame rate.
      await clip('b', { seconds: 3.5, hz: null, size: '426x760', rate: 30 }),
      // Its sound is shorter than its picture and far quieter than the first take's.
      await clip('c', { seconds: 4.2, hz: 1000, size: '480x854', volume: 0.1, sound: 3 }),
    ];
    const output = path.join(dir, 'film.mp4');
    const script = sampleFilm(cast, 3);
    await renderFilm({
      takes,
      output,
      workDir: dir,
      beats: script.beats,
      subtitleLanguage: 'he',
      watermark: false,
    });

    const film = await probe(output);
    expect([film.width, film.height, film.frameRate]).toEqual([432, 768, '24/1']);
    expect(film.hasAudio).toBe(true);
    expect(Math.abs(film.duration - 11.7)).toBeLessThan(0.15);
    const streams = spawnSync('ffprobe', [
      ...['-v', 'error', '-show_entries', 'stream=codec_name,duration', '-of', 'csv=p=0', output],
    ]);
    const [video, audio] = streams.stdout
      .toString()
      .trim()
      .split('\n')
      .map((line) => line.split(','));
    expect([video![0], audio![0]]).toEqual(['h264', 'aac']);
    expect(Math.abs(Number(video![1]) - Number(audio![1]))).toBeLessThan(0.1);
    // The third take's sound starts with its picture, after the silent take.
    const [firstFrom, firstTo] = await heard(output, 440);
    expect(firstFrom).toBeLessThan(0.1);
    expect(Math.abs(firstTo - 4)).toBeLessThan(0.15);
    const [thirdFrom, thirdTo] = await heard(output, 1000);
    expect(Math.abs(thirdFrom - 7.5)).toBeLessThan(0.15);
    expect(Math.abs(thirdTo - 10.5)).toBeLessThan(0.15);

    expect(await extractFrames(output, dir, 12)).toHaveLength(12);
  });

  it('brings a quiet and a loud take to the same loudness', async () => {
    const loud = await clip('loud', { seconds: 4, hz: 440, volume: 2 });
    const quiet = await clip('quiet', { seconds: 4, hz: 440, volume: 0.5 });
    const difference = (await takeGain(quiet)) - (await takeGain(loud));
    expect(Math.abs(difference - 12)).toBeLessThan(0.5);
    const output = path.join(dir, 'level.mp4');
    const { beats } = sampleFilm(cast, 2);
    await renderFilm({
      takes: [loud, quiet],
      output,
      workDir: dir,
      beats,
      subtitleLanguage: 'en',
      watermark: true,
    });
    const loudness = async (start: number) => {
      const part = path.join(dir, `part-${start}.wav`);
      await ffmpeg(['-v', 'error', '-ss', String(start), '-t', '3', '-i', output, part]);
      return takeGain(part);
    };
    expect(Math.abs((await loudness(0.5)) - (await loudness(4.5)))).toBeLessThan(1);
  });

  it('copies the sound of a single take untouched, and allows one without any', async () => {
    const output = path.join(dir, 'single.mp4');
    const { beats } = sampleFilm(cast, 1);
    const common = { output, workDir: dir, beats, subtitleLanguage: 'he', watermark: true };
    await renderFilm({ ...common, takes: [await clip('one', { seconds: 2, hz: 440 })] });
    expect(await probe(output)).toMatchObject({ width: 432, height: 768, hasAudio: true });
    await renderFilm({ ...common, takes: [await clip('mute', { seconds: 2, hz: null })] });
    expect(await probe(output)).toMatchObject({ hasAudio: false });
  });
});

describe('beatsInFilm', () => {
  it('moves each take to where it really starts, and holds its last line until the cut', () => {
    const moved = beatsInFilm(sampleFilm(cast, 2).beats, [14.5, 15.25]);
    expect(moved.map((b) => [b.fromSecond, b.toSecond])).toEqual([
      [0, 5],
      [5, 10],
      [10, 14.5],
      [14.5, 19.5],
      [19.5, 24.5],
      [24.5, 29.75],
    ]);
  });
});
