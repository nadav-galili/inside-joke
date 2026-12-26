// Refund, delete, and the states with nothing left to run. Then the page starts.
let closed = false;

/** A button that asks once more, in the page, before it does something final. */
function confirmBox(open, texts, yes, no, busy, work) {
  const error = h('p', { class: 'error', role: 'alert' });
  const go = h('button', { type: 'button', class: 'btn danger' }, yes);
  const back = h('button', { type: 'button', class: 'btn quiet' }, no);
  const opener = h('button', { type: 'button', class: 'btn quiet' }, open);
  const panel = h(
    'div',
    { class: 'confirm', hidden: true },
    texts.map((text) => h('p', {}, text)),
    h('div', { class: 'pair' }, go, back),
    error,
  );
  const show = (on) => {
    panel.hidden = !on;
    opener.hidden = on;
    (on ? back : opener).focus();
  };
  opener.addEventListener('click', () => show(true));
  back.addEventListener('click', () => show(false));
  go.addEventListener('click', () => act(go, busy, error, work));
  return { el: h('div', { class: 'leave-item' }, opener, panel), panel };
}

const refund = confirmBox(
  t.leave.refund,
  [fill(t.leave.refundText, { price })],
  t.leave.refundYes,
  t.leave.refundNo,
  t.leave.refunding,
  () => change('POST', '/refund'),
);
const deleteWarning = h('span', {}, ` ${t.leave.deleteUnrefunded}`);
const remove = confirmBox(
  t.leave.delete,
  [t.leave.deleteText],
  t.leave.deleteYes,
  t.leave.deleteNo,
  t.leave.deleting,
  async () => {
    await change('DELETE', '');
    gone(t.gone.text);
  },
);
remove.panel.firstChild.append(deleteWarning);
const noRefund = h('p', { class: 'muted small' }, t.leave.noRefund);
const leave = h(
  'section',
  { class: 'leave' },
  h('h2', { class: 'h3' }, t.leave.title),
  refund.el,
  noRefund,
  remove.el,
  page.supportEmail &&
    h(
      'p',
      { class: 'small' },
      `${t.leave.support} `,
      h('a', { href: `mailto:${page.supportEmail}`, class: 'ltr' }, page.supportEmail),
    ),
);
function paintLeave() {
  refund.el.hidden = !view.canRefund;
  noRefund.hidden = view.canRefund || view.status !== 'paid';
  deleteWarning.hidden = !view.canRefund;
}

function gone(text) {
  closed = true;
  clearTimeout(timer);
  dropDrafts();
  status.textContent = t.gone.title;
  document.body.classList.remove('busy');
  app.replaceChildren(h('section', {}, h('h2', {}, t.gone.title), h('p', {}, text)));
}

let closedShown = null;
function paintClosed() {
  if (closedShown === view.status) return;
  closedShown = view.status;
  const words = t[view.status];
  if (view.status === 'refunded') dropDrafts();
  const text = view.status === 'refunded' && view.test ? words.textTest : words.text;
  paintLeave();
  app.replaceChildren(
    h('section', {}, h('h2', {}, words.title), h('p', {}, fill(text, { price }))),
    ...(view.status === 'refunded' ? [leave] : []),
  );
}

let timer;
const moving = () =>
  view.status === 'pending' ||
  view.films.some((f) => ['draft', 'paid', 'generating'].includes(f.status));
async function poll() {
  clearTimeout(timer);
  if (closed) return;
  const started = changes;
  try {
    const next = await api('GET', orderPath);
    offline.hidden = true;
    if (started === changes && !closed) {
      const reopened = view.status === 'pending' && next.status === 'paid';
      view = next;
      if (reopened) return location.reload();
      paint();
    }
  } catch (e) {
    if (e.message === 'not_found') return gone(t.gone.notFound);
    offline.hidden = e.message !== 'network';
  }
  schedule();
}
function schedule() {
  clearTimeout(timer);
  if (!document.hidden && !closed) timer = setTimeout(poll, moving() ? 4000 : 20000);
}
document.addEventListener('visibilitychange', () =>
  document.hidden ? clearTimeout(timer) : poll(),
);

if (view.status === 'paid') {
  app.replaceChildren(offline, sends, keepSection(), cast, filmsBox, writeBox, filmBox, leave);
}
paint();
schedule();
