import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildCatalogIndex, isFiller, nearWord, search, stem, tokens } from '../src/search.js';
import { index, oldPluginSearch, oldSkillSearch, phrases, plugins, skills, words as meanings } from './helpers.mjs';

const find = (q, o) => search(index.plugins, q, o).map((i) => i.id);
const findSkills = (q, o) => search(index.skills, q, o).map((i) => i.id);

test('plain requests find the right plugin', () => {
  for (const [q, id] of [
    ['database migration', 'sql-safety-net'],
    ['customers are being charged twice when the network is slow', 'api-contract-keeper'],
    ['a customer who uses a screen reader cannot get through our signup form', 'a11y-i18n-remediator'],
    ['kuberntes pod keeps restarting', 'ci-incident-medic'],
  ]) assert.ok(find(q).slice(0, 5).includes(id), `${q} -> ${find(q).slice(0, 5)}`);
});

test('nothing fits: the result is empty', () => {
  for (const q of ['our cloud bill jumped 60% last month', 'book me a flight to lisbon', 'zxqv blorp', 'the', '???']) {
    assert.deepEqual(find(q), [], q);
  }
});

test('an empty query lists the whole catalog', () => {
  for (const q of ['', '   ', undefined, null]) assert.equal(find(q).length, plugins.length);
  assert.equal(findSkills('').length, skills.length);
});

test('every single word that found something in the old search still finds all of it', () => {
  const words = new Set();
  for (const p of plugins) for (const w of `${p.name} ${p.description} ${p.tags.join(' ')}`.toLowerCase().match(/[\p{L}\p{N}-]{2,}/gu)) words.add(w);
  for (const s of skills) for (const w of `${s.name} ${s.description}`.toLowerCase().match(/[\p{L}\p{N}-]{2,}/gu)) words.add(w);
  assert.ok(words.size > 2000);
  for (const w of words) {
    if (isFiller(w)) continue; // "the", "with": matching them was never useful
    const now = new Set(find(w));
    for (const id of oldPluginSearch(w)) assert.ok(now.has(id), `plugin ${id} lost for "${w}"`);
    const nowSkills = new Set(findSkills(w));
    for (const id of oldSkillSearch(w)) assert.ok(nowSkills.has(id), `skill ${id} lost for "${w}"`);
  }
});

test('a plugin or skill asked for by name comes first', () => {
  for (const p of plugins) {
    assert.equal(find(p.id)[0], p.id);
    assert.equal(find(p.id.replaceAll('-', ' '))[0], p.id);
  }
  for (const s of skills) assert.equal(findSkills(s.name)[0].split('/')[1], s.name);
});

test('a plugin or skill named inside a request comes first', () => {
  for (const { id } of plugins) {
    for (const q of [`install ${id}`, `${id} plugin`, `install the ${id.replaceAll('-', ' ')} plugin`, `${id}@sigistry`, `/plugin install ${id}@sigistry`]) assert.equal(find(q)[0], id, q);
  }
  for (const s of skills) assert.ok(findSkills(`use the ${s.name} skill`).slice(0, 4).includes(`${s.plugin}/${s.name}`), s.name);
  assert.notEqual(find('move old customer records to another database')[0], 'records');
});

test('while typing, the first letters still show something', () => {
  for (const q of ['d', 'do', 'me', 'first']) assert.ok(find(q, { typing: true }).length > 0, q);
});

test('half-typed words work while typing', () => {
  assert.ok(find('database migrat', { typing: true }).includes('sql-safety-net'));
  assert.ok(find('kubern', { typing: true }).includes('ci-incident-medic'));
});

test('a plugin with no phrases yet is found by its own listing', () => {
  const added = { id: 'terraform-guard', name: 'terraform-guard', description: 'Reviews terraform plans for destructive changes before you apply them', tags: ['terraform', 'infrastructure'] };
  const grown = buildCatalogIndex([...plugins, added], skills, phrases, meanings).plugins;
  assert.equal(search(grown, 'review my terraform plan before I apply it')[0]?.id, 'terraform-guard');
  assert.equal(search(grown, 'terraform')[0].id, 'terraform-guard');
});

test('words are normalised the same way in requests and listings', () => {
  assert.equal(stem('migrations'), stem('migration'));
  assert.equal(stem('restarting'), stem('restarts'));
  assert.deepEqual(tokens('PRs'), tokens('pull requests'));
  assert.ok(nearWord('kuberntes', 'kubernetes'));
  assert.ok(!nearWord('react', 'redis'));
});

test('phrases only name plugins and skills that exist', () => {
  const known = new Set([...plugins.map((p) => p.id), ...skills.map((s) => `${s.plugin}/${s.name}`)]);
  for (const id of [...Object.keys(phrases.plugins), ...Object.keys(phrases.skills), ...phrases.requests.flatMap(([, ids]) => ids)]) assert.ok(known.has(id), id);
});

test('odd input neither crashes nor hangs', () => {
  for (const q of ['a'.repeat(50000), 'word '.repeat(20000), '(((', '\\', '\u0000', '画个流程图', '🙂', '<script>', '__proto__', 'constructor']) {
    const t = performance.now();
    assert.ok(Array.isArray(find(q)));
    assert.ok(performance.now() - t < 1000, `slow on ${q.slice(0, 20)}`);
  }
  assert.ok(findSkills('画个流程图').includes('flowforge-skill/FlowForge'));
});

const benchmark = JSON.parse(readFileSync(new URL('./requests.json', import.meta.url), 'utf8'));
for (const name of ['requests', 'unusual']) {
  test(`the benchmark keeps its goals: ${name}`, () => {
    const fits = benchmark[name].filter((r) => r.right.length);
    const none = benchmark[name].filter((r) => !r.right.length);
    const times = [];
    const run = (q) => {
      const t = performance.now();
      const r = find(q).slice(0, 5);
      times.push(performance.now() - t);
      return r;
    };
    const hit = fits.filter((r) => run(r.text).some((id) => r.right.includes(id))).length;
    const empty = none.filter((r) => run(r.text).length === 0).length;
    const p95 = times.sort((x, y) => x - y)[Math.floor(times.length * 0.95)];
    console.log(`${name}: top five ${hit}/${fits.length}, empty ${empty}/${none.length}, 95% within ${p95.toFixed(2)} ms`);
    assert.ok(hit / fits.length >= 0.85);
    assert.ok(empty / none.length >= 0.8);
    assert.ok(p95 < 20);
  });
}

test('benchmark requests were not copied into the example phrases', () => {
  const known = new Set([...phrases.requests.map(([t]) => t), ...['plugins', 'skills', 'none'].flatMap((k) => Object.values(phrases[k]).flat())].map((t) => t.toLowerCase()));
  // The first set shares 8 stock phrases with the examples by coincidence (see BENCHMARK.md).
  assert.ok(benchmark.requests.filter((r) => known.has(r.text.toLowerCase())).length <= 8);
  assert.equal(benchmark.unusual.filter((r) => known.has(r.text.toLowerCase())).length, 0);
});

test('a long request of made-up words stays cheap', () => {
  const junk = Array.from({ length: 24 }, (_, k) => Array.from({ length: 500 }, (_, i) => `s${(i * 7919 + k * 104729).toString(36).replace(/\d/g, 'e')}ab`).join(' '));
  const t = performance.now();
  for (const q of junk) find(q);
  const each = (performance.now() - t) / junk.length;
  console.log(`made-up words: ${each.toFixed(1)} ms each`);
  assert.ok(each < 40);
});

test('listing fields that are a string instead of a list do no harm', () => {
  const odd = buildCatalogIndex([{ id: 'odd-one', name: 'odd-one', description: 'x', tags: 'terraform', commands: './commands/' }], [], phrases, meanings);
  assert.equal(search(odd.plugins, 'terraform')[0].id, 'odd-one');
});

test('still fast with 10,000 plugins', () => {
  const many = Array.from({ length: 10000 }, (_, i) => {
    const p = plugins[i % plugins.length];
    return i < plugins.length ? p : { ...p, id: `${p.id}-${i}`, name: `${p.name}-${i}` };
  });
  const big = buildCatalogIndex(many, skills, phrases, meanings).plugins;
  const times = phrases.requests.slice(0, 100).map(([q]) => {
    const t = performance.now();
    search(big, q);
    return performance.now() - t;
  }).sort((a, b) => a - b);
  console.log(`10,000 plugins: 95% within ${times[95].toFixed(1)} ms`);
  assert.ok(times[95] < 150); // generous: shared CI machines are slow
});
