import { MAX_SCENES } from '@insidejoke/shared';

/**
 * How a film of several takes keeps one look. Every take is filmed without seeing the others, so
 * each prompt has to carry the wardrobe and its own place. `Script` has one `setting` and one
 * `direction` per person, so both are written into those: the clothes open the direction, and the
 * places follow the film's look as labelled lines, which `settingOfTake` picks apart again. The
 * API never lets a buyer edit either field, so the labels can't be broken from outside.
 */

const oneLine = (text: string) => text.trim().replace(/\s+/g, ' ');
const label = (scene: number) => `Take ${scene + 1}: `;

export const directionWithWardrobe = (direction: string, wardrobe: string) =>
  `Always wears ${oneLine(wardrobe).replace(/\.$/, '')}. ${oneLine(direction)}`.trim();

export const joinSettings = (look: string, takes: string[]) =>
  [oneLine(look), ...takes.map((place, i) => `${label(i)}${oneLine(place)}`)].join('\n');

/** The film's look plus the place of this take only. A setting without labels is used whole. */
export function settingOfTake(setting: string, scene: number): string {
  const lines = setting.split('\n');
  const own = lines.find((l) => l.startsWith(label(scene)));
  if (!own) return setting;
  const labels = Array.from({ length: MAX_SCENES }, (_, i) => label(i));
  const look = lines.filter((l) => !labels.some((prefix) => l.startsWith(prefix)));
  return [...look, own.slice(label(scene).length)].join(' ');
}
