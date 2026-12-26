// Saving the link, inviting people, and the list of who is in.
const isBirthday = view.product === 'birthday_film';

function copyButton(label, text, quiet = true) {
  const b = h('button', { type: 'button', class: quiet ? 'btn quiet' : 'btn' }, label);
  b.addEventListener('click', () => copyFrom(b, text, t.copied));
  return b;
}

/** A ready-written message with the ways to send it. */
function messageBox(text, { loud = false } = {}) {
  return h(
    'div',
    { class: 'send' },
    h('p', { class: 'bubble', dir: 'auto' }, text),
    h(
      'a',
      {
        class: loud ? 'btn' : 'btn quiet',
        href: whatsappUrl(text),
        target: '_blank',
        rel: 'noopener',
      },
      t.cast.whatsapp,
    ),
    h(
      'div',
      { class: 'pair' },
      copyButton(t.cast.copyMessage, text),
      navigator.share &&
        h(
          'button',
          { type: 'button', class: 'btn quiet', onclick: () => shareText({ text }) },
          t.cast.share,
        ),
    ),
  );
}

function keepSection() {
  return h(
    'section',
    { class: 'keep' },
    h('h2', { class: 'h3' }, t.keep.title),
    h('p', { class: 'muted small' }, t.keep.text),
    copyButton(t.keep.copy, location.origin + location.pathname),
  );
}

const memberList = h('ul', { class: 'members' });
let membersShown = null;
function paintMembers() {
  const now = JSON.stringify(view.members);
  if (now === membersShown) return;
  membersShown = now;
  if (view.members.length === 0) {
    memberList.replaceChildren(
      h('li', { class: 'muted' }, isBirthday ? fill(t.cast.nobodyBirthday, view) : t.cast.nobody),
    );
    return;
  }
  memberList.replaceChildren(
    ...view.members.map((m) =>
      h(
        'li',
        { class: m.hasFace ? 'in' : 'out' },
        h('bdi', {}, m.displayName),
        !m.hasFace && h('span', { class: 'muted small' }, ` ${t.cast.left}`),
      ),
    ),
  );
}

function castSection() {
  const url = view.inviteUrl;
  const message = (text) => fill(text, { name: view.name, url }, false);
  return h(
    'section',
    { id: 'cast' },
    h('h2', {}, t.cast.title),
    h('p', { class: 'muted' }, isBirthday ? t.cast.textBirthday : t.cast.textLeague),
    messageBox(message(isBirthday ? t.cast.messageBirthday : t.cast.messageLeague), { loud: true }),
    isBirthday && [
      h('h3', {}, fill(t.cast.starTitle, view)),
      h('p', { class: 'muted' }, t.cast.starText),
      messageBox(message(t.cast.messageStar)),
    ],
    h('h3', {}, t.cast.inTitle),
    memberList,
    h('a', { class: 'btn quiet', href: url, target: '_blank', rel: 'noopener' }, t.cast.mine),
  );
}
