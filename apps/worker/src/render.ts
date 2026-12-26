import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Beat } from '@insidejoke/shared';
import { ffmpeg, probe } from './ffmpeg.ts';
import { buildAss } from './subtitles.ts';
import { beatsInFilm, joinGraph, takeGain } from './takes.ts';

/** The font for subtitles and the watermark; it must cover Hebrew. Installed in the worker image. */
export const FONT = process.env.SUBTITLE_FONT ?? 'DejaVu Sans';
/** The free-video watermark: the app's marquee-bubble mark with the name beside it, in the brand face. */
const ASSETS = path.resolve(import.meta.dirname, '../assets');
const WATERMARK_MARK = path.join(ASSETS, 'watermark.png');
const WATERMARK_FONT = path.join(ASSETS, 'BricolageGrotesque_800ExtraBold.ttf');
const WATERMARK_TEXT = 'Inside Joke';
/** Width over height of watermark.png. */
const MARK_ASPECT = 256 / 243;
/** Every video says it's AI-made, paid or not (build plan, safety). */
const AI_LABEL = 'AI-generated';

export async function videoSize(file: string): Promise<{ width: number; height: number }> {
  const { width, height } = await probe(file);
  return { width, height };
}

/** Escapes a value for an ffmpeg filter argument: quotes, colons and backslashes are syntax. */
function filterValue(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "'\\''").replace(/:/g, '\\:')}'`;
}

/** What is drawn over the picture. */
type Overlay = {
  workDir: string;
  beats: Beat[];
  subtitleLanguage: string;
  watermark: boolean;
};

/**
 * The graph that burns the subtitles and the AI label into `source` and, for a free video, the
 * watermark in the top right corner. The result is `[out]`; `markInput` is the index of the
 * watermark image among ffmpeg's inputs.
 */
async function overlayGraph(
  source: string,
  size: { width: number; height: number },
  opts: Overlay,
  markInput: number,
): Promise<string> {
  const assPath = path.join(opts.workDir, 'subtitles.ass');
  await writeFile(assPath, buildAss(opts.beats, opts.subtitleLanguage, size, FONT));
  const labelSize = Math.round(size.width * 0.03);
  const base = [
    `subtitles=${filterValue(assPath)}`,
    `drawtext=font=${filterValue(FONT)}:text=${filterValue(AI_LABEL)}:fontsize=${labelSize}:fontcolor=white@0.8:borderw=2:bordercolor=black@0.6:x=${labelSize}:y=${labelSize}`,
  ].join(',');
  if (!opts.watermark) return `${source}${base}[out]`;
  const markH = Math.round(size.width * 0.1);
  const markW = Math.round(markH * MARK_ASPECT);
  const margin = Math.round(size.width * 0.035);
  const fontSize = Math.round(markH * 0.42);
  const textX = `w-tw-${margin + markW + Math.round(markH * 0.18)}`;
  const textY = `${margin}+(${markH}-th)/2`;
  return [
    `${source}${base}[base]`,
    `[${markInput}:v]scale=${markW}:${markH},format=rgba,colorchannelmixer=aa=0.92[mark]`,
    `[base][mark]overlay=x=W-w-${margin}:y=${margin},` +
      `drawtext=fontfile=${filterValue(WATERMARK_FONT)}:text=${filterValue(WATERMARK_TEXT)}:fontsize=${fontSize}:fontcolor=0xFFF3E2@0.95:shadowcolor=black@0.55:shadowx=2:shadowy=2:x=${textX}:y=${textY}[out]`,
  ].join(';');
}

/** The picture's encoding. The file starts playing before it has fully downloaded (`+faststart`). */
const ENCODE = [
  ...['-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'],
  ...['-movflags', '+faststart'],
];
const markInputs = (watermark: boolean) => (watermark ? ['-i', WATERMARK_MARK] : []);

/** Finishes a one-take video. Its audio is copied untouched. */
export async function renderFinal(
  opts: Overlay & { input: string; output: string },
): Promise<void> {
  const graph = await overlayGraph('[0:v]', await videoSize(opts.input), opts, 1);
  await ffmpeg([
    ...['-v', 'error', '-i', opts.input, ...markInputs(opts.watermark)],
    ...['-filter_complex', graph, '-map', '[out]', '-map', '0:a?'],
    ...ENCODE,
    ...['-c:a', 'copy', opts.output],
  ]);
}

/**
 * Finishes a film of one or more takes, given in order: joins them, then draws the subtitles and
 * labels over the whole timeline. `beats` are the script's, timed on the whole film.
 */
export async function renderFilm(
  opts: Overlay & { takes: string[]; output: string },
): Promise<void> {
  const [first, ...rest] = opts.takes;
  if (!first) throw new Error('no takes to join');
  if (rest.length === 0) return renderFinal({ ...opts, input: first });
  const takes = await Promise.all(
    opts.takes.map(async (file) => {
      const info = await probe(file);
      return { probe: info, gain: info.hasAudio ? await takeGain(file) : 0 };
    }),
  );
  const beats = beatsInFilm(
    opts.beats,
    takes.map((t) => t.probe.duration),
  );
  const overlay = await overlayGraph('[joined]', takes[0]!.probe, { ...opts, beats }, takes.length);
  await ffmpeg([
    ...['-v', 'error', ...opts.takes.flatMap((file) => ['-i', file])],
    ...markInputs(opts.watermark),
    ...['-filter_complex', `${joinGraph(takes)};${overlay}`, '-map', '[out]', '-map', '[sound]'],
    ...ENCODE,
    ...['-c:a', 'aac', '-b:a', '160k', opts.output],
  ]);
}

/** Saves `count` evenly spaced frames of a video as small JPEGs, for the moderation check. */
export async function extractFrames(file: string, workDir: string, count = 4): Promise<string[]> {
  const { duration } = await probe(file);
  const frames: string[] = [];
  for (let i = 0; i < count; i++) {
    const at = (duration * (i + 0.5)) / count;
    const frame = path.join(workDir, `frame-${i}.jpg`);
    await ffmpeg([
      ...['-v', 'error', '-ss', at.toFixed(2), '-i', file],
      ...['-frames:v', '1', '-vf', 'scale=-2:512', frame],
    ]);
    frames.push(frame);
  }
  return frames;
}
