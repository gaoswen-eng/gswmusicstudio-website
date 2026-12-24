// Track previews: one audio element, one track at a time.
const audio = new Audio();
let current = null;
const stop = () => { if (current) current.setAttribute('aria-pressed', 'false'); current = null; };
audio.addEventListener('ended', stop);
audio.addEventListener('error', stop);
document.addEventListener('click', (ev) => {
  const btn = ev.target.closest('.preview');
  if (btn) {
    if (current === btn) { audio.pause(); stop(); return; }
    stop();
    audio.src = btn.dataset.src;
    audio.play().catch(() => { if (current === btn) stop(); });
    current = btn;
    btn.setAttribute('aria-pressed', 'true');
    return;
  }
  // YouTube: load the player only after a click.
  const yt = ev.target.closest('.video-frame[data-yt]');
  if (yt) {
    audio.pause(); stop();
    const f = document.createElement('iframe');
    f.src = `https://www.youtube-nocookie.com/embed/${yt.dataset.yt}?autoplay=1&rel=0`;
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.title = yt.getAttribute('aria-label');
    f.className = 'video-frame';
    yt.replaceWith(f);
    return;
  }
  // Spotify: same.
  const sp = ev.target.closest('.embed[data-spotify] button');
  if (sp) {
    audio.pause(); stop();
    const box = sp.closest('.embed');
    const f = document.createElement('iframe');
    f.src = `https://open.spotify.com/embed/album/${box.dataset.spotify}`;
    f.allow = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';
    f.title = 'Spotify';
    f.height = 352;
    box.replaceChildren(f);
  }
});
