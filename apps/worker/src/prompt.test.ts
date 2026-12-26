import { describe, expect, it } from 'vitest';
import { buildVideoPrompt } from './prompt.ts';
import { directionWithWardrobe, joinSettings } from './continuity.ts';
import { sampleScript } from './test/fixtures.ts';
import { sampleFilm } from './test/orders.ts';

const cast = [{ id: crypto.randomUUID() }, { id: crypto.randomUUID() }];

describe('buildVideoPrompt', () => {
  it('maps each cast role to its image in order and asks for no on-screen text', () => {
    const prompt = buildVideoPrompt(sampleScript(cast), 'telenovela');
    expect(prompt).toContain('THE GAMBLER is the person in Image 1.');
    expect(prompt).toContain('THE RIVAL is the person in Image 2.');
    expect(prompt).toContain('5-10s: THE RIVAL gasps. THE RIVAL says: "With seven-two?!"');
    expect(prompt).toContain('No subtitles, no captions, no on-screen text.');
    expect(prompt).toContain('telenovela');
  });

  it('gives a line with no speaker to an off-screen narrator', () => {
    const script = sampleScript(cast);
    script.beats[0] = { ...script.beats[0]!, speakerRole: null, line: 'And he takes it again!' };
    expect(buildVideoPrompt(script, 'sports_commentary')).toContain(
      'An off-screen narrator says: "And he takes it again!"',
    );
  });

  it('gives each take of a film its own place and beats, timed from 0, and the same clothes', () => {
    const script = sampleFilm(cast, 3);
    script.setting = joinSettings('Warm  candlelight.', ['A kitchen.', 'A roof.', 'A garden.']);
    script.cast[0]!.direction = directionWithWardrobe('Bows slowly.', 'a red velvet cape.');
    const prompts = [0, 1, 2].map((scene) =>
      buildVideoPrompt(script, 'telenovela', { scene, scenes: 3 }),
    );
    expect(prompts[1]).toContain('Setting: Warm candlelight. A roof.');
    expect(prompts[1]).not.toMatch(/kitchen|garden|Take 2:/);
    expect(prompts[1]).toContain('0-5s: THE GAMBLER pushes all in. (take 2)');
    expect(prompts[1]).toContain('10-15s:');
    expect(prompts[1]).not.toMatch(/\(take [13]\)|15-20s/);
    for (const prompt of prompts) {
      expect(prompt).toContain(
        'THE GAMBLER is the person in Image 1. Always wears a red velvet cape. Bows slowly.',
      );
      expect(prompt).toContain('not as in the reference images');
    }
  });

  it('uses a setting without labels whole', () => {
    const prompt = buildVideoPrompt(sampleFilm(cast, 2), 'telenovela', { scene: 1, scenes: 2 });
    expect(prompt).toContain('Setting: A smoky poker table at night');
  });
});
