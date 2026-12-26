import { VIDEO_SECONDS, type Beat } from '@insidejoke/shared';
import { ffmpeg, type Probe } from './ffmpeg.ts';

/**
 * A film is `scenes` takes of `VIDEO_SECONDS`, each filmed on its own. Its script has one timeline
 * for the whole film; take N owns the beats from `N * VIDEO_SECONDS` on, and no beat crosses over.
 */
export const beatsOfTake = (beats: Beat[], scene: number): Beat[] =>
  beats
    .filter((b) => Math.floor(b.fromSecond / VIDEO_SECONDS) === scene)
    .map((b) => ({
      ...b,
      fromSecond: b.fromSecond - scene * VIDEO_SECONDS,
      toSecond: b.toSecond - scene * VIDEO_SECONDS,
    }));

/**
 * The beats moved to where they really are in the joined film. A take can come back a little
 * shorter or longer than asked, and without this every later subtitle would be off by the sum.
 */
export function beatsInFilm(beats: Beat[], durations: number[]): Beat[] {
  let start = 0;
  return durations.flatMap((duration, scene) => {
    const from = start;
    start += duration;
    return beatsOfTake(beats, scene)
      .filter((b) => b.fromSecond < duration)
      .map((b) => ({
        ...b,
        fromSecond: from + b.fromSecond,
        // The last beat holds until the cut.
        toSecond: from + (b.toSecond >= VIDEO_SECONDS ? duration : Math.min(b.toSecond, duration)),
      }));
  });
}

/** The loudness every take is brought to, in LUFS: what phones and social apps play at. */
const TARGET_LUFS = -16;
/** Below this a take is as good as silent, and turning it up would only raise its noise. */
const SILENT_LUFS = -50;
const MAX_GAIN_DB = 15;

/** How far to turn a take up or down, in dB, so all takes sound equally loud. */
export async function takeGain(file: string): Promise<number> {
  const { stderr } = await ffmpeg([
    ...['-v', 'info', '-nostats', '-i', file, '-map', '0:a:0'],
    ...['-af', 'loudnorm=print_format=json', '-f', 'null', '-'],
  ]);
  const loudness = Number(/"input_i"\s*:\s*"([^"]+)"/.exec(stderr)?.[1]);
  if (!Number.isFinite(loudness) || loudness < SILENT_LUFS) return 0;
  return Math.max(-MAX_GAIN_DB, Math.min(MAX_GAIN_DB, TARGET_LUFS - loudness));
}

/** The first take's frame rate, unless it's something no player expects. */
export function filmFrameRate(frameRate: string): string {
  const [n, d = 1] = frameRate.split('/').map(Number);
  const fps = n! / d;
  return fps >= 15 && fps <= 60 ? frameRate : '24';
}

/**
 * The filter graph that joins the takes with clean cuts into `[joined]` and `[sound]`. Every take
 * is brought to the first one's size and frame rate and to one loudness. Each take's sound is cut
 * or padded to exactly its picture, so a take whose sound is short, or missing, can't push the
 * sound of the next one out of step. A few milliseconds of fade keep the cuts from clicking.
 */
export function joinGraph(takes: { probe: Probe; gain: number }[]): string {
  const { width, height, frameRate } = takes[0]!.probe;
  // H.264 needs even sides.
  const w = width - (width % 2);
  const h = height - (height % 2);
  const sound = 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo';
  const parts = takes.map(({ probe, gain }, i) => {
    const seconds = probe.duration.toFixed(3);
    const picture =
      `[${i}:v:0]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,` +
      `fps=${filmFrameRate(frameRate)},format=yuv420p,setpts=PTS-STARTPTS[v${i}]`;
    const fadeOut = Math.max(0, probe.duration - 0.03).toFixed(3);
    const audio = probe.hasAudio
      ? `[${i}:a:0]aresample=48000:async=1:first_pts=0,${sound},volume=${gain.toFixed(2)}dB,` +
        // `level` would undo the gain by turning everything up to the limit.
        `alimiter=limit=0.89:level=0,apad,atrim=duration=${seconds},asetpts=PTS-STARTPTS,` +
        `afade=t=in:d=0.01,afade=t=out:st=${fadeOut}:d=0.03[a${i}]`
      : `anullsrc=r=48000:cl=stereo,${sound},atrim=duration=${seconds}[a${i}]`;
    return `${picture};${audio}`;
  });
  const streams = takes.map((_, i) => `[v${i}][a${i}]`).join('');
  return `${parts.join(';')};${streams}concat=n=${takes.length}:v=1:a=1[joined][sound]`;
}
