/**
 * Makes one video end to end from the command line, without the database or R2:
 *
 *   pnpm --filter worker make-video --chat chat.txt --style telenovela \
 *     --face Dani=dani.jpg --face Ziv=ziv.jpg --out video.mp4
 *
 * A web shop film takes the buyer's notes as its --chat, a --kind, and who it is about. It has as
 * many takes as the shop sells unless --scenes says otherwise:
 *
 *   pnpm --filter worker make-video --kind birthday --star Dani --locale en --chat notes.txt \
 *     --style nature_documentary --face Dani=dani.jpg --face Ziv=ziv.jpg --out birthday.mp4
 *
 * --star may name someone without a --face: the cast then presents the award in their absence.
 *
 * Needs ANTHROPIC_API_KEY and FAL_KEY. It prints the script and asks before the paid video calls
 * unless --yes is passed.
 */
import { createFalClient } from '@fal-ai/client';
import {
  filmKindSchema,
  MAX_SCENES,
  SHOP_PRODUCTS,
  shopLocaleSchema,
  videoStyleSchema,
} from '@insidejoke/shared';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { buildVideoPrompt } from './prompt.ts';
import { claudeScriptWriter } from './providers/script-writer.ts';
import { falVideoGenerator, TAKE_COST_USD } from './providers/video-generator.ts';
import { renderFilm } from './render.ts';
import { downloadToFile } from './steps.ts';

const { values } = parseArgs({
  options: {
    chat: { type: 'string' },
    style: { type: 'string', default: 'action_trailer_80s' },
    kind: { type: 'string', default: 'chat' },
    scenes: { type: 'string' },
    star: { type: 'string' },
    locale: { type: 'string' },
    face: { type: 'string', multiple: true, default: [] },
    out: { type: 'string', default: 'video.mp4' },
    watermark: { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
  },
});

const falKey = process.env.FAL_KEY;
if (!falKey || !process.env.ANTHROPIC_API_KEY) {
  throw new Error('ANTHROPIC_API_KEY and FAL_KEY are required');
}
if (!values.chat) throw new Error('--chat <file> is required');
const style = videoStyleSchema.parse(values.style);
const kind = filmKindSchema.parse(values.kind);
const sold = Object.values(SHOP_PRODUCTS).flatMap((product) => product.films);
const scenes = Number(values.scenes ?? sold.find((film) => film.kind === kind)?.scenes ?? 1);
const maxScenes = kind === 'chat' ? 1 : MAX_SCENES;
if (!Number.isInteger(scenes) || scenes < 1 || scenes > maxScenes) {
  throw new Error(`--scenes must be 1 to ${maxScenes} for a ${kind} film`);
}
const locale = values.locale ? shopLocaleSchema.parse(values.locale) : undefined;
const faces = values.face.map((f) => {
  const [name, file] = f.split('=');
  if (!name || !file) throw new Error(`--face must be Name=path, got "${f}"`);
  return { memberId: crypto.randomUUID(), displayName: name, file };
});

const inputText = await readFile(values.chat, 'utf8');
console.log(`Writing the script for ${faces.map((f) => f.displayName).join(', ')}...`);
const { script, costUsd: scriptCost } = await claudeScriptWriter()({
  inputText,
  style,
  cast: faces.map(({ memberId, displayName }) => ({ memberId, displayName })),
  kind,
  scenes,
  star: {
    displayName: values.star ?? null,
    inCast: faces.some((f) => f.displayName === values.star),
  },
  locale,
});
console.log(JSON.stringify(script, null, 2));

const videoCost = TAKE_COST_USD * scenes;
if (!values.yes) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(
    `Generate the video on fal for about $${videoCost.toFixed(2)}? [y/N] `,
  );
  rl.close();
  if (answer.trim().toLowerCase() !== 'y') process.exit(0);
}

const fal = createFalClient({ credentials: falKey });
const byId = new Map<string, (typeof faces)[number]>(faces.map((f) => [f.memberId, f]));
const referenceImageUrls = await Promise.all(
  script.cast.map(async (c) => {
    const face = byId.get(c.memberId)!;
    return fal.storage.upload(new Blob([await readFile(face.file)]));
  }),
);
console.log(`Generating ${scenes} take(s) (this takes a few minutes)...`);
const generate = falVideoGenerator(falKey);
const takes = await Promise.all(
  Array.from({ length: scenes }, async (_, scene) => {
    const take = await generate({
      prompt: buildVideoPrompt(script, style, { scene, scenes }),
      referenceImageUrls,
    });
    // Paid for, so printed at once: it isn't lost if another take or the render fails.
    console.log(`Take ${scene + 1}: ${take.videoUrl} (fal request ${take.requestId})`);
    return take;
  }),
);

const workDir = await mkdtemp(path.join(tmpdir(), 'make-video-'));
try {
  const files = takes.map((_, scene) => path.join(workDir, `take-${scene}.mp4`));
  await Promise.all(takes.map((take, scene) => downloadToFile(take.videoUrl, files[scene]!)));
  await renderFilm({
    takes: files,
    output: path.resolve(values.out),
    workDir,
    beats: script.beats,
    subtitleLanguage: script.subtitleLanguage,
    watermark: values.watermark,
  });
} finally {
  await rm(workDir, { recursive: true, force: true });
}
const total = takes.reduce((sum, take) => sum + take.costUsd, scriptCost);
console.log(`Saved ${values.out}. Cost about $${total.toFixed(2)}.`);
