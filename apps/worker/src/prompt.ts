import type { Script, VideoStyle } from '@insidejoke/shared';
import { settingOfTake } from './continuity.ts';
import { STYLE_DIRECTIONS } from './styles.ts';
import { beatsOfTake } from './takes.ts';

/**
 * The video model prompt for one take. Reference images are attached in `script.cast` order, so
 * cast member N is "Image N". The model is told to keep every face from its image and to draw no
 * text, because subtitles are burned in afterwards in the chat's own language.
 *
 * In a film of several takes the model never sees the others, so each prompt stands alone: the
 * whole look and wardrobe, but only its own place and beats, timed from 0.
 */
export function buildVideoPrompt(
  script: Script,
  style: VideoStyle,
  { scene = 0, scenes = 1 }: { scene?: number; scenes?: number } = {},
): string {
  const single = scenes === 1;
  const ownBeats = single ? script.beats : beatsOfTake(script.beats, scene);
  if (ownBeats.length === 0) throw new Error(`the script has no beats for take ${scene}`);
  const cast = script.cast
    .map((c, i) => `${c.role} is the person in Image ${i + 1}. ${c.direction}`.trim())
    .join('\n');
  const beats = ownBeats
    .map((b) => {
      const speaker = b.speakerRole ?? 'An off-screen narrator';
      const said = b.line ? ` ${speaker} says: "${b.line}"` : '';
      return `${b.fromSecond}-${b.toSecond}s: ${b.action}${said}`;
    })
    .join('\n');
  return [
    STYLE_DIRECTIONS[style],
    `Setting: ${single ? script.setting : settingOfTake(script.setting, scene)}`,
    `Characters (keep each face exactly as in its reference image):\n${cast}`,
    'Only these characters are seen up close. Nobody else is a featured person on screen.',
    ...(single
      ? []
      : [
          'Clothes are exactly as described above, not as in the reference images, and stay the same from the first second to the last.',
        ]),
    `Timeline:\n${beats}`,
    'English dialogue. No subtitles, no captions, no on-screen text.',
  ].join('\n\n');
}
