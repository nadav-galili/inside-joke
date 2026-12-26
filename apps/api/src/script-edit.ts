import type { Script } from '@insidejoke/shared';

/** The edits a user may make to a script: words only, never the cast or the timing. */
function sameShape(a: Script, b: Script): boolean {
  const castIds = (s: Script) =>
    s.cast
      .map((c) => c.memberId)
      .sort()
      .join();
  const timing = (s: Script) => s.beats.map((x) => `${x.fromSecond}-${x.toSecond}`).join();
  return castIds(a) === castIds(b) && timing(a) === timing(b);
}

/**
 * The stored script with an edit's words in it, or null when the edit changes more than words.
 * Only the spoken lines and subtitles change. The scene, cast directions and actions stay as the
 * writer wrote them, so an edit can't slip new instructions into the video prompt.
 */
export function applyWordEdits(stored: Script, edited: Script): Script | null {
  if (!sameShape(stored, edited)) return null;
  return {
    ...stored,
    beats: stored.beats.map((b, i) => ({
      ...b,
      line: edited.beats[i]!.line,
      subtitle: edited.beats[i]!.subtitle,
    })),
  };
}
