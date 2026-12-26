// The script on paper: every spoken line and subtitle can be changed until it is filmed.
function scriptView(kind) {
  const film = filmOf(kind);
  const script = film.script;
  const mine = (drafts.scripts[film.id] ||= {});
  const names = Object.fromEntries(film.cast.map((c) => [c.memberId, c.displayName]));
  const who = Object.fromEntries(script.cast.map((c) => [c.role, names[c.memberId]]));
  const error = h('p', { class: 'error', role: 'alert' });
  const saveButton = h('button', { type: 'button', class: 'btn quiet ink' }, t.script.save);

  const isDirty = () =>
    script.beats.some((b, i) =>
      ['line', 'subtitle'].some((k) => mine[i]?.[k] !== undefined && mine[i][k] !== b[k]),
    );
  const paintSave = () => (saveButton.hidden = !isDirty());

  async function save() {
    if (!isDirty()) return;
    const beats = script.beats.map((b, i) => ({ ...b, ...mine[i] }));
    await change('PUT', `/films/${film.id}/script`, { script: { ...script, beats } });
    delete drafts.scripts[film.id];
    keepDrafts();
  }
  saveButton.addEventListener('click', () => act(saveButton, t.script.saving, error, save));

  /** `keys` are changed together: an English film's subtitle is the line itself. */
  function lineField(beat, i, keys, label, lang) {
    const area = h('textarea', { rows: '1', maxlength: '200', 'aria-label': label });
    area.dir = lang === 'en' ? 'ltr' : 'auto';
    area.value = mine[i]?.[keys[0]] ?? beat[keys[0]];
    const grow = () => {
      area.style.height = 'auto';
      area.style.height = `${area.scrollHeight + 2}px`;
    };
    area.addEventListener('input', () => {
      mine[i] ||= {};
      for (const key of keys) mine[i][key] = area.value.replace(/\n/g, ' ');
      grow();
      keepDrafts();
      paintSave();
    });
    requestAnimationFrame(grow);
    return area;
  }

  const blocks = [];
  let scene = 0;
  let last = Infinity;
  script.beats.forEach((beat, i) => {
    // Takes are 15 seconds each, whether the clock runs on or starts over.
    const starts = beat.fromSecond < last || beat.fromSecond >= scene * 15;
    if (film.scenes > 1 && starts && scene < film.scenes) {
      scene++;
      blocks.push(h('h4', {}, fill(t.script.scene, { n: scene })));
    }
    last = beat.fromSecond;
    blocks.push(h('p', { class: 'action', dir: 'auto' }, beat.action));
    if (!beat.line && !beat.subtitle) return;
    const role = beat.speakerRole;
    const speaker = role
      ? h('bdi', {}, who[role] ? `${role} (${who[role]})` : role)
      : t.script.voice;
    const says = fill(t.script.says, { role: role || t.script.voice });
    const same = beat.line === beat.subtitle;
    blocks.push(
      h(
        'div',
        { class: 'speech' },
        h('p', { class: 'speaker' }, speaker),
        same
          ? lineField(beat, i, ['line', 'subtitle'], says, script.subtitleLanguage)
          : [
              beat.line && [
                h('span', { class: 'key' }, t.script.spoken),
                lineField(beat, i, ['line'], `${says}. ${t.script.spoken}`, 'en'),
              ],
              beat.subtitle && [
                h('span', { class: 'key' }, t.script.subtitle),
                lineField(beat, i, ['subtitle'], `${says}. ${t.script.subtitle}`),
              ],
            ],
      ),
    );
  });

  const rewrite = h('button', { type: 'button', class: 'btn quiet' }, t.script.rewrite);
  rewrite.addEventListener('click', () =>
    act(rewrite, t.write.sending, error, () => change('POST', `/films/${film.id}/rewrite`)),
  );
  const restart = h('button', { type: 'button', class: 'btn quiet' }, t.script.restart);
  restart.addEventListener('click', () => {
    restarting.add(kind);
    paint();
    document.getElementById(`text-${kind}`)?.focus();
  });
  paintSave();

  const el = h(
    'div',
    {},
    h(
      'div',
      { class: 'paper' },
      h('p', { class: 'script-title', dir: 'auto' }, script.title),
      h(
        'p',
        { class: 'cast-line' },
        `${t.script.starring} `,
        film.cast.map((c, i) => [i > 0 && ', ', h('bdi', {}, c.displayName)]),
      ),
      blocks,
      saveButton,
    ),
    h('p', { class: 'muted small' }, t.script.edit),
    error,
    film.canRewrite
      ? h('div', { class: 'pair' }, rewrite, restart)
      : [h('p', { class: 'muted small' }, t.script.noRewrite), restart],
  );
  return { el, update() {}, save, isDirty };
}
