// Pulls the latest releases (Apple Music, Deezer, Spotify) and videos (YouTube)
// into data/. No API keys needed. If a source is down, the previous data is kept.
import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const readJson = async (p, fallback) => {
  try { return JSON.parse(await fs.readFile(path.join(root, p), 'utf8')); } catch { return fallback; }
};
const cfg = await readJson('site.config.json');
const prevReleases = await readJson('data/releases.json', []);
const prevVideos = await readJson('data/videos.json', []);
await fs.mkdir(path.join(root, 'data/covers'), { recursive: true });

const UA = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36' };
const get = async (url) => {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r;
};
const norm = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const slugify = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// "X (Versions instrumentales) [Version instrumentale]" says the same thing twice.
const cleanTitle = (s) => s.replace(/ - (Single|EP)$/, '').replace(/(\))\s*\[[^\]]*\]$/, '$1');
const warn = (m) => console.warn('  ! ' + m);

const releases = new Map(prevReleases.map((r) => [r.slug, r]));
const upsert = (rel) => {
  const old = releases.get(rel.slug) || {};
  releases.set(rel.slug, { ...old, ...rel, links: { ...old.links, ...rel.links } });
};
// The stores can list one release under several artist names or on slightly different days.
// Same title and either the same artist or a release date within ten days: same release.
const findSlug = (title, artist, date) => [...releases.values()].find((r) => norm(cleanTitle(r.title)) === norm(title)
  && (r.artist === artist || Math.abs(new Date(r.date) - new Date(date)) < 10 * 864e5))?.slug;
const guessWorld = (genre, artist) =>
  /child|kinder|enfant|kids/i.test(genre || '') ? 'helene' : artist.defaultWorld;
const typeOf = (rawTitle, n) => (/ - Single$/.test(rawTitle) || n === 1 ? 'single' : / - EP$/.test(rawTitle) || n <= 6 ? 'ep' : 'album');

// ---------- Apple Music (iTunes lookup) ----------
for (const artist of cfg.artists) {
  if (!artist.appleId) continue;
  try {
    const list = await (await get(`https://itunes.apple.com/lookup?id=${artist.appleId}&entity=album&limit=200&country=us`)).json();
    for (const a of list.results.filter((x) => x.wrapperType === 'collection')) {
      const title = cleanTitle(a.collectionName);
      const slug = findSlug(title, artist.name, a.releaseDate) || cfg.slugs?.[title] || slugify(title) || `release-${a.collectionId}`;
      const detail = await (await get(`https://itunes.apple.com/lookup?id=${a.collectionId}&entity=song&country=us`)).json();
      const tracks = detail.results
        .filter((x) => x.wrapperType === 'track')
        .sort((x, y) => x.discNumber - y.discNumber || x.trackNumber - y.trackNumber)
        .map((t, i) => ({ n: i + 1, title: t.trackName, ms: t.trackTimeMillis, preview: t.previewUrl || null }));
      upsert({
        slug, title, artist: releases.get(slug)?.artist || artist.name, type: typeOf(a.collectionName, a.trackCount),
        date: a.releaseDate.slice(0, 10), genre: a.primaryGenreName, copyright: a.copyright || null,
        world: releases.get(slug)?.world || guessWorld(a.primaryGenreName, artist),
        tracks, coverSrc: a.artworkUrl100.replace('100x100bb', '600x600bb'),
        links: { apple: a.collectionViewUrl.replace(/\?.*$/, ''), spotifyArtist: `https://open.spotify.com/artist/${artist.spotifyId}` },
      });
    }
    console.log(`Apple Music: ${artist.name} ok`);
  } catch (e) { warn(`Apple Music lookup failed for ${artist.name}: ${e.message}`); }
}

// ---------- Spotify (public embed data) ----------
const spotifyAlbum = async (id) => {
  const html = await (await get(`https://open.spotify.com/embed/album/${id}`)).text();
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">(.*?)<\/script>/s);
  return JSON.parse(m[1]).props.pageProps.state.data.entity;
};
for (const s of cfg.spotifyOnly || []) {
  try {
    const e = await spotifyAlbum(s.id);
    const title = s.title || e.name;
    const slug = s.slug || slugify(title) || `release-${s.id}`;
    const tracks = (e.trackList || []).map((t, i) => ({ n: i + 1, title: t.title, ms: t.duration, preview: null }));
    const img = (e.visualIdentity?.image || []).sort((a, b) => b.maxWidth - a.maxWidth)[0];
    const old = releases.get(slug) || {};
    upsert({
      slug, title, artist: s.artist, type: typeOf('', tracks.length), date: s.date, genre: old.genre || null,
      world: s.world, tracks: old.tracks?.some((t) => t.preview) ? old.tracks : tracks,
      coverSrc: old.coverSrc || img?.url, links: { spotify: `https://open.spotify.com/album/${s.id}` },
    });
  } catch (e) { warn(`Spotify album ${s.id} failed: ${e.message}`); }
}
for (const [slug, id] of Object.entries(cfg.spotifyAlbums || {})) {
  if (releases.has(slug)) upsert({ slug, links: { spotify: `https://open.spotify.com/album/${id}` } });
}
console.log('Spotify ok');

// ---------- Deezer ----------
// Releases that are on Deezer but not on Apple Music or Spotify (listed by hand in site.config.json).
for (const s of cfg.deezerOnly || []) {
  try {
    const a = await (await get(`https://api.deezer.com/album/${s.id}`)).json();
    if (a.error) throw new Error(a.error.message);
    const tracks = (a.tracks?.data || []).map((t, i) => ({ n: i + 1, title: t.title, ms: t.duration * 1000, preview: null }));
    upsert({
      slug: s.slug, title: s.title || a.title, artist: s.artist, type: typeOf('', tracks.length), date: a.release_date,
      genre: a.genres?.data?.[0]?.name || null, world: s.world, tracks, coverSrc: a.cover_xl, links: { deezer: a.link },
    });
  } catch (e) { warn(`Deezer album ${s.id} failed: ${e.message}`); }
}
try {
  // New releases are picked up here too: Deezer lists them even when Apple Music does not yet.
  const dz = [];
  for (const artist of cfg.artists) {
    if (!artist.deezerId) continue;
    const d = await (await get(`https://api.deezer.com/artist/${artist.deezerId}/albums?limit=100`)).json();
    for (const a of d.data || []) {
      dz.push(a);
      const title = cleanTitle(a.title);
      if (findSlug(title, artist.name, a.release_date)) continue;
      try {
        const full = await (await get(`https://api.deezer.com/album/${a.id}`)).json();
        if (full.error) throw new Error(full.error.message);
        const genre = full.genres?.data?.[0]?.name || null;
        const tracks = full.tracks.data.map((t, i) => ({ n: i + 1, title: t.title, ms: t.duration * 1000, preview: null }));
        upsert({
          slug: cfg.slugs?.[title] || slugify(title) || `release-${a.id}`, title, artist: artist.name, type: typeOf('', tracks.length),
          date: a.release_date, genre, world: guessWorld(genre, artist), tracks, coverSrc: full.cover_xl,
          links: { deezer: a.link, ...(artist.spotifyId && { spotifyArtist: `https://open.spotify.com/artist/${artist.spotifyId}` }) },
        });
        console.log(`Deezer: new release ${title}`);
      } catch (e) { warn(`Deezer album ${a.id} failed: ${e.message}`); }
    }
  }
  for (const r of releases.values()) {
    const hit = dz.find((d) => norm(cleanTitle(d.title)) === norm(cleanTitle(r.title)));
    if (hit) upsert({ slug: r.slug, links: { deezer: hit.link } });
  }
  console.log('Deezer ok');
} catch (e) { warn(`Deezer failed: ${e.message}`); }

// ---------- Covers ----------
for (const r of releases.values()) {
  const file = path.join(root, 'data/covers', `${r.slug}.jpg`);
  try { await fs.access(file); } catch {
    if (!r.coverSrc) continue;
    try { await fs.writeFile(file, Buffer.from(await (await get(r.coverSrc)).arrayBuffer())); }
    catch (e) { warn(`cover for ${r.slug} failed: ${e.message}`); }
  }
}

const outReleases = [...releases.values()].sort((a, b) => b.date.localeCompare(a.date));
await fs.writeFile(path.join(root, 'data/releases.json'), JSON.stringify(outReleases, null, 2));

// ---------- YouTube (channel RSS) ----------
// Only regular (horizontal) videos are shown on the site. YouTube keeps two hidden playlists per channel:
// "UULF…" holds the regular videos, "UUSH…" the vertical Shorts. We read the first and use the second
// to drop any Short that was saved earlier.
const videos = new Map(prevVideos.map((v) => [v.id, v]));
const unxml = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
for (const ch of cfg.channels) {
  try {
    const feed = (prefix) => get(`https://www.youtube.com/feeds/videos.xml?playlist_id=${prefix}${ch.id.slice(2)}`).then((r) => r.text());
    const xml = await feed('UULF');
    const shorts = await feed('UUSH').catch(() => '');
    for (const m of shorts.matchAll(/<yt:videoId>(.*?)<\/yt:videoId>/g)) videos.delete(m[1]);
    for (const entry of xml.split('<entry>').slice(1)) {
      const pick = (re) => unxml((entry.match(re) || [])[1] || '');
      const id = pick(/<yt:videoId>(.*?)<\/yt:videoId>/);
      if (!id) continue;
      videos.set(id, {
        id, channel: ch.handle, world: ch.world,
        title: pick(/<title>(.*?)<\/title>/s).trim(),
        published: pick(/<published>(.*?)<\/published>/),
        description: pick(/<media:description>(.*?)<\/media:description>/s).trim().slice(0, 400),
      });
    }
    console.log(`YouTube: ${ch.name} ok`);
  } catch (e) { warn(`YouTube feed failed for ${ch.name}: ${e.message}`); }
}
const outVideos = [...videos.values()].sort((a, b) => b.published.localeCompare(a.published));
await fs.writeFile(path.join(root, 'data/videos.json'), JSON.stringify(outVideos, null, 2));

console.log(`\n${outReleases.length} releases, ${outVideos.length} videos saved to data/`);
