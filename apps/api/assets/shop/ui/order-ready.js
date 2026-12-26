// A film in the making, and a film that is done.
function waitView(kind) {
  const film = filmOf(kind);
  const words =
    film.status === 'draft' ? t.script.writing : t.progress[film.status] || t.progress.paid;
  return {
    el: h(
      'div',
      { class: 'wait' },
      h(
        'div',
        { class: 'bulbs', 'aria-hidden': 'true' },
        Array.from({ length: 9 }, () => h('i')),
      ),
      h('p', {}, h('b', {}, words)),
      film.status !== 'draft' && h('p', { class: 'muted small' }, t.progress.wait),
    ),
    update() {},
  };
}

function readyView(kind) {
  const film = filmOf(kind);
  const title = film.title || t.ready.untitled;
  const video = h('video', {
    controls: true,
    playsInline: true,
    preload: 'metadata',
    'aria-label': title,
    src: `${film.playUrl}#t=0.1`,
  });
  const download = h(
    'a',
    { class: 'btn quiet', href: film.downloadUrl || film.playUrl },
    t.ready.download,
  );
  const stale = h(
    'div',
    { class: 'stale', hidden: true },
    h('p', {}, t.ready.stale),
    h(
      'button',
      {
        type: 'button',
        class: 'btn quiet',
        onclick: async () => {
          await poll();
          video.src = filmOf(kind)?.playUrl || '';
          stale.hidden = true;
        },
      },
      t.ready.reload,
    ),
  );
  video.addEventListener('error', () => (stale.hidden = false));
  return {
    el: h(
      'div',
      { class: 'done-film' },
      h('div', { class: 'screen' }, video, stale),
      h('p', { class: 'film-title', dir: 'auto' }, title),
      download,
    ),
    // Fresh links arrive with every poll. The playing video keeps the one it has.
    update() {
      const now = filmOf(kind);
      download.href = now.downloadUrl || now.playUrl;
    },
  };
}

function sendSection() {
  const ready = view.films.filter((f) => f.status === 'ready').length;
  const text = fill(
    isBirthday ? t.ready.messageBirthday : t.ready.messageLeague,
    { name: view.name, url: view.watchUrl },
    false,
  );
  return h(
    'section',
    { class: 'send-all' },
    h('h2', {}, ready > 1 ? t.ready.sendMany : t.ready.send),
    h('p', { class: 'muted' }, t.ready.text),
    messageBox(text, { loud: true }),
    h(
      'a',
      { class: 'btn quiet', href: view.watchUrl, target: '_blank', rel: 'noopener' },
      t.ready.open,
    ),
  );
}
