// GitHub is unreachable or answers nonsense before anything was ever loaded.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { catalog } from './helpers.mjs';

let answer = {};
globalThis.fetch = async (url) => {
  const name = String(url).split('/').pop();
  if (!(name in answer)) throw new Error('unreachable');
  return new Response(JSON.stringify(answer[name]));
};
const { buildServer } = await import('../src/server.js');
const client = new Client({ name: 'test', version: '1.0.0' });
const [a, b] = InMemoryTransport.createLinkedPair();
await buildServer().connect(a);
await client.connect(b);
const ask = async (name, query) => (await client.callTool({ name, arguments: { query } })).structuredContent;

test('nothing loaded: says so, and does not claim that nothing fits', async () => {
  for (const tool of ['search_plugins', 'search_skills']) {
    const r = await ask(tool, 'database migration');
    assert.deepEqual(r.results, []);
    assert.match(r.message, /could not be loaded/);
  }
});

test('plugins are found even when the skills list is broken', async () => {
  answer = { 'marketplace.json': catalog.marketplace, 'skills.json': { skills: {} } };
  assert.equal((await ask('search_plugins', 'database migration')).results[0].id, 'sql-safety-net');
  assert.match((await ask('search_skills', 'database migration')).message, /could not be loaded/);
});

test('and everything works once GitHub is back', async () => {
  answer = { 'marketplace.json': catalog.marketplace, 'skills.json': catalog.skills };
  const r = await ask('search_skills', 'database migration');
  assert.equal(r.results[0].plugin, 'sql-safety-net');
  assert.equal(r.message, undefined);
});
