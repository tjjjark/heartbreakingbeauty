// Holt alle öffentlichen Kanäle der Are.na-Gruppe und schreibt graph.json für die Website.
//   Runde  = Kanal der Gruppe (Titel z. B. "20261018")
//   Knoten = Block (Bild, Text, Link …); derselbe Block in mehreren Kanälen ist derselbe Knoten
//   Pfad   = Reihenfolge der Blöcke im Kanal; Kanten verbinden aufeinanderfolgende Blöcke
// Aufruf: node scripts/arena-graph.mjs   (Node 20+, keine Abhängigkeiten)
// Umgebung: ARENA_GROUP (Slug der Gruppe), optional ARENA_TOKEN, ARENA_API, OUT
import { writeFile, readFile } from 'node:fs/promises';

const API = process.env.ARENA_API || 'https://api.are.na/v3';
const GROUP = process.env.ARENA_GROUP || 'heartbreaking-beauty-1yelzgdnwcu';
const OUT = process.env.OUT || 'graph.json';
const TOKEN = process.env.ARENA_TOKEN || '';
const PER = 100;

async function get(path) {
  const headers = { Accept: 'application/json' };
  if (TOKEN) headers.Authorization = 'Bearer ' + TOKEN;
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(API + path, { headers });
    if (r.status === 429 && attempt < 5) { // Abfragelimit: kurz warten und erneut versuchen
      const wait = Number(r.headers.get('retry-after') || 20) * 1000;
      await new Promise(res => setTimeout(res, wait));
      continue;
    }
    if (!r.ok) throw new Error(`${r.status} ${r.statusText} für ${path}`);
    return r.json();
  }
}
async function all(path) {
  const out = [];
  for (let page = 1; ; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const r = await get(`${path}${sep}per=${PER}&page=${page}`);
    const data = r.data || [];
    out.push(...data);
    const m = r.meta || {};
    const more = m.has_more_pages ?? (m.total_pages ? page < m.total_pages : data.length === PER);
    if (!more || !data.length) return out;
  }
}
const md = x => (x && (x.html || x.plain || x.markdown)) || '';
function img(i) {
  if (!i) return null;
  const v = k => (i[k] && i[k].src) || null;
  return {
    thumb: v('small') || v('square') || v('medium') || i.src || null,
    large: v('large') || v('medium') || i.src || null,
    w: i.width || null, h: i.height || null,
    alt: i.alt_text || null,
  };
}
function roundDate(c) {
  const t = (c.title || '').trim();
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(t) || /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const k = /^(\d{2})(\d{2})(\d{2})$/.exec(t); // Kurzform JJMMTT, z. B. 261003
  if (k) return `20${k[1]}-${k[2]}-${k[3]}`;
  return (c.created_at || '').slice(0, 10);
}

const channels = (await all(`/groups/${encodeURIComponent(GROUP)}/contents?type=Channel&sort=created_at_desc`))
  .filter(c => (c.type || c.base_type) === 'Channel' || c.slug);

const nodes = new Map(), edges = new Map(), rounds = [];
for (const c of channels) {
  let blocks;
  try { blocks = await all(`/channels/${encodeURIComponent(c.slug)}/contents?sort=position_asc`); }
  catch (e) { console.warn('übersprungen:', c.slug, e.message); continue; }
  const path = [];
  for (const b of blocks) {
    if ((b.type || b.base_type) === 'Channel') continue; // verschachtelte Kanäle ignorieren
    const id = String(b.id);
    if (!nodes.has(id)) {
      nodes.set(id, {
        id, type: b.type || 'Block',
        title: b.title || '',
        description: md(b.description),
        content: b.type === 'Text' ? md(b.content) : '',
        image: img(b.image),
        source: (b.source && b.source.url) || null,
        url: `https://www.are.na/block/${id}`,
        comments: b.comment_count || 0,
        rounds: [],
      });
    }
    nodes.get(id).rounds.push(c.slug);
    if (path[path.length - 1] !== id) path.push(id);
  }
  if (!path.length) continue;
  for (let i = 1; i < path.length; i++) {
    const [a, z] = [path[i - 1], path[i]].sort();
    const key = a + '|' + z;
    if (!edges.has(key)) edges.set(key, { s: a, t: z, rounds: [] });
    const e = edges.get(key);
    if (!e.rounds.includes(c.slug)) e.rounds.push(c.slug);
  }
  rounds.push({
    id: c.slug, title: c.title || c.slug, date: roundDate(c),
    description: md(c.description),
    url: `https://www.are.na/${(c.owner && c.owner.slug) || GROUP}/${c.slug}`,
    path,
  });
}
rounds.sort((a, b) => (a.date < b.date ? 1 : -1)); // neueste zuerst

const graph = { group: GROUP, rounds, nodes: [...nodes.values()], edges: [...edges.values()] };
const json = JSON.stringify(graph, null, 1) + '\n';
let before = '';
try { before = await readFile(OUT, 'utf8'); } catch {}
if (before === json) console.log('graph.json unverändert');
else { await writeFile(OUT, json); console.log(`graph.json: ${rounds.length} Runden, ${graph.nodes.length} Knoten, ${graph.edges.length} Kanten`); }
