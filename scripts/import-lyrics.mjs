// Copies an album's lyrics and translations from 发行准备/<folder>/歌词/ into
// content/lyrics/<slug>.json, so the website can use them. It only reads the source folder.
// Usage: node scripts/import-lyrics.mjs [folder] [slug]
import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const folder = process.argv[2] || '圣诞专辑';
const albumSlug = process.argv[3] || 'ou-es-tu-papa-noel';
const src = path.join(root, '发行准备', folder, '歌词');

let files;
try { files = (await fs.readdir(src)).filter((f) => f.endsWith('.timing.json')).sort(); }
catch { console.log(`No lyrics folder at ${src}; nothing imported.`); process.exit(0); }

const songs = [];
for (const f of files) {
  const base = f.replace('.timing.json', '');
  const j = JSON.parse(await fs.readFile(path.join(src, f), 'utf8'));
  const md = await fs.readFile(path.join(src, base + '.md'), 'utf8');
  const titles = md.match(/^English: (.+?) · 中文：(.+?)\s*$/m);
  // Stanza sizes come from the blank lines in the French lyrics block.
  const block = (md.split(/^## /m)[1] || '').split('\n').slice(1).join('\n').trim();
  let sizes = block.split(/\n\s*\n/).map((s) => s.trim().split('\n').length);
  if (sizes.reduce((a, b) => a + b, 0) !== j.lines.length) {
    console.warn(`  ! ${base}: stanza layout does not match line count; grouping by section instead`);
    sizes = [];
    let prev = null;
    for (const l of j.lines) { if (l.section === prev) sizes[sizes.length - 1]++; else sizes.push(1); prev = l.section; }
  }
  const stanzas = [];
  let i = 0;
  for (const n of sizes) {
    const lines = j.lines.slice(i, i + n);
    stanzas.push({ section: lines[0].section, lines: lines.map((l) => ({ fr: l.text, en: l.en, zh: l.zh })) });
    i += n;
  }
  songs.push({
    n: j.track, slug: base.replace(/^\d+_/, ''), title: j.title,
    titleEn: titles?.[1] || null, titleZh: titles?.[2] || null,
    ms: j.duration_s * 1000, stanzas,
  });
}
await fs.mkdir(path.join(root, 'content/lyrics'), { recursive: true });
await fs.writeFile(path.join(root, 'content/lyrics', `${albumSlug}.json`), JSON.stringify({ language: 'fr', songs }, null, 2));
console.log(`Imported lyrics for ${songs.length} songs into content/lyrics/${albumSlug}.json`);
