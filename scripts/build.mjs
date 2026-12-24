// Turns data/ + content/ into the finished website in dist/.
import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = async (p) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8'));
const cfg = await read('site.config.json');
const T = await read('content/i18n.json');
const blurbs = await read('content/releases.json');
// Releases announced by hand in content/upcoming.json show up before the stores have them.
// Once the same slug arrives from the stores (data/releases.json), the store data takes over.
const fetched = await read('data/releases.json');
const announced = await read('content/upcoming.json').catch(() => []);
const releases = [...fetched, ...announced.filter((u) => !fetched.some((r) => r.slug === u.slug))].sort((a, b) => b.date.localeCompare(a.date));
// Lyrics: one file per album in content/lyrics/, matched to tracks by title
// (the stores may change the track order or leave a song out).
const lyrics = {};
for (const file of await fs.readdir(path.join(root, 'content/lyrics')).catch(() => [])) {
  if (file.endsWith('.json')) lyrics[file.replace('.json', '')] = await read(`content/lyrics/${file}`);
}
const videos = (await read('data/videos.json')).filter((v) => !(cfg.hiddenVideos || []).includes(v.id));
const LANGS = ['en', 'fr', 'zh'];
const HTML_LANG = { en: 'en', fr: 'fr', zh: 'zh-Hans' };
const WORLDS = ['helene', 'gentle', 'songbook'];
const SITE = cfg.siteUrl.replace(/\/$/, '');
const dist = path.join(root, 'dist');
const today = new Date().toISOString().slice(0, 10);

// ---------- helpers ----------
// (a French " ?" must not fall onto the next line on its own)
const e = (s) => String(s ?? '').replace(/ (?=[?!:;»])/g, '\u00a0').replace(/« /g, '«\u00a0').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
const url = (lang, p) => (lang === 'en' ? '' : '/' + lang) + p;
const fmtDate = (d, lang) => new Intl.DateTimeFormat(HTML_LANG[lang], { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(d));
const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}`;
const totalMs = (r) => r.tracks.reduce((s, t) => s + (t.ms || 0), 0);
const longLength = (ms, lang) => {
  const m = Math.round(ms / 60000);
  return lang === 'zh' ? `${m} 分钟` : lang === 'fr' ? `${m} minutes` : `${m} minutes`;
};
const isoDur = (ms) => `PT${Math.floor(ms / 60000)}M${Math.round((ms % 60000) / 1000)}S`;
const cover = (r) => `/covers/${r.slug}.jpg`;
const isUpcoming = (r) => r.date > today;
const inStores = (r) => Boolean(r.links.apple || r.links.spotify || r.links.deezer);
const plain = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const songOf = (r, track) => lyrics[r.slug]?.songs.find((x) => plain(x.title) === plain(track.title));
const songsOf = (r) => r.tracks.map((track) => ({ ...songOf(r, track), n: track.n, track })).filter((x) => x.slug);
for (const r of releases) for (const x of lyrics[r.slug]?.songs || []) if (!songsOf(r).some((y) => y.slug === x.slug)) console.warn(`  ! lyrics "${x.title}" match no track on ${r.title}`);
// Search engines cut descriptions at about 160 characters: end at a sentence or a word.
const short = (s, max = 158) => {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('。') );
  return stop > 60 ? cut.slice(0, stop + 1) : cut.slice(0, cut.lastIndexOf(' ') > 60 ? cut.lastIndexOf(' ') : max).replace(/[\s,:;，：；]+$/, '') + '…';
};
const songPath = (r, song) => `/music/${r.slug}/${song.slug}/`;
const channelOf = (world) => cfg.channels.find((c) => c.world === world);
const ytUrl = (c) => `https://www.youtube.com/@${c.handle}`;
const liveArtists = cfg.artists.filter((a) => !a.retired); // names still in use

const PLATFORMS = [
  ['spotify', 'Spotify'], ['apple', 'Apple Music'], ['deezer', 'Deezer'],
];
const listenLinks = (r) => {
  const out = PLATFORMS.filter(([k]) => r.links[k]).map(([k, label]) => [label, r.links[k]]);
  if (!r.links.spotify && r.links.spotifyArtist) out.unshift(['Spotify', r.links.spotifyArtist]);
  out.push(['YouTube Music', `https://music.youtube.com/search?q=${encodeURIComponent(r.title + ' ' + r.artist)}`]);
  return out;
};
const sameAs = [
  ...liveArtists.flatMap((a) => [
    a.spotifyId && `https://open.spotify.com/artist/${a.spotifyId}`,
    a.appleId && `https://music.apple.com/artist/${a.appleId}`,
    a.deezerId && `https://www.deezer.com/artist/${a.deezerId}`,
  ]),
  ...cfg.channels.map(ytUrl),
].filter(Boolean);

const studioLd = {
  '@type': ['MusicGroup', 'Organization'],
  '@id': `${SITE}/#studio`,
  name: cfg.name,
  alternateName: [...new Set(liveArtists.flatMap((a) => [a.name, ...a.alsoKnownAs]))].filter((n) => n !== cfg.name),
  url: SITE + '/',
  logo: `${SITE}/icon-512.png`,
  email: cfg.email,
  foundingDate: '2024',
  founder: { '@type': 'Person', name: cfg.founder },
  address: { '@type': 'PostalAddress', addressCountry: cfg.address.country },
  genre: ["Children's music", 'Lounge', 'Ambient', 'Chanson'],
  sameAs,
};

// ---------- shared pieces ----------
const subTitle = (song, lang) => {
  const tt = lang === 'zh' ? song.titleZh : lang === 'en' ? song.titleEn : null;
  return tt ? ` <span class="track-sub">${e(tt)}</span>` : '';
};
const sleeve = (r, lang, { size = 320, lazy = true, h = 'h3' } = {}) => {
  const t = T[lang];
  return `<a class="sleeve" href="${url(lang, `/music/${r.slug}/`)}">
  <img src="${cover(r)}" alt="" width="${size}" height="${size}"${lazy ? ' loading="lazy"' : ''}>
  <${h} class="sleeve-title">${e(r.title)}</${h}>
  <p class="sleeve-meta">${isUpcoming(r) ? `${e(t.upcoming)}, <time datetime="${r.date}">${fmtDate(r.date, lang)}</time>` : `${e(t.types[r.type])}, ${r.date.slice(0, 4)}`}</p>
</a>`;
};
const videoCard = (v, lang) => `<li class="video">
  <button class="video-frame" data-yt="${e(v.id)}" aria-label="${e(fill(T[lang].play, { title: v.title }))}">
    <img src="https://i.ytimg.com/vi/${e(v.id)}/hqdefault.jpg" alt="" width="480" height="360" loading="lazy">
    <span class="play" aria-hidden="true"></span>
  </button>
  <p class="video-title"><a href="https://www.youtube.com/watch?v=${e(v.id)}" rel="noopener">${e(v.title)}</a></p>
  <p class="video-date"><time datetime="${e(v.published.slice(0, 10))}">${fmtDate(v.published, lang)}</time></p>
</li>`;
const listenList = (r, lang) => !inStores(r)
  ? `<p class="soon">${e(isUpcoming(r) ? fill(T[lang].release.soon, { date: fmtDate(r.date, lang) }) : T[lang].release.pending)}</p>${channelOf(r.world) ? `<p><a class="btn" href="${ytUrl(channelOf(r.world))}" rel="noopener">${e(T[lang].subscribe)}</a></p>` : ''}`
  : `<ul class="listen">${listenLinks(r).map(([label, href]) => `<li><a class="btn" href="${e(href)}" rel="noopener">${label}</a></li>`).join('')}</ul>`;

const page = ({ lang, pathname, title, description: long, body, ld = [], ogImage, bodyClass = '' }) => {
  const description = short(long);
  const t = T[lang];
  const full = pathname === '/' ? `${cfg.name}: ${t.tagline}` : `${title} | ${cfg.name}`;
  const canonical = SITE + url(lang, pathname);
  const nav = ['music', 'videos', 'about', 'licensing', 'contact']
    .map((k) => `<li><a href="${url(lang, `/${k}/`)}"${pathname.startsWith(`/${k}/`) ? ' aria-current="page"' : ''}>${e(t.nav[k])}</a></li>`).join('');
  const langs = LANGS.map((l) => `<li><a href="${url(l, pathname)}" lang="${HTML_LANG[l]}" hreflang="${HTML_LANG[l]}"${l === lang ? ' aria-current="true"' : ''}>${T[l].langName}</a></li>`).join('');
  const graph = { '@context': 'https://schema.org', '@graph': [studioLd, { '@type': 'WebSite', '@id': `${SITE}/#site`, url: SITE + '/', name: cfg.name, inLanguage: LANGS.map((l) => HTML_LANG[l]), publisher: { '@id': `${SITE}/#studio` } }, ...ld] };
  return `<!doctype html>
<html lang="${HTML_LANG[lang]}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(full)}</title>
<meta name="description" content="${e(description)}">
<link rel="canonical" href="${canonical}">
${LANGS.map((l) => `<link rel="alternate" hreflang="${HTML_LANG[l]}" href="${SITE + url(l, pathname)}">`).join('\n')}
<link rel="alternate" hreflang="x-default" href="${SITE + pathname}">
<link rel="alternate" type="application/rss+xml" title="${e(cfg.name)}" href="/feed.xml">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#EAF2EF">
<meta property="og:site_name" content="${e(cfg.name)}">
<meta property="og:title" content="${e(full)}">
<meta property="og:description" content="${e(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:type" content="${ogImage && pathname.startsWith('/music/') && pathname.length > 7 ? (pathname.split('/').length > 4 ? 'music.song' : 'music.album') : 'website'}">
<meta property="og:image" content="${SITE}${ogImage || '/og.jpg'}">
<meta name="twitter:card" content="${ogImage ? 'summary' : 'summary_large_image'}">
<link rel="preload" href="/fonts/bricolage-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/styles.css">
<script type="application/ld+json">${JSON.stringify(graph).replace(/</g, '\\u003c')}</script>
</head>
<body class="${bodyClass}">
<a class="skip" href="#main">${e(t.skip)}</a>
<header class="site-header">
  <a class="brand" href="${url(lang, '/')}"><svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="currentColor"/><circle cx="16" cy="16" r="6.5" fill="var(--sun)"/><circle cx="16" cy="16" r="1.6" fill="currentColor"/></svg><span>${e(cfg.name)}</span></a>
  <nav aria-label="Main"><ul>${nav}</ul></nav>
  <ul class="lang-switch" aria-label="${e(t.langLabel)}">${LANGS.map((l) => `<li><a href="${url(l, pathname)}" lang="${HTML_LANG[l]}" hreflang="${HTML_LANG[l]}" title="${T[l].langName}"${l === lang ? ' aria-current="true"' : ''}>${T[l].langShort}</a></li>`).join('')}</ul>
</header>
<main id="main">
${body}
</main>
<footer class="site-footer">
  <div class="footer-grid">
    <div>
      <p class="footer-name">${e(cfg.name)}</p>
      <p>${e(t.footer.made)}<br>${e(fill(t.footer.updated, { date: fmtDate(today, lang) }))}</p>
      <p><a href="mailto:${e(cfg.email)}">${e(cfg.email)}</a></p>
    </div>
    <ul class="footer-links">
      ${liveArtists.map((a) => `<li><a href="https://open.spotify.com/artist/${a.spotifyId}" rel="noopener">Spotify: ${e(a.name)}</a></li>`).join('')}
      <li><a href="https://music.apple.com/artist/${cfg.artists[0].appleId}" rel="noopener">Apple Music</a></li>
      ${cfg.channels.map((c) => `<li><a href="${ytUrl(c)}" rel="noopener">YouTube: ${e(c.name)}</a></li>`).join('')}
    </ul>
    <ul class="footer-links">
      <li><a href="${url(lang, '/privacy/')}">${e(t.footer.privacy)}</a></li>
      <li><a href="/feed.xml">${e(t.footer.feed)}</a></li>
    </ul>
    <ul class="langs" aria-label="Language">${langs}</ul>
  </div>
</footer>
<script src="/app.js" defer></script>
</body>
</html>
`;
};

const out = [];
const emit = (lang, pathname, html) => out.push({ lang, pathname, file: path.join(dist, url(lang, pathname), 'index.html'), html });
const crumbs = (lang, items) => ({
  '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + url(lang, p) })),
});
const artistLd = (r) => {
  const a = cfg.artists.find((x) => x.name === r.artist);
  return { '@type': 'MusicGroup', name: r.artist, sameAs: a?.spotifyId ? `https://open.spotify.com/artist/${a.spotifyId}` : undefined };
};
const albumLd = (r, lang) => ({
  '@type': 'MusicAlbum',
  '@id': `${SITE}/music/${r.slug}/#album`,
  name: r.title,
  url: SITE + url(lang, `/music/${r.slug}/`),
  image: SITE + cover(r),
  datePublished: r.date,
  genre: r.genre || undefined,
  numTracks: r.tracks.length,
  albumReleaseType: { album: 'https://schema.org/AlbumRelease', ep: 'https://schema.org/EPRelease', single: 'https://schema.org/SingleRelease' }[r.type],
  byArtist: artistLd(r),
  description: blurbs[r.slug]?.[lang],
  sameAs: PLATFORMS.map(([k]) => r.links[k]).filter(Boolean),
  track: r.tracks.map((t) => ({ '@type': 'MusicRecording', position: t.n, name: t.title, duration: t.ms ? isoDur(t.ms) : undefined, url: songOf(r, t) ? SITE + url(lang, songPath(r, songOf(r, t))) : undefined })),
});

// ---------- pages ----------
for (const lang of LANGS) {
  const t = T[lang];
  const byWorld = (w) => releases.filter((r) => r.world === w);

  // Home
  {
    const latest = releases[0];
    // The newest release in the middle, then the other kinds of music around it, so the fan never shows one series only.
    const rest = [0, 1, 2].flatMap((i) => WORLDS.map((w) => byWorld(w).filter((r) => r !== latest && !cfg.notInHero?.includes(r.slug))[i]).filter((r) => r && (i || r.world !== latest.world)));
    const fan = [rest[2], rest[0], latest, rest[1], rest[3]].filter(Boolean);
    const worldBlocks = WORLDS.map((w) => {
      const ch = channelOf(w);
      return `<section class="world world-${w}" aria-labelledby="w-${w}">
  <div class="wrap">
    <div class="world-head">
      <h3 id="w-${w}">${e(t.worlds[w].name)}</h3>
      <p class="world-kind">${e(t.worlds[w].kind)}<br>${e(fill(t.releasedAs, { artist: cfg.worldArtist[w] }))}</p>
      <p>${e(t.worlds[w].text)}</p>
      ${ch ? `<p><a class="btn" href="${ytUrl(ch)}" rel="noopener">${e(t.subscribe)}</a></p>` : ''}
    </div>
    <div class="shelf">${byWorld(w).slice(0, 4).map((r) => sleeve(r, lang, { h: 'h4' })).join('')}</div>
  </div>
</section>`;
    }).join('\n');
    const body = `<section class="hero">
  <div class="wrap hero-grid">
    <div class="hero-copy">
      <h1>${e(t.hero.title)}</h1>
      <p class="lede">${e(t.hero.lede)}</p>
      <p class="actions"><a class="btn btn-solid" href="${url(lang, '/music/')}">${e(t.hero.ctaMusic)}</a> <a class="btn" href="${url(lang, '/videos/')}">${e(t.hero.ctaVideos)}</a></p>
    </div>
    <ul class="fan" aria-label="${e(t.allReleases)}">
      ${fan.map((r, i) => `<li style="--i:${i - (fan.length - 1) / 2}"><a href="${url(lang, `/music/${r.slug}/`)}"><img src="${cover(r)}" alt="${e(r.title)}" width="600" height="600"></a></li>`).join('\n      ')}
    </ul>
  </div>
</section>
<section class="latest">
  <div class="wrap latest-grid">
    <a class="latest-cover" href="${url(lang, `/music/${latest.slug}/`)}"><img src="${cover(latest)}" alt="" width="600" height="600" loading="lazy"></a>
    <div>
      <p class="kicker">${e(isUpcoming(latest) ? t.upcoming : t.latest)}, <time datetime="${latest.date}">${fmtDate(latest.date, lang)}</time></p>
      <h2><a href="${url(lang, `/music/${latest.slug}/`)}">${e(latest.title)}</a></h2>
      <p>${e(blurbs[latest.slug]?.[lang] || '')}</p>
      ${listenList(latest, lang)}
      ${lyrics[latest.slug] ? `<p class="actions"><a class="btn btn-solid" href="${url(lang, `/music/${latest.slug}/`)}">${e(t.release.toLyrics)}</a></p>` : ''}
    </div>
  </div>
</section>
<div class="worlds">
  <div class="wrap"><h2>${e(t.worldsTitle)}</h2></div>
  ${worldBlocks}
</div>
<section class="wrap block">
  <div class="block-head"><h2>${e(t.latestVideos)}</h2><a href="${url(lang, '/videos/')}">${e(t.allVideos)}</a></div>
  <ul class="videos">${videos.slice(0, 6).map((v) => videoCard(v, lang)).join('')}</ul>
</section>
<section class="wrap block about-teaser">
  <h2>${e(t.about.title)}</h2>
  <p class="lede">${e(t.about.intro)} ${e(t.about.body[3])}</p>
  <p class="actions"><a class="btn" href="${url(lang, '/about/')}">${e(t.nav.about)}</a> <a class="btn" href="${url(lang, '/licensing/')}">${e(t.licensing.title)}</a></p>
</section>`;
    emit(lang, '/', page({ lang, pathname: '/', title: cfg.name, description: t.metaDescription, body, bodyClass: 'home' }));
  }

  // Music index
  {
    const groups = WORLDS.map((w) => `<section class="block" aria-labelledby="m-${w}">
  <div class="group-head"><h2 id="m-${w}">${e(t.worlds[w].name)}</h2><p>${e(t.worlds[w].kind)}<br>${e(fill(t.releasedAs, { artist: cfg.worldArtist[w] }))}</p></div>
  <div class="shelf shelf-wide">${byWorld(w).map((r) => sleeve(r, lang)).join('')}</div>
</section>`).join('\n');
    const rows = releases.map((r) => `<tr><th scope="row"><a href="${url(lang, `/music/${r.slug}/`)}">${e(r.title)}</a></th><td>${e(t.types[r.type])}</td><td><time datetime="${r.date}">${fmtDate(r.date, lang)}</time></td><td class="num">${r.tracks.length}</td><td>${e(t.worlds[r.world].name)}</td></tr>`).join('\n');
    const body = `<div class="wrap">
<header class="page-head"><h1>${e(t.music.title)}</h1><p class="lede">${e(t.music.intro)}</p></header>
${groups}
<section class="block">
  <h2>${e(t.music.discography)}</h2>
  <div class="table-scroll"><table>
    <thead><tr><th scope="col">${e(t.music.col.title)}</th><th scope="col">${e(t.music.col.type)}</th><th scope="col">${e(t.music.col.released)}</th><th scope="col" class="num">${e(t.music.col.tracks)}</th><th scope="col">${e(t.music.col.series)}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>
</section>
</div>`;
    const ld = [crumbs(lang, [[t.home, '/'], [t.music.title, '/music/']]), { '@type': 'ItemList', name: t.music.discography, itemListElement: releases.map((r, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + url(lang, `/music/${r.slug}/`), name: r.title })) }];
    emit(lang, '/music/', page({ lang, pathname: '/music/', title: t.music.title, description: t.music.intro, body, ld }));
  }

  // Release pages
  for (const r of releases) {
    const tr = t.release;
    const ms = totalMs(r);
    const facts = fill(isUpcoming(r) ? tr.factsUpcoming : tr.facts, {
      title: r.title, artist: r.artist, n: r.tracks.length, date: fmtDate(r.date, lang),
      type: lang === 'zh' ? t.types[r.type] : t.types[r.type].toLowerCase() === 'ep' ? 'EP' : t.types[r.type].toLowerCase(),
      article: r.type === 'single' ? tr.articleOther : tr.articleAlbum,
      trackWord: r.tracks.length === 1 ? tr.track : tr.tracks, length: longLength(ms, lang),
    });
    const hasPreview = r.tracks.some((x) => x.preview);
    const spotifyId = r.links.spotify?.split('/').pop();
    const siblings = byWorld(r.world).filter((x) => x.slug !== r.slug).slice(0, 4);
    const body = `<div class="wrap">
<article class="release">
  <div class="release-top">
    <img class="release-cover" src="${cover(r)}" alt="${e(r.title)}" width="600" height="600">
    <div>
      <p class="kicker"><a href="${url(lang, '/music/')}">${e(t.worlds[r.world].name)}</a></p>
      <h1>${e(r.title)}</h1>
      <p class="lede">${e(blurbs[r.slug]?.[lang] || '')}</p>
      <p>${e(facts)}</p>
      ${inStores(r) ? `<h2 class="small-head">${e(t.listenOn)}</h2>` : ''}
      ${listenList(r, lang)}
    </div>
  </div>
  <div class="release-body">
    <section>
      <h2>${e(tr.tracklist)}</h2>
      <ol class="tracks">
        ${r.tracks.map((x) => `<li>${x.preview ? `<button class="preview" data-src="${e(x.preview)}" aria-label="${e(fill(tr.preview, { title: x.title }))}" aria-pressed="false"></button>` : '<span class="preview-none"></span>'}<span class="track-title">${songOf(r, x) ? `<a href="${url(lang, songPath(r, songOf(r, x)))}">${e(x.title)}</a>${subTitle(songOf(r, x), lang)}` : e(x.title)}</span><span class="track-time">${x.ms ? mmss(x.ms) : ''}</span></li>`).join('\n        ')}
      </ol>
      ${lyrics[r.slug] ? `<p class="note">${e(tr.lyricsNote)}</p>` : ''}
      ${hasPreview ? `<p class="note">${e(tr.previewNote)}</p>` : ''}
      ${spotifyId ? `<div class="embed" data-spotify="${e(spotifyId)}"><button class="btn">${e(tr.spotifyLoad)}</button><p class="note">${e(tr.spotifyNote)}</p></div>` : ''}
    </section>
    <dl class="facts">
      <div><dt>${e(tr.artist)}</dt><dd>${e(r.artist)}</dd></div>
      <div><dt>${e(tr.released)}</dt><dd><time datetime="${r.date}">${fmtDate(r.date, lang)}</time></dd></div>
      <div><dt>${e(tr.length)}</dt><dd>${mmss(ms)}</dd></div>
      ${r.genre ? `<div><dt>${e(tr.genre)}</dt><dd>${e(r.genre)}</dd></div>` : ''}
      <div><dt>${e(tr.series)}</dt><dd>${e(t.worlds[r.world].name)}</dd></div>
    </dl>
  </div>
</article>
${siblings.length ? `<section class="block"><h2>${e(fill(tr.more, { world: t.worlds[r.world].name }))}</h2><div class="shelf shelf-wide">${siblings.map((x) => sleeve(x, lang)).join('')}</div></section>` : ''}
</div>`;
    const ld = [albumLd(r, lang), crumbs(lang, [[t.home, '/'], [t.music.title, '/music/'], [r.title, `/music/${r.slug}/`]])];
    emit(lang, `/music/${r.slug}/`, page({ lang, pathname: `/music/${r.slug}/`, title: `${r.title} (${t.types[r.type]}, ${r.date.slice(0, 4)})`, description: `${blurbs[r.slug]?.[lang] || ''} ${facts}`.trim(), body, ld, ogImage: cover(r) }));

    // One lyrics page per song
    const songs = songsOf(r);
    for (const song of songs) {
      const tl = t.lyrics;
      const { track } = song;
      const v = { title: track.title, album: r.title, artist: r.artist, n: song.n, total: r.tracks.length, length: mmss(track.ms || song.ms), date: fmtDate(r.date, lang), writer: cfg.founder };
      const songFacts = fill(isUpcoming(r) ? tl.factsUpcoming : tl.facts, v);
      const at = songs.indexOf(song);
      const prev = songs[at - 1], next = songs[at + 1];
      const pathname = songPath(r, song);
      const stanzas = song.stanzas.map((st) => `<section class="stanza">
  <h3 class="stanza-name">${e(tl.sections[st.section] || '')}</h3>
  ${st.lines.map((l) => `<div class="line"><p lang="fr">${e(l.fr)}</p><p lang="en">${e(l.en)}</p><p lang="zh-Hans">${e(l.zh)}</p></div>`).join('\n  ')}
</section>`).join('\n');
      const body = `<div class="wrap">
<article class="song">
  <header class="song-head">
    <a class="song-cover" href="${url(lang, `/music/${r.slug}/`)}"><img src="${cover(r)}" alt="${e(r.title)}" width="220" height="220"></a>
    <div>
      <p class="kicker"><a href="${url(lang, `/music/${r.slug}/`)}">${e(r.title)}</a>, ${e(fill(tl.trackOf, v))}</p>
      <h1 lang="fr">${e(track.title)}</h1>
      ${lang !== 'fr' ? `<p class="song-sub">${e(lang === 'zh' ? song.titleZh : song.titleEn)}</p>` : ''}
      <p>${e(songFacts)}</p>
    </div>
  </header>
  <section class="lyrics" aria-labelledby="lyrics-h">
    <h2 id="lyrics-h">${e(tl.title)}</h2>
    <div class="lyrics-cols" aria-hidden="true"><span>${e(tl.cols.fr)}</span><span>${e(tl.cols.en)}</span><span>${e(tl.cols.zh)}</span></div>
    ${stanzas}
  </section>
  ${listenList(r, lang)}
  <nav class="song-nav" aria-label="${e(fill(tl.allSongs, v))}">
    ${prev ? `<a class="btn" href="${url(lang, songPath(r, prev))}" aria-label="${e(tl.prev)}">← ${e(prev.title)}</a>` : '<span></span>'}
    <a class="btn" href="${url(lang, `/music/${r.slug}/`)}">${e(fill(tl.allSongs, v))}</a>
    ${next ? `<a class="btn" href="${url(lang, songPath(r, next))}" aria-label="${e(tl.next)}">${e(next.title)} →</a>` : '<span></span>'}
  </nav>
</article>
</div>`;
      const writer = { '@type': 'Person', name: cfg.founder };
      const songLd = {
        '@type': 'MusicRecording',
        '@id': `${SITE}${pathname}#recording`,
        name: track.title,
        alternateName: [song.titleEn, song.titleZh].filter(Boolean),
        url: SITE + url(lang, pathname),
        duration: isoDur(track.ms || song.ms),
        inLanguage: 'fr',
        position: song.n,
        image: SITE + cover(r),
        byArtist: artistLd(r),
        inAlbum: { '@id': `${SITE}/music/${r.slug}/#album`, '@type': 'MusicAlbum', name: r.title, datePublished: r.date },
        recordingOf: {
          '@type': 'MusicComposition', name: track.title, inLanguage: 'fr', lyricist: writer, composer: writer,
          lyrics: { '@type': 'CreativeWork', inLanguage: 'fr', text: song.stanzas.map((st) => st.lines.map((l) => l.fr).join('\n')).join('\n\n') },
        },
      };
      emit(lang, pathname, page({ lang, pathname, title: fill(tl.pageTitle, v), description: fill(tl.description, v), body, ogImage: cover(r),
        ld: [songLd, crumbs(lang, [[t.home, '/'], [t.music.title, '/music/'], [r.title, `/music/${r.slug}/`], [track.title, pathname]])] }));
    }
  }

  // Videos
  {
    const sections = cfg.channels.map((c) => {
      const list = videos.filter((v) => v.channel === c.handle);
      return `<section class="block" aria-labelledby="c-${c.handle}">
  <div class="block-head"><div><h2 id="c-${c.handle}">${e(c.name)}</h2><p>${e(t.worlds[c.world].kind)}</p></div><a class="btn" href="${ytUrl(c)}" rel="noopener">${e(t.subscribe)}</a></div>
  <ul class="videos">${list.slice(0, 9).map((v) => videoCard(v, lang)).join('')}</ul>
  ${list.length > 9 ? `<details class="more"><summary class="btn">${e(fill(t.videos.more, { n: list.length - 9 }))}</summary><ul class="videos">${list.slice(9).map((v) => videoCard(v, lang)).join('')}</ul></details>` : ''}
</section>`;
    }).join('\n');
    const ld = [crumbs(lang, [[t.home, '/'], [t.videos.title, '/videos/']]), ...videos.slice(0, 12).map((v) => ({ '@type': 'VideoObject', name: v.title, description: v.description || v.title, thumbnailUrl: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, uploadDate: v.published, embedUrl: `https://www.youtube.com/embed/${v.id}`, contentUrl: `https://www.youtube.com/watch?v=${v.id}`, publisher: { '@id': `${SITE}/#studio` } }))];
    emit(lang, '/videos/', page({ lang, pathname: '/videos/', title: t.videos.title, description: t.videos.intro, ld, body: `<div class="wrap"><header class="page-head"><h1>${e(t.videos.title)}</h1><p class="lede">${e(t.videos.intro)}</p></header>${sections}</div>` }));
  }

  // About
  {
    const a = t.about;
    const body = `<div class="wrap prose-page">
<header class="page-head"><h1>${e(a.title)}</h1><p class="lede">${e(a.intro)}</p></header>
<div class="about-grid">
  <div class="prose">${a.body.map((p) => `<p>${e(p)}</p>`).join('')}</div>
  <aside><h2 class="small-head">${e(a.factsTitle)}</h2><dl class="facts">${a.facts.map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`).join('')}</dl></aside>
</div>
<section class="block faq"><h2>${e(a.faqTitle)}</h2>
${a.faq.map(([q, ans]) => `<details><summary>${e(q)}</summary><p>${e(ans)}</p></details>`).join('\n')}
</section>
</div>`;
    const ld = [crumbs(lang, [[t.home, '/'], [a.title, '/about/']]), { '@type': 'FAQPage', mainEntity: a.faq.map(([q, ans]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: ans } })) }];
    emit(lang, '/about/', page({ lang, pathname: '/about/', title: a.title, description: a.intro, body, ld }));
  }

  // Licensing
  {
    const l = t.licensing;
    const body = `<div class="wrap prose-page">
<header class="page-head"><h1>${e(l.title)}</h1><p class="lede">${e(l.intro)}</p></header>
<div class="offers">${l.offers.map(([h, p]) => `<section><h2>${e(h)}</h2><p>${e(p)}</p></section>`).join('')}</div>
<p class="actions"><a class="btn btn-solid" href="mailto:${e(cfg.email)}?subject=${encodeURIComponent(l.title)}">${e(l.cta)}</a></p>
<p class="note">${e(l.note)}</p>
</div>`;
    emit(lang, '/licensing/', page({ lang, pathname: '/licensing/', title: l.title, description: `${l.intro} ${l.offers.map((o) => o[0]).join(', ')}.`, body, ld: [crumbs(lang, [[t.home, '/'], [l.title, '/licensing/']])] }));
  }

  // Contact
  {
    const c = t.contact;
    const body = `<div class="wrap prose-page">
<header class="page-head"><h1>${e(c.title)}</h1><p class="lede">${e(c.intro)}</p></header>
<dl class="facts contact-list">
  <div><dt>${e(c.email)}</dt><dd><a href="mailto:${e(cfg.email)}">${e(cfg.email)}</a></dd></div>
</dl>
<section class="block"><h2>${e(c.follow)}</h2>
<ul class="listen">${cfg.channels.map((ch) => `<li><a class="btn" href="${ytUrl(ch)}" rel="noopener">YouTube: ${e(ch.name)}</a></li>`).join('')}${liveArtists.map((a) => `<li><a class="btn" href="https://open.spotify.com/artist/${a.spotifyId}" rel="noopener">Spotify: ${e(a.name)}</a></li>`).join('')}</ul>
</section>
</div>`;
    emit(lang, '/contact/', page({ lang, pathname: '/contact/', title: c.title, description: c.intro, body, ld: [crumbs(lang, [[t.home, '/'], [c.title, '/contact/']])] }));
  }

  // Privacy
  emit(lang, '/privacy/', page({ lang, pathname: '/privacy/', title: t.privacy.title, description: t.privacy.body[0], body: `<div class="wrap prose-page"><header class="page-head"><h1>${e(t.privacy.title)}</h1></header><div class="prose">${t.privacy.body.map((p) => `<p>${e(p)}</p>`).join('')}</div></div>` }));
}

// ---------- write ----------
await fs.rm(dist, { recursive: true, force: true });
for (const p of out) {
  await fs.mkdir(path.dirname(p.file), { recursive: true });
  await fs.writeFile(p.file, p.html);
}
await fs.cp(path.join(root, 'src'), dist, { recursive: true });
await fs.cp(path.join(root, 'data/covers'), path.join(dist, 'covers'), { recursive: true });

// sitemap, robots, feed, llms.txt, 404
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${out.map((p) => `<url><loc>${SITE + url(p.lang, p.pathname)}</loc><lastmod>${today}</lastmod>${LANGS.map((l) => `<xhtml:link rel="alternate" hreflang="${HTML_LANG[l]}" href="${SITE + url(l, p.pathname)}"/>`).join('')}</url>`).join('\n')}
</urlset>
`;
await fs.writeFile(path.join(dist, 'sitemap.xml'), sitemap);
await fs.writeFile(path.join(dist, 'robots.txt'), `# Search engines and AI assistants are welcome to read and cite this site.
User-agent: *
Allow: /

Sitemap: ${SITE}/sitemap.xml
`);
const x = (s) => e(s).replace(/'/g, '&apos;');
await fs.writeFile(path.join(dist, 'feed.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>${x(cfg.name)}: new releases</title><link>${SITE}/</link><description>${x(T.en.metaDescription)}</description><language>en</language>
${releases.map((r) => `<item><title>${x(r.title)}</title><link>${SITE}/music/${r.slug}/</link><guid>${SITE}/music/${r.slug}/</guid><pubDate>${new Date(r.date).toUTCString()}</pubDate><description>${x(blurbs[r.slug]?.en || '')}</description></item>`).join('\n')}
</channel></rss>
`);
const tw = (w) => T.en.worlds[w];
await fs.writeFile(path.join(dist, 'llms.txt'), `# ${cfg.name}

> ${T.en.metaDescription}

${T.en.about.intro} ${T.en.about.body.join(' ')}

## Facts
${T.en.about.facts.map(([k, v]) => `- ${k}: ${v}`).join('\n')}
- Website: ${SITE}/
- Contact: ${cfg.email}

## Series
${WORLDS.map((w) => `- ${tw(w).name}: ${tw(w).kind}. ${tw(w).text}`).join('\n')}

## Discography
${releases.map((r) => `- [${r.title}](${SITE}/music/${r.slug}/): ${T.en.types[r.type].toLowerCase()} by ${r.artist}, ${isUpcoming(r) ? 'to be released' : 'released'} ${r.date}, ${r.tracks.length} track${r.tracks.length === 1 ? '' : 's'}. ${blurbs[r.slug]?.en || ''}`).join('\n')}

${Object.keys(lyrics).length ? `## Lyrics (French, with English and Chinese translations)
${releases.filter((r) => lyrics[r.slug]).flatMap((r) => songsOf(r).map((x) => `- [${x.title}](${SITE}${songPath(r, x)})${x.titleEn ? ` (${x.titleEn})` : ''}: track ${x.n} of ${r.title}`)).join('\n')}

` : ''}## YouTube channels
${cfg.channels.map((c) => `- [${c.name}](${ytUrl(c)}): ${tw(c.world).kind}`).join('\n')}

## Pages
- [Music](${SITE}/music/)
- [Videos](${SITE}/videos/)
- [About](${SITE}/about/)
- [Licensing and commissions](${SITE}/licensing/)
- [Contact](${SITE}/contact/)

## Questions and answers
${T.en.about.faq.map(([q, a]) => `### ${q}\n${a}`).join('\n\n')}
`);
await fs.writeFile(path.join(dist, '404.html'), page({ lang: 'en', pathname: '/404/', title: 'Page not found', description: 'This page does not exist.', body: `<div class="wrap prose-page"><header class="page-head"><h1>This page doesn't exist</h1><p class="lede">The link may be old. <a href="/music/">Browse all the music</a> or <a href="/">go to the home page</a>.</p></header></div>` })
  // the language links on the "not found" page go to each language's home page
  .replaceAll('/fr/404/"', '/fr/"').replaceAll('/zh/404/"', '/zh/"').replaceAll('href="/404/"', 'href="/"'));

console.log(`Built ${out.length} pages for ${releases.length} releases and ${videos.length} videos into dist/`);
