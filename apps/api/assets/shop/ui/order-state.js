// What the buyer has typed and where each film stands. Drafts live in this browser only.
const { token, t, kinds, maxCast, maxText, price } = page;
let view = page.view;

const draftKey = `insidejoke:${token}`;
const drafts = (() => {
  try {
    return JSON.parse(localStorage.getItem(draftKey)) || {};
  } catch {
    return {};
  }
})();
drafts.films ||= {};
drafts.scripts ||= {};
function keepDrafts() {
  try {
    localStorage.setItem(draftKey, JSON.stringify(drafts));
  } catch {
    // Private windows can refuse; the text is still on the page.
  }
}
function dropDrafts() {
  try {
    localStorage.removeItem(draftKey);
  } catch {
    // Nothing was stored.
  }
}

/** Films whose script is being thrown away for new text. */
const restarting = new Set();

const filmOf = (kind) => view.films.find((f) => f.kind === kind);
const faces = () => view.members.filter((m) => m.hasFace);

function modeOf(kind) {
  const film = filmOf(kind);
  if (!film || film.status === 'failed' || film.status === 'deleted') return 'brief';
  if (film.status === 'draft') return 'writing';
  if (film.status === 'script_ready') return restarting.has(kind) ? 'brief' : 'script';
  if (film.status === 'ready') return 'ready';
  return 'filming';
}

/** The draft of one film, with choices that still hold: people come and go. */
function draftOf(kind) {
  const d = (drafts.films[kind] ||= {
    text: '',
    style: kinds.find((k) => k.kind === kind).style,
    star: undefined,
    cast: null,
  });
  const here = faces().map((m) => m.id);
  if (d.star && !here.includes(d.star)) d.star = undefined;
  if (d.star === undefined && kind === 'birthday') {
    const same = (m) => m.displayName.trim().toLowerCase() === view.name.trim().toLowerCase();
    d.star = faces().find(same)?.id;
  }
  if (d.cast) d.cast = d.cast.filter((id) => here.includes(id));
  return d;
}

/** Everyone with a selfie, up to the limit, until the buyer chooses. The star is always in. */
function castOf(kind) {
  const d = draftOf(kind);
  const chosen = d.cast ?? faces().map((m) => m.id);
  const rest = chosen.filter((id) => id !== d.star);
  return (d.star ? [d.star, ...rest] : rest).slice(0, maxCast);
}

/** What stops this film's script from being written, or null. */
function missing(kind) {
  const d = draftOf(kind);
  if (!d.text.trim()) return t.brief.needText;
  if (faces().length === 0) return t.brief.needFaces;
  if (d.star === undefined) {
    return kind === 'birthday' ? fill(t.brief.needStarSelfie, view) : t.brief.needStar;
  }
  if (castOf(kind).length === 0) return t.brief.needCast;
  return null;
}

const errorText = (e) => t.errors[e.message] || t.errors.internal;

/** Runs one change with its button busy, and puts a failure in words beside it. */
async function act(button, busyLabel, errorBox, work) {
  if (button.disabled) return;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = busyLabel;
  errorBox.textContent = '';
  try {
    await work();
  } catch (e) {
    if (e.message === 'not_found') return gone(t.gone.notFound);
    errorBox.textContent = errorText(e);
  } finally {
    button.disabled = false;
    button.textContent = label;
    paint();
    // A change may have set the worker going, which is worth looking at sooner.
    schedule();
  }
}

const orderPath = `/shop/api/orders/${encodeURIComponent(token)}`;
/** Counts changes, so a poll that started before one can't put the old order back. */
let changes = 0;
async function change(method, path, body) {
  changes++;
  const next = await api(method, orderPath + path, body);
  changes++;
  if (next.films) view = next;
  return next;
}
