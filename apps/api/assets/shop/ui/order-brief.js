// The form for one film: what happened, who it's about, who is in it, and the genre.

/** A choice you can tap: a radio or a checkbox dressed as a chip. */
function chip({ type, name, checked, disabled, label, onchange, dot }) {
  const input = h('input', { type, name, class: 'sr', checked, disabled, onchange });
  return h(
    'label',
    { class: 'chip' },
    input,
    h('span', {}, dot && h('i', { class: `dot ${dot}` }), h('bdi', {}, label)),
  );
}

function briefView(kind) {
  const d = draftOf(kind);
  const film = filmOf(kind);
  const id = `text-${kind}`;
  const error = h('p', { class: 'error', role: 'alert', id: `${id}-error` });
  const text = h('textarea', {
    id,
    rows: '5',
    maxlength: String(maxText),
    placeholder: t.brief.example[kind],
    dir: 'auto',
    'aria-describedby': `${id}-error`,
  });
  text.value = d.text;
  // An empty box takes the page's direction, so the example reads right.
  const direct = () => (text.value ? (text.dir = 'auto') : text.removeAttribute('dir'));
  direct();
  text.addEventListener('input', () => {
    d.text = text.value;
    direct();
    error.textContent = '';
    keepDrafts();
    paintWrite();
  });

  const prompts = t.brief.prompts[kind].map((start) =>
    h(
      'button',
      {
        type: 'button',
        class: 'prompt',
        onclick: () => {
          const before = text.value.trimEnd();
          text.value = (before ? `${before}\n` : '') + start;
          text.dispatchEvent(new Event('input'));
          text.focus();
          text.setSelectionRange(text.value.length, text.value.length);
        },
      },
      `${start.trim()}…`,
    ),
  );

  const people = h('div', { class: 'people' });
  let shown = null;
  function paintPeople() {
    draftOf(kind);
    const now = JSON.stringify([faces(), d.star, castOf(kind)]);
    if (now === shown) return;
    shown = now;
    const focused = [...people.querySelectorAll('input')].indexOf(document.activeElement);
    const choose = (patch) => {
      Object.assign(d, patch);
      error.textContent = '';
      keepDrafts();
      paintPeople();
    };
    const cast = castOf(kind);
    const everyone = faces();
    people.hidden = everyone.length === 0;
    const castPicker =
      everyone.length > 1 &&
      h(
        'fieldset',
        {},
        h(
          'legend',
          {},
          t.brief.cast,
          ' ',
          h('span', { class: 'muted' }, fill(t.brief.castNote, { max: maxCast })),
        ),
        everyone.map((m) =>
          chip({
            type: 'checkbox',
            checked: cast.includes(m.id),
            disabled: m.id === d.star,
            label: m.displayName,
            onchange: (e) => {
              if (e.target.checked && cast.length >= maxCast) {
                e.target.checked = false;
                error.textContent = fill(t.brief.castFull, { max: maxCast });
                return;
              }
              choose({
                cast: e.target.checked ? [...cast, m.id] : cast.filter((c) => c !== m.id),
              });
            },
          }),
        ),
      );
    people.replaceChildren(
      h(
        'fieldset',
        {},
        h('legend', {}, fill(t.brief.star[kind], view)),
        everyone.map((m) =>
          chip({
            type: 'radio',
            name: `star-${kind}`,
            checked: d.star === m.id,
            label: m.displayName,
            onchange: () => choose({ star: m.id }),
          }),
        ),
        !isBirthday &&
          chip({
            type: 'radio',
            name: `star-${kind}`,
            checked: d.star === null,
            label: t.brief.absent,
            onchange: () => choose({ star: null }),
          }),
        d.star === null && h('p', { class: 'muted small' }, t.brief.absentNote),
      ),
      castPicker || '',
    );
    if (focused >= 0) people.querySelectorAll('input')[focused]?.focus();
  }
  paintPeople();

  const notice =
    film?.status === 'failed' ? t.failed : film?.status === 'deleted' ? t.deleted : null;
  const el = h(
    'div',
    { class: 'brief' },
    notice &&
      h(
        'div',
        { class: 'notice' },
        h('b', {}, notice.title),
        h('p', { class: 'small' }, notice.text),
        film.status === 'failed' &&
          page.supportEmail &&
          h('a', { href: `mailto:${page.supportEmail}`, class: 'small ltr' }, page.supportEmail),
      ),
    h('label', { class: 'field', for: id }, t.brief.ask[kind]),
    text,
    h('div', { class: 'prompts' }, prompts),
    people,
    h(
      'fieldset',
      { class: 'genres' },
      h('legend', {}, t.brief.genre),
      Object.entries(t.brief.genres).map(([style, label]) =>
        chip({
          type: 'radio',
          name: `genre-${kind}`,
          checked: d.style === style,
          label,
          dot: style,
          onchange: () => {
            d.style = style;
            keepDrafts();
          },
        }),
      ),
    ),
    error,
    restarting.has(kind) &&
      h(
        'button',
        {
          type: 'button',
          class: 'btn quiet',
          onclick: () => {
            restarting.delete(kind);
            paint();
          },
        },
        t.script.restartBack,
      ),
  );
  return {
    el,
    update: paintPeople,
    fail(message) {
      error.textContent = message;
      const target = message === t.brief.needText ? text : people.querySelector('input') || text;
      target.focus({ preventScroll: true });
      error.scrollIntoView({ block: 'center' });
    },
  };
}
