// Puts the page together and keeps it current. A film's part is rebuilt only when the film itself
// changes, so a poll never touches what someone is typing.
const app = document.getElementById('app');
const status = document.getElementById('status');
const parts = {};
const sends = h('div');
const cast = view.inviteUrl ? castSection() : h('section');
const briefTitle = h('div', { class: 'section-head' });
const waiting = h('p', { class: 'muted' }, t.brief.waiting);
const filmsBox = h('section', { id: 'films' }, briefTitle);
const offline = h('p', { class: 'notice', role: 'status', hidden: true }, t.offline);

briefTitle.append(
  h('h2', {}, isBirthday ? fill(t.brief.titleBirthday, view) : t.brief.titleLeague),
  h('p', { class: 'muted' }, isBirthday ? t.brief.introBirthday : t.brief.introLeague),
  waiting,
);
for (const { kind, title } of kinds) {
  const body = h('div');
  const box = h('article', { class: 'film-part' }, kinds.length > 1 && h('h3', {}, title), body);
  parts[kind] = { body, key: null, view: null };
  filmsBox.append(box);
}

const writeError = h('p', { class: 'error', role: 'alert' });
const writeButton = h('button', { type: 'button', class: 'btn' });
const writePartial = h('p', { class: 'muted small' }, t.write.partial);
const writeBox = h(
  'section',
  { class: 'action' },
  h('p', { class: 'small' }, t.write.disclosure),
  h(
    'ul',
    { class: 'small' },
    t.write.providers.map(([name, gets]) => h('li', {}, h('b', {}, name), ` ${gets}`)),
  ),
  writeButton,
  writePartial,
  writeError,
);
const toWrite = () =>
  kinds.map((k) => k.kind).filter((k) => modeOf(k) === 'brief' && draftOf(k).text.trim());
function paintWrite() {
  const open = kinds.filter((k) => modeOf(k.kind) === 'brief').length;
  const n = toWrite().length;
  writeBox.hidden = open === 0;
  writePartial.hidden = n === 0 || n === open;
  if (!writeButton.disabled) {
    writeButton.textContent = n > 1 ? fill(t.write.many, { n }) : t.write.one;
  }
}
writeButton.addEventListener('click', () => {
  const open = kinds.map((k) => k.kind).filter((k) => modeOf(k) === 'brief');
  const films = toWrite();
  const stuck = films.find(missing) || (films.length === 0 && open[0]);
  if (stuck) return parts[stuck].view.fail(missing(stuck));
  act(writeButton, t.write.sending, writeError, async () => {
    await change('POST', '/scripts', {
      films: films.map((kind) => {
        const d = draftOf(kind);
        const castMemberIds = castOf(kind);
        return { kind, style: d.style, text: d.text.trim(), castMemberIds, starMemberId: d.star };
      }),
      aiConsentVersion: page.aiConsentVersion,
    });
    films.forEach((kind) => restarting.delete(kind));
  });
});

const filmError = h('p', { class: 'error', role: 'alert' });
const filmButton = h('button', { type: 'button', class: 'btn' });
const filmTitle = h('h2', { class: 'h3' });
const filmBox = h(
  'section',
  { class: 'action' },
  filmTitle,
  h('p', { class: 'small' }, t.film.warning),
  filmButton,
  filmError,
);
const scripted = () => view.films.filter((f) => f.status === 'script_ready');
filmButton.addEventListener('click', () => {
  // The order films every script it has, so one that is being replaced would go too.
  if (scripted().some((f) => restarting.has(f.kind))) {
    filmError.textContent = t.film.openEditor;
    return;
  }
  act(filmButton, t.film.starting, filmError, async () => {
    for (const f of scripted()) await parts[f.kind].view.save?.();
    await change('POST', '/film');
    app.scrollIntoView();
  });
});
function paintFilm() {
  const n = scripted().length;
  filmBox.hidden = n === 0 || scripted().every((f) => restarting.has(f.kind));
  if (filmButton.disabled) return;
  filmButton.textContent = n > 1 ? fill(t.film.many, { n }) : t.film.one;
  filmTitle.textContent = n > 1 ? t.film.titleMany : t.film.title;
}

function paintParts() {
  for (const { kind } of kinds) {
    const part = parts[kind];
    const film = filmOf(kind);
    const mode = modeOf(kind);
    const script = mode === 'script' ? JSON.stringify(film.script) + film.canRewrite : '';
    const key = [mode, film?.id, film?.status, script].join('|');
    if (key !== part.key) {
      const make = { brief: briefView, script: scriptView, ready: readyView }[mode] || waitView;
      part.key = key;
      part.view = make(kind);
      part.body.replaceChildren(part.view.el);
      if (mode === 'ready' && drafts.films[kind]) {
        delete drafts.films[kind];
        keepDrafts();
      }
    }
    part.view.update();
  }
}

function phase() {
  if (view.status !== 'paid') return view.status;
  const modes = kinds.map((k) => modeOf(k.kind));
  if (modes.includes('filming')) return 'filming';
  if (modes.includes('writing')) return 'writing';
  if (modes.includes('script')) return 'scripts';
  return modes.includes('ready') && !modes.includes('brief') ? 'ready' : 'casting';
}

let sendsShown = 0;
function paint() {
  if (closed) return;
  const now = phase();
  if (status.textContent !== t.sign[now]) status.textContent = t.sign[now];
  document.body.classList.toggle('busy', now === 'filming' || now === 'writing');
  if (view.status !== 'paid') return paintClosed();
  const modes = kinds.map((k) => modeOf(k.kind));
  const briefing = modes.includes('brief');
  cast.hidden = !briefing && !modes.includes('script');
  briefTitle.hidden = !briefing;
  waiting.hidden = faces().length > 0;
  // Once there is something to read or watch, it comes before the invitations.
  app.classList.toggle('started', view.films.length > 0);
  paintMembers();
  paintParts();
  paintWrite();
  paintFilm();
  paintLeave();
  const ready = view.watchUrl ? modes.filter((m) => m === 'ready').length : 0;
  if (ready !== sendsShown) sends.replaceChildren(...(ready ? [sendSection()] : []));
  sendsShown = ready;
}
