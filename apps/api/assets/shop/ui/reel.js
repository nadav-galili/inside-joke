// Sample films: one plays at a time, the next follows it, and nothing plays off screen.
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let withSound = false;
const reels = [...document.querySelectorAll('[data-reel]')].map((root) => {
  const films = [...root.querySelectorAll('[data-film]')];
  const reel = { active: 0, visible: false, stopped: calm };
  const video = (i) => films[i].querySelector('video');

  const paint = () =>
    films.forEach((film, i) => {
      const playing = !video(i).paused;
      const play = film.querySelector('.play');
      film.classList.toggle('playing', playing);
      play.setAttribute('aria-label', playing ? play.dataset.pause : play.dataset.play);
      const sound = film.querySelector('.sound');
      sound.setAttribute('aria-pressed', String(withSound && !video(i).muted));
      if (root.hasAttribute('data-swap')) film.classList.toggle('lead', i === reel.active);
    });
  reel.paint = paint;

  reel.play = async (i) => {
    films.forEach((_, j) => j !== i && video(j).pause());
    reel.active = i;
    const v = video(i);
    v.muted = !withSound;
    try {
      await v.play();
    } catch (e) {
      // The browser won't start this one with sound by itself.
      if (e.name === 'NotAllowedError' && !v.muted) {
        withSound = false;
        v.muted = true;
        await v.play().catch(() => {});
      }
    }
    paint();
  };
  reel.pause = () => films.forEach((_, i) => video(i).pause());

  films.forEach((film, i) => {
    const v = video(i);
    v.addEventListener('play', paint);
    v.addEventListener('pause', paint);
    v.addEventListener('ended', () => {
      if (!reel.visible) return;
      const next = (i + 1) % films.length;
      video(next).currentTime = 0;
      reel.play(next);
    });
    film.querySelector('.play').addEventListener('click', () => {
      reel.stopped = !v.paused;
      if (reel.stopped) return v.pause();
      reels.forEach((other) => other !== reel && other.pause());
      reel.play(i);
    });
    film.querySelector('.sound').addEventListener('click', () => {
      withSound = !(withSound && !v.muted);
      reel.stopped = false;
      if (withSound) {
        reels.forEach((other) => other !== reel && other.pause());
        v.currentTime = 0;
      }
      reel.play(i);
    });
  });

  new IntersectionObserver(
    ([entry]) => {
      reel.visible = entry.isIntersecting;
      if (!reel.visible) reel.pause();
      else if (!reel.stopped) reel.play(reel.active);
    },
    { threshold: 0.3 },
  ).observe(root);
  return reel;
});
document.addEventListener('visibilitychange', () => {
  for (const reel of reels) {
    if (document.hidden) reel.pause();
    else if (reel.visible && !reel.stopped) reel.play(reel.active);
  }
});

// `?from=` says which post or message brought someone; it follows them to the order.
const from = new URLSearchParams(location.search).get('from');
if (from) {
  for (const a of document.querySelectorAll('a[data-keep-from]')) {
    const url = new URL(a.href);
    url.searchParams.set('from', from);
    a.href = url;
  }
}
