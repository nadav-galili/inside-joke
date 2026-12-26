import { spawn } from 'node:child_process';
import { createLimiter } from './limiter.ts';

/**
 * How many ffmpeg processes run at once. Several jobs run side by side, but mostly wait on fal;
 * encoding is what would run a small container out of memory.
 */
const MAX_FFMPEG = 2;
/** A stuck ffmpeg is killed: it would otherwise hold its place, and its job's heartbeat, for ever. */
const FFMPEG_TIMEOUT_MS = 10 * 60_000;
const limited = createLimiter(MAX_FFMPEG);

type Output = { stdout: string; stderr: string };

function spawned(cmd: string, args: string[]): Promise<Output> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: FFMPEG_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code, signal) =>
      code === 0
        ? resolve({ stdout, stderr })
        : reject(new Error(`${cmd} exited ${code ?? signal}: ${stderr.slice(-2000)}`)),
    );
  });
}

/** Runs ffmpeg, waiting for a free place first. What it prints about the media is on `stderr`. */
export const ffmpeg = (args: string[]): Promise<Output> =>
  limited(() => spawned('ffmpeg', ['-y', '-nostdin', ...args]));

export type Probe = {
  width: number;
  height: number;
  /** Frames a second as ffprobe writes it, e.g. `24/1` or `24000/1001`. */
  frameRate: string;
  /** Seconds the picture runs, or the whole file when the stream doesn't say. */
  duration: number;
  hasAudio: boolean;
};

export async function probe(file: string): Promise<Probe> {
  const { stdout } = await spawned('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_type,width,height,avg_frame_rate,duration:format=duration',
    '-of',
    'json',
    file,
  ]);
  const info = JSON.parse(stdout) as {
    streams?: {
      codec_type?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      duration?: string;
    }[];
    format?: { duration?: string };
  };
  const video = info.streams?.find((s) => s.codec_type === 'video');
  if (!video?.width || !video.height) throw new Error(`could not read the size of ${file}`);
  const duration = Number(video.duration ?? info.format?.duration);
  if (!(duration > 0)) throw new Error(`could not read the duration of ${file}`);
  return {
    width: video.width,
    height: video.height,
    frameRate: video.avg_frame_rate ?? '',
    duration,
    hasAudio: info.streams!.some((s) => s.codec_type === 'audio'),
  };
}
