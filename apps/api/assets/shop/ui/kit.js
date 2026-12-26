// Shared by every shop script. The files of a page are joined into one inline module, in order.
const page = JSON.parse(document.getElementById('page-data')?.textContent || '{}');

/** Builds an element. Text only ever goes in as text nodes: names and scripts are user text. */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el && typeof value !== 'string') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

/** Fills in `{name}`. A Hebrew prefix letter gets a hyphen before a name in Latin letters. */
function fill(text, values = {}, isolate = true) {
  return text.replace(/([א-ת]?)\{(\w+)\}/g, (_, before, key) => {
    const value = String(values[key] ?? '');
    const named = key === 'name' || key === 'role';
    const hyphen = before && named && !/^[\u0590-\u05ff]/.test(value) ? '-' : '';
    return before + hyphen + (named && isolate ? `\u2068${value}\u2069` : value);
  });
}

/** Resolves to the body, or throws an Error whose message is the API's error code. */
async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('network');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || (res.status === 429 ? 'rate_limited' : 'internal'));
  return json;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // In-app browsers often refuse the clipboard API but still allow this.
    const area = h('textarea', { class: 'sr', readonly: true });
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

/** Copies, and says so on the button itself for a moment. */
async function copyFrom(button, text, copied) {
  const label = button.querySelector('[data-label]') || button;
  const before = button.dataset.before || label.textContent;
  button.dataset.before = before;
  await copyText(text);
  label.textContent = copied;
  clearTimeout(button.timer);
  button.timer = setTimeout(() => (label.textContent = before), 2000);
}

const whatsappUrl = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;

/** Opens the phone's share sheet. Closing it isn't an error. */
const shareText = (data) => navigator.share(data).catch(() => {});
