// The page everyone watches the films on.
const share = document.getElementById('share');
share?.addEventListener('click', () => {
  if (navigator.share) shareText({ title: document.title, url: location.href });
  else copyFrom(share, location.href, page.copied);
});
const videos = [...document.querySelectorAll('.show video')];
for (const video of videos) {
  const box = video.closest('.show');
  const start = box.querySelector('.play');
  start.addEventListener('click', () => video.play());
  video.addEventListener('play', () => {
    start.hidden = true;
    video.controls = true;
    videos.forEach((other) => other !== video && other.pause());
  });
  // The links are short-lived; a page left open needs fresh ones.
  video.addEventListener('error', () => {
    start.hidden = true;
    box.querySelector('.stale').hidden = false;
  });
}
for (const b of document.querySelectorAll('.stale button')) {
  b.addEventListener('click', () => location.reload());
}
