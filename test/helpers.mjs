import { readFileSync } from 'node:fs';
import { buildCatalogIndex } from '../src/search.js';

const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

// A copy of the public catalog of 24 December 2026, so tests need no network
// and give the same answer every time.
export const catalog = json('./fixtures/catalog.json');
export const phrases = json('../src/search-phrases.json');
export const words = json('../src/search-words.json');
export const skills = catalog.skills.skills;
export const plugins = catalog.marketplace.plugins.map((p) => ({ ...p, id: p.name, tags: p.keywords ?? [] }));
export const index = buildCatalogIndex(plugins, skills, phrases, words);

// The search this one replaced: the whole request must appear word for word.
const oldText = (p) => [p.name, p.description, ...p.tags, p.author?.name].filter(Boolean).join(' ').toLowerCase();
export const oldPluginSearch = (q) => plugins.filter((p) => oldText(p).includes(q.toLowerCase().trim())).map((p) => p.id);
export const oldSkillSearch = (q) => {
  const t = q.toLowerCase().trim();
  return skills.filter((s) => s.name.toLowerCase().includes(t) || (s.description ?? '').toLowerCase().includes(t)).map((s) => `${s.plugin}/${s.name}`);
};

/** Serve the fixture in place of GitHub; any other outside address fails the test. */
export function stubGitHub() {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url?.url ?? url);
    if (/^http:\/\/(localhost|127\.0\.0\.1)/.test(u)) return real(url, init);
    const reply = (body) => new Response(body, { status: 200 });
    if (u.endsWith('/marketplace.json')) return reply(JSON.stringify(catalog.marketplace));
    if (u.endsWith('/skills.json')) return reply(JSON.stringify(catalog.skills));
    if (u.endsWith('/verified.json')) return reply(JSON.stringify(catalog.verified));
    if (u.startsWith('https://raw.githubusercontent.com/') && u.endsWith('/SKILL.md')) return reply(`source of ${u}`);
    throw new Error(`unexpected request to ${u}`);
  };
}
