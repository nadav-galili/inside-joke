// The invite page: a selfie, three agreements, done. The photo is shrunk to a JPEG here, which also
// drops its location data, so the original never leaves the phone.
const $ = (id) => document.getElementById(id);
const pickers = [$('camera'), $('library')];
let jpeg = null;

/** Phones save photos in formats some browsers can't read; one that can't be drawn can't be sent. */
async function drawable(file) {
  try {
    return await createImageBitmap(file);
  } catch {
    const image = new Image();
    image.src = URL.createObjectURL(file);
    await image.decode();
    return image;
  }
}
async function toJpeg(file) {
  const picture = await drawable(file);
  const [width, height] = [picture.width, picture.height];
  const scale = Math.min(1, 1024 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob) throw new Error('empty picture');
  return blob;
}

const say = (code) => ($('err').textContent = code ? page.errors[code] || page.errors.other : '');

for (const input of pickers) {
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    say('');
    $('go').disabled = true;
    try {
      jpeg = await toJpeg(file);
      $('preview').src = URL.createObjectURL(jpeg);
      $('preview').hidden = false;
      $('hint').hidden = true;
    } catch {
      jpeg = null;
      $('preview').hidden = true;
      $('hint').hidden = false;
      say('bad_photo');
    }
    // So the same file can be chosen again after an error.
    input.value = '';
    $('go').disabled = false;
  });
}

$('f').addEventListener('input', (e) => e.target.type !== 'file' && say(''));

$('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('go').disabled) return;
  say('');
  const displayName = $('name').value.trim();
  if (!displayName) return (say('name'), $('name').focus());
  if (!jpeg) return (say('photo'), $('camera').focus());
  const unticked = ['face', 'ai', 'adult'].find((id) => !$(id).checked);
  if (unticked) return (say('boxes'), $(unticked).focus());
  const label = $('go').textContent;
  $('go').disabled = true;
  $('go').textContent = page.going;
  try {
    const path = `/join/${encodeURIComponent(page.code)}`;
    const target = await api('POST', `${path}/upload-url`);
    const put = await fetch(target.uploadUrl, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body: jpeg,
    });
    if (!put.ok) throw new Error('upload');
    const { manageUrl } = await api('POST', path, {
      displayName,
      key: target.key,
      consentTextVersion: page.consentTextVersion,
      aiConsentVersion: page.aiConsentVersion,
      adult: true,
    });
    $('manage').href = manageUrl;
    $('manage').textContent = manageUrl;
    $('copy').addEventListener('click', () => copyFrom($('copy'), manageUrl, page.copied));
    $('f').hidden = true;
    for (const el of document.querySelectorAll('.before')) el.hidden = true;
    $('done').hidden = false;
    $('done').focus();
    scrollTo(0, 0);
  } catch (err) {
    say(err.message);
    $('go').disabled = false;
    $('go').textContent = label;
  }
});
