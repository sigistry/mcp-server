// The one ranking behind every Sigistry search: MCP tools, /v1 REST API and the
// website. Pure JavaScript, no dependencies, no network, no per-request cost.
//
// How a request is judged:
//  1. Listing score: BM25F over name, keywords, commands, description, skills.
//  2. Example score: src/search-phrases.json holds short phrases and example
//     requests for a plugin's job ("customers are being charged twice"). A
//     request close to several of them, in words or in meaning, scores for that
//     plugin even when the listing shares no words with it. Meaning comes from
//     src/search-words.json, a table of word vectors.
//  3. "Nothing fits": the same file has examples of needs the catalog does NOT
//     serve. If the request is closer to those, or the evidence is thin, the
//     result is empty. An agent installs what it is given, so silence is safer.
//
// A plugin with no phrases yet still ranks on its own listing.

// Words that carry no meaning in a request, and words that every request here
// may contain ("find a plugin that helps users ...").
const FILLER = new Set(
  `a about above actually after again all already also always am an and another any anybody anyone anything are around as ask asked at away back be
  because been before being below between both but by came can cannot cant come could couldnt did didnt do does doesnt doing done dont down each either
  else end enough even ever every everybody everyone everything few find first for from full get gets getting give gives go goes going gone good got
  gotten great had has have havent having he hello hey her here him his how i id if ill im in instead into is isnt it its itself ive just keep keeps kind
  know knows last least less let lets like little look looking lot made make makes making many matter may maybe me mean might mine month months more
  morning most much must my myself need needed needs never new next no nobody none not nothing now of off often ok okay on once one ones only onto or
  other others our ours out over own per place please put quite rather really right said same say says see seem seems she should shouldnt show since so
  some somebody somehow someone something sometimes soon still stuff such sure take taken takes tell than that thats the their them then there these they
  theyre thing things think this those though through time times to today together told tomorrow too took toward tried try trying two under until up upon
  us use used uses using very via want wanted wants was wasnt way we week weeks well went were weve what whatever whats when where whether which while
  who whole whom whose why will wish with within without wont would wouldnt yes yesterday yet you your youre yours find finds three four five six ten`.split(/\s+/)
);
const STOP = new Set([...FILLER, ...'plugin plugins skill skills tool tools user users capability people person assist assistance help'.split(' ')]);

// Spelling variants and near-exact synonyms, applied to requests and listings
// alike. Hand-checked: only pairs that mean the same thing in this catalog.
const SAME = new Map(Object.entries({
  k8s: 'kubernetes', kube: 'kubernetes', pg: 'postgres', postgresql: 'postgres', psql: 'postgres', db: 'database', dbs: 'database',
  repo: 'repository', repos: 'repository', a11y: 'accessibility', i18n: 'internationalization', l10n: 'localization',
  js: 'javascript', ts: 'typescript', docs: 'documentation', doc: 'documentation', readme: 'readme', pr: 'pullrequest', prs: 'pullrequest', auth: 'authentication',
  gha: 'githubactions', env: 'environment', envs: 'environment', perf: 'performance', vuln: 'vulnerability', vulns: 'vulnerability', config: 'configuration',
  colour: 'color', colours: 'color', licence: 'license', licences: 'license', behaviour: 'behavior', organisation: 'organization',
  postmortems: 'postmortem', rca: 'postmortem', mobiles: 'mobile', phone: 'mobile', phones: 'mobile', flowchart: 'diagram', flowcharts: 'diagram', e2e: 'endtoend',
  app: 'app', apps: 'app', gpt: 'llm', llms: 'llm', yml: 'yaml', async: 'asynchronous', cert: 'certificate', certs: 'certificate', translate: 'translation', translated: 'translation', translating: 'translation',
}));

// Multi-word terms that lose their meaning when split.
const JOIN = [
  [/\bpull[ -]?requests?\b/g, ' pullrequest '], [/\bgit ?hub actions?\b/g, ' githubactions '], [/\bend[ -]to[ -]end\b/g, ' endtoend '],
  [/\bscreen[ -]?readers?\b/g, ' screenreader '], [/\bpost[ -]mortems?\b/g, ' postmortem '], [/\bopen[ -]?api\b/g, ' openapi '],
  [/\bn ?\+ ?1\b/g, ' nplusone '], [/\bci ?\/ ?cd\b/g, ' ci cd '], [/\bon[ -]call\b/g, ' oncall '], [/\bc\+\+/g, ' cplusplus '], [/\bc#/g, ' csharp '],
  [/\brate[ -]limit(s|ing|ed)?\b/g, ' ratelimit '], [/\bchange[ -]?logs?\b/g, ' changelog '], [/\bdraw\.io\b/g, ' drawio '], [/\bnode\.?js\b/g, ' nodejs '], [/\bnext\.?js\b/g, ' nextjs '],
  [/\bgo[ -]to[ -]market\b/g, ' gtm '], [/\bright[ -]to[ -]left\b/g, ' rtl '], [/\bopen[ -]source\b/g, ' opensource '],
];

export function stem(w) {
  if (w.length < 4 || /\d/.test(w)) return w;
  let s = w;
  if (s.endsWith('ies') && s.length > 4) s = s.slice(0, -3) + 'y';
  else if (/(ss|x|ch|sh|zz)es$/.test(s)) s = s.slice(0, -2);
  else if (s.endsWith('s') && !/(ss|us|is)$/.test(s)) s = s.slice(0, -1);
  const cut = (n) => {
    s = s.slice(0, -n);
    if (/([bdgmnprt])\1$/.test(s)) s = s.slice(0, -1);
  };
  if (s.endsWith('ing') && s.length > 5 && /[aeiouy]/.test(s.slice(0, -3))) cut(3);
  else if (s.endsWith('ed') && s.length > 4 && /[aeiouy]/.test(s.slice(0, -2))) cut(2);
  if (s.length > 7) s = s.replace(/(ization|isation)$/, 'iz').replace(/ation$/, 'at').replace(/(ment|ness)$/, '').replace(/ility$/, 'l').replace(/ively$|ive$/, '');
  if (s.length > 5) s = s.replace(/(ally|ly)$/, '').replace(/(er|or)$/, '').replace(/ion$/, '').replace(/(ise|ize)$/, 'iz');
  if (s.length > 4) s = s.replace(/e$/, '');
  return s.length > 3 ? s.replace(/y$/, 'i') : s;
}

// Nobody describes a problem in more than this; pasted logs are cut here.
const MAX_TEXT = 2000;
const MAX_WORDS = 60;
const MAX_REPAIRS = 8;

const rawWords = (text) => {
  let t = ` ${String(text ?? '').slice(0, MAX_TEXT).toLowerCase().normalize('NFKC').replace(/[\u2019']/g, '')} `;
  for (const [re, to] of JOIN) t = t.replace(re, to);
  const out = [];
  for (const m of t.matchAll(/[a-z0-9]+|[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g)) {
    const w = m[0];
    // Chinese, Japanese and Korean have no spaces: index two-character pieces.
    if (w.charCodeAt(0) > 0x2fff && w.length > 1) for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2));
    else out.push(w);
  }
  return out;
};

/** True for requests made only of words like "the" or "how do I". */
export const isFiller = (text) => {
  const w = rawWords(text);
  return w.length > 0 && w.every((x) => FILLER.has(x));
};

/** Per-word results, forgotten once there are too many: requests must not fill the memory. */
const remember = (fn, max = 20000) => {
  const seen = new Map();
  return (word) => {
    let value = seen.get(word);
    if (value !== undefined) return value;
    value = fn(word);
    if (seen.size >= max) seen.clear();
    if (word.length < 40) seen.set(word, value);
    return value;
  };
};

const norm = remember((w) => stem(SAME.get(w) ?? w));
export const tokens = (text) => rawWords(text).filter((w) => !STOP.has(w) && (w.length > 1 || w.charCodeAt(0) > 127)).map(norm);

/**
 * Word meanings: unpacks search-words.json into text -> unit vector. Texts about
 * the same thing get similar vectors even when they share no words. A table
 * lookup and an average: no model runs, and nothing leaves the process.
 */
export function loadMeanings({ dims, pieces, scales, vectors }) {
  const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const ids = new Map(pieces.split(' ').map((p, i) => [p, i]));
  const packed = bytes(vectors);
  const s = bytes(scales);
  const table = new Float32Array(ids.size * dims);
  for (let i = 0; i < ids.size; i++) {
    const scale = (s[2 * i] + 256 * s[2 * i + 1]) / 65535 / 7;
    for (let d = 0; d < dims; d++) {
      const b = packed[(i * dims + d) >> 1];
      table[i * dims + d] = (((d & 1 ? b >> 4 : b) & 15) - 8) * scale;
    }
  }
  // Longest known piece first, as in BERT; nothing for a word that cannot be spelled out.
  const spell = remember((word) => {
    const found = [];
    for (let i = 0, j; i < word.length; i = j) {
      for (j = Math.min(word.length, i + 24); j > i && !ids.has((i ? '##' : '') + word.slice(i, j)); j--);
      if (j === i) return [];
      found.push(ids.get((i ? '##' : '') + word.slice(i, j)));
    }
    return found;
  });
  return (text) => {
    const v = new Float32Array(dims);
    const plain = String(text ?? '').slice(0, MAX_TEXT).toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '');
    for (const word of plain.match(/[a-z0-9]+/g) ?? []) {
      for (const id of spell(word)) for (let d = 0, at = id * dims; d < dims; d++) v[d] += table[at + d];
    }
    let sum = 0;
    for (let d = 0; d < dims; d++) sum += v[d] * v[d];
    if (!sum) return null;
    const len = Math.sqrt(sum);
    for (let d = 0; d < dims; d++) v[d] /= len;
    return v;
  };
}

const pairs = (toks) => toks.slice(1).map((t, i) => `${toks[i]} ${t}`);

/** Same or one slip away (two for long words): swapped, missing, extra or wrong letter. */
export function nearWord(a, b) {
  const max = Math.min(a.length, b.length) >= 8 ? 2 : 1;
  if (Math.abs(a.length - b.length) > max || a[0] !== b[0]) return false;
  let p2 = null;
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const r = [i];
    for (let j = 1; j <= b.length; j++) {
      r[j] = Math.min(p[j] + 1, r[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) r[j] = Math.min(r[j], p2[j - 2] + 1);
    }
    p2 = p;
    p = r;
  }
  return p[b.length] <= max;
}

// Tuned on practice requests only (see README, "Search"). Raising `none` or
// `floor` makes the search quieter; lowering them makes it say yes more often.
export const DEFAULTS = {
  k1: 1.2, b: 0.4, pair: 0.6, listing: 0.1, top: 8, decay: 0.9, request: 1.2, meaning: 0.8, none: 0.81, floor: 0.1, near: 0.5,
};

/**
 * items:    [{ id, fields: [[text, weight], ...], phrases: [text], raw: text }]
 * none:     phrases for needs nothing here serves.
 * requests: [[text, [item id, ...]]]: whole example requests with their right
 *           answers; no ids means nothing fits. They count more than phrases.
 * meaningOf: from loadMeanings(); without it only shared words count.
 */
export function buildIndex(items, none = [], requests = [], meaningOf = null, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const listing = new Map(); // term -> [[item, weighted tf]]
  const phraseTerms = new Map(); // term -> [phrase index]
  const phrases = []; // { item: index or -1, norm }
  const df = new Map();
  const add = (map, key, value) => (map.get(key) ?? map.set(key, []).get(key)).push(value);

  const lengths = items.map((item, i) => {
    const tf = new Map();
    let len = 0;
    for (const [text, weight] of item.fields) {
      const t = tokens(text);
      len += t.length;
      for (const w of t) tf.set(w, (tf.get(w) ?? 0) + weight);
      for (const w of new Set(pairs(t))) tf.set(w, Math.max(tf.get(w) ?? 0, weight));
    }
    for (const [w, n] of tf) add(listing, w, [i, n]);
    return len;
  });
  const avg = lengths.reduce((a, b) => a + b, 0) / (lengths.length || 1) || 1;

  const drafts = [];
  const addPhrase = (text, item, boost = 1) => {
    const t = tokens(text);
    if (!t.length) return;
    const terms = new Set([...t, ...pairs(t)]);
    drafts.push({ item, terms, boost, vector: meaningOf?.(text) });
    for (const w of terms) df.set(w, (df.get(w) ?? 0) + 1);
  };
  items.forEach((item, i) => (item.phrases ?? []).forEach((p) => addPhrase(p, i)));
  none.forEach((p) => addPhrase(p, -1));
  // A plugin nobody has written examples for: its own listing stands in.
  items.forEach((item, i) => {
    if (!item.phrases?.length) addPhrase(item.fields.slice(0, 3).map(([text]) => text).join('. '), i);
  });
  const place = new Map(items.map((item, i) => [item.id, i]));
  for (const [text, ids] of requests) {
    if (!ids.length) addPhrase(text, -1, o.request);
    for (const id of ids) if (place.has(id)) addPhrase(text, place.get(id), o.request);
  }

  const nPhrases = drafts.length || 1;
  const idfPhrase = (w) => Math.log(1 + nPhrases / ((df.get(w) ?? 0) + 0.5));
  const idfListing = (w) => {
    const n = listing.get(w)?.length ?? 0;
    return Math.log(1 + (items.length - n + 0.5) / (n + 0.5));
  };
  const weigh = (w) => idfPhrase(w) * (w.includes(' ') ? o.pair : 1);
  for (const d of drafts) {
    let sum = 0;
    for (const w of d.terms) sum += weigh(w) ** 2;
    phrases.push({ item: d.item, norm: Math.sqrt(sum) / d.boost });
    for (const w of d.terms) add(phraseTerms, w, phrases.length - 1);
  }

  // Someone added a plugin for a need that was on the "nothing here" list: those
  // examples now belong to it. Only for items that have no examples of their own.
  const covered = new Set(items.keys());
  const asked = new Set(requests.flatMap(([, ids]) => ids));
  items.forEach((item, i) => !item.phrases?.length && !asked.has(item.id) && covered.delete(i));
  if (covered.size < items.length) {
    drafts.forEach((d, p) => {
      if (d.item !== -1) return;
      const share = new Map();
      let total = 0;
      for (const w of d.terms) {
        if (w.includes(' ')) continue;
        const x = weigh(w) ** 2;
        total += x;
        for (const [i] of listing.get(w) ?? []) if (!covered.has(i)) share.set(i, (share.get(i) ?? 0) + x);
      }
      let owner = -1;
      let most = total / 2;
      for (const [i, x] of share) if (x > most) [owner, most] = [i, x];
      phrases[p].item = owner;
    });
  }

  const vocabulary = new Map(); // first letter -> known words, for typos
  for (const w of new Set([...listing.keys(), ...phraseTerms.keys()])) if (!w.includes(' ')) add(vocabulary, w[0], w);
  const weightOf = (w) => (df.get(w) ?? 0) + (listing.get(w)?.length ?? 0);
  const known = (w) => listing.has(w) || phraseTerms.has(w);
  /** While someone is still typing, read a half word as the commonest word it starts. */
  const complete = (w) => {
    if (w.length < 3 || known(w)) return w;
    let best = w;
    let most = 0;
    for (const v of vocabulary.get(w[0]) ?? []) if (v.startsWith(w) && weightOf(v) > most) [best, most] = [v, weightOf(v)];
    return best;
  };
  const fix = remember((w) => {
    if (w.length < 5 || w.length > 24 || known(w) || /\d/.test(w)) return w;
    let best = w;
    let most = 0;
    for (const v of vocabulary.get(w[0]) ?? []) if (v.length > 3 && weightOf(v) > most && nearWord(w, v)) [best, most] = [v, weightOf(v)];
    return best;
  }, 5000);

  // Example vectors in one block of memory, already scaled by how much they count.
  const width = drafts.find((d) => d.vector)?.vector.length ?? 0;
  const matrix = new Float32Array(drafts.length * width);
  drafts.forEach((d, p) => {
    for (let k = 0; d.vector && k < width; k++) matrix[p * width + k] = d.vector[k] * d.boost;
    d.vector = null;
    d.terms = null;
  });

  const spread = Array.from({ length: o.top }, (_, i) => o.decay ** i).reduce((a, b) => a + b, 0);

  /** Every item's scores for one request, best first. No cut-off applied. */
  function score(query, typing = false) {
    const raw = tokens(query).slice(0, MAX_WORDS);
    if (typing && raw.length && !/\s$/.test(query)) raw.push(complete(raw.pop()));
    // Comparing a word with the whole vocabulary is the slow part, and this server is public.
    let repairs = MAX_REPAIRS;
    const words = raw.map((w) => (known(w) || repairs-- > 0 ? fix(w) : w));
    const terms = new Set([...words, ...pairs(words)]);
    const text = new Float64Array(items.length);
    for (const w of terms) {
      const hits = listing.get(w);
      if (!hits) continue;
      const idf = idfListing(w) * (w.includes(' ') ? o.pair : 1);
      for (const [i, n] of hits) text[i] += (idf * n * (o.k1 + 1)) / (n + o.k1 * (1 - o.b + (o.b * lengths[i]) / avg));
    }
    let qnorm = 0;
    let ceiling = 0;
    const dots = new Map();
    for (const w of terms) {
      const x = weigh(w) ** 2;
      qnorm += x;
      if (!w.includes(' ')) ceiling += Math.log(1 + items.length) * (o.k1 + 1);
      for (const p of phraseTerms.get(w) ?? []) dots.set(p, (dots.get(p) ?? 0) + x);
    }
    qnorm = Math.sqrt(qnorm) || 1;
    const near = new Map(); // item -> similarities
    for (const [p, dot] of dots) add(near, phrases[p].item, dot / (qnorm * phrases[p].norm));
    const alike = new Map();
    const qv = words.length ? meaningOf?.(query) : null;
    if (qv) {
      const n = qv.length;
      for (let p = 0; p < drafts.length; p++) {
        let dot = 0;
        for (let d = 0, at = p * n; d < n; d++) dot += qv[d] * matrix[at + d];
        if (dot > 0.2) add(alike, phrases[p].item, dot);
      }
    }
    const blend = (list) => {
      if (!list) return 0;
      list.sort((a, b) => b - a);
      let s = 0;
      for (let i = 0; i < Math.min(o.top, list.length); i++) s += list[i] * o.decay ** i;
      return s / spread;
    };
    const closeness = (i) => blend(near.get(i)) + o.meaning * blend(alike.get(i));
    const none = closeness(-1);
    const ranked = items
      .map((item, i) => {
        const phrase = closeness(i);
        const listed = ceiling ? text[i] / ceiling : 0;
        return { item, phrase, listed, score: phrase + o.listing * listed };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score);
    return { words, none, ranked };
  }

  return { items, score, options: o };
}

/** Apply the cut-offs: [] when the evidence is thin or the request is closer to something nobody here offers. */
export function decide({ none, ranked }, o = DEFAULTS) {
  const best = ranked[0];
  if (!best || best.score < o.floor || best.score < none * o.none) return [];
  return ranked.filter((r) => r.score >= best.score * o.near);
}

/**
 * Which items are asked for by name? "install rule-audit", "rule audit plugin", "rule-audit@sigistry".
 * Names are plain words ("records", "code review"), so unless the name is the whole
 * request or is written with its hyphen, the request must also say install or plugin.
 */
function namedIn(q) {
  const asksForOne = ASKS_FOR_ONE.test(q);
  const pad = (s) => ` ${s} `;
  const hyphened = pad(q.replace(/[^\p{L}\p{N}-]+/gu, ' '));
  const spacedOut = pad(q.replace(/[^\p{L}\p{N}]+/gu, ' '));
  return (name) => {
    const plain = name.toLowerCase();
    const flat = plain.replace(/[-_]/g, ' ');
    if (q === plain || q === flat) return true;
    if (plain.includes('-') && hyphened.includes(pad(plain))) return true;
    if (!asksForOne || !spacedOut.includes(pad(flat))) return false;
    return ['install', 'the', 'use'].some((w) => spacedOut.includes(` ${w} ${flat} `)) || ['plugin', 'skill', 'sigistry'].some((w) => spacedOut.includes(` ${flat} ${w} `));
  };
}
const ASKS_FOR_ONE = /\b(install|plugins?|skills?)\b|@sigistry\b/;

/**
 * Search one index. Order of business:
 *  - an empty query returns everything, in catalog order;
 *  - items asked for by name come first, then ranked matches;
 *  - then listings that contain the request word for word, so what the old
 *    substring search found is not lost (author names, ids, half-typed words).
 *    Single letters and filler ("the") only match this way while typing.
 */
export function search(index, query, { typing = false } = {}) {
  const q = String(query ?? '').slice(0, MAX_TEXT).toLowerCase().trim();
  if (!q) return index.items.slice();
  const hits = decide(index.score(q, typing), index.options).map((r) => r.item);
  const isNamed = namedIn(q);
  const named = index.items.filter((i) => isNamed(i.id) || (i.name && i.name !== i.id && isNamed(i.name)));
  const vague = q.length < 2 || isFiller(q);
  const literal = vague && !typing ? [] : index.items.filter((i) => i.raw.includes(q));
  return [...new Set([...named, ...hits, ...literal])];
}

const listOf = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const spaced = (s) => String(s ?? '').replace(/[-_/]/g, ' ');
const stemOf = (path) => spaced(String(path).split('/').pop().replace(/\.md$/, ''));

/** Skill id that is unique across the catalog: two plugins may ship a skill with the same name. */
export const skillId = (s) => `${s.plugin}/${s.name}`;

const pluginIdOf = (s) => String(s.plugin ?? '').toLowerCase().replace(/\s+/g, '-');

/**
 * Build both indexes from the marketplace data.
 * plugins: [{ id, name, description, tags, commands, author }], skills: skills.json entries,
 * phrases: search-phrases.json: { plugins: {id: [phrase]}, skills: {"plugin/skill": [phrase]},
 *          none: {topic: [phrase]}, requests: [[request, [plugin or "plugin/skill", ...]]] }.
 * words: search-words.json, or what loadMeanings() made of it.
 */
export function buildCatalogIndex(plugins, skills = [], phrases = {}, words = null, options = {}) {
  const meaningOf = typeof words === 'function' ? words : words && loadMeanings(words);
  const byPlugin = new Map();
  for (const s of skills) {
    const id = pluginIdOf(s);
    (byPlugin.get(id) ?? byPlugin.set(id, []).get(id)).push(s);
  }
  const forPlugin = phrases.plugins ?? {};
  const forSkill = phrases.skills ?? {};
  const none = Object.values(phrases.none ?? {}).flat();
  const requests = phrases.requests ?? [];
  const forPlugins = requests.map(([text, ids]) => [text, [...new Set(ids.map((id) => id.split('/')[0]))]]);
  // A request answered by a plugin but by no particular skill teaches the skill index nothing.
  const forSkills = requests.map(([text, ids]) => [text, ids.filter((id) => id.includes('/'))]).filter(([, ids], i) => ids.length || !requests[i][1].length);

  const pluginItems = plugins.map((p) => {
    const own = byPlugin.get(p.id) ?? [];
    // Plugins with dozens of skills would otherwise win on sheer volume.
    const w = own.length > 5 ? 0.3 : 0.8;
    return {
      id: p.id, name: p.name, value: p,
      raw: [p.name, spaced(p.name), p.description, ...listOf(p.tags), p.author?.name].filter(Boolean).join(' ').toLowerCase(),
      fields: [
        [spaced(p.name), 3], [listOf(p.tags).join(' , '), 2], [p.description, 1.5], [listOf(p.commands).map(stemOf).join(' , '), 1],
        ...own.map((s) => [`${spaced(s.name)} ${s.description ?? ''}`, w]),
      ],
      phrases: [...(forPlugin[p.id] ?? []), ...own.flatMap((s) => forSkill[skillId(s)] ?? [])],
    };
  });
  const skillItems = skills.map((s) => {
    const siblings = byPlugin.get(pluginIdOf(s)).length;
    return {
      id: skillId(s), name: s.name, value: s,
      raw: [s.name, spaced(s.name), s.description].filter(Boolean).join(' ').toLowerCase(),
      fields: [[spaced(s.name), 3], [s.description, 1.5], [spaced(s.plugin), 0.5]],
      phrases: [...(forSkill[skillId(s)] ?? []), ...(siblings === 1 ? forPlugin[s.plugin] ?? [] : [])],
    };
  });
  // Each index is built on first use: a page that searches only plugins never pays for skills.
  let forPluginSearch;
  let forSkillSearch;
  return {
    get plugins() {
      return (forPluginSearch ??= buildIndex(pluginItems, none, forPlugins, meaningOf, options));
    },
    get skills() {
      return (forSkillSearch ??= buildIndex(skillItems, none, forSkills, meaningOf, { none: 0.77, ...options }));
    },
  };
}
