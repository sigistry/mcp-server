import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { skills, stubGitHub } from './helpers.mjs';

let base;
let server;
let client;

before(async () => {
  stubGitHub();
  process.env.PORT = '0';
  ({ server } = await import('../src/index.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  server.close();
});

const call = async (name, args) => {
  const r = await client.callTool({ name, arguments: args });
  return { ...r, json: JSON.parse(r.content[0].text) };
};
const get = async (path) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
};

test('search_plugins answers a plain request, best match first', async () => {
  const r = await call('search_plugins', { query: 'database migration' });
  assert.equal(r.structuredContent.results[0].id, 'sql-safety-net');
  assert.deepEqual(r.json, r.structuredContent.results);
  assert.equal(r.structuredContent.message, undefined);
});

test('search tools say so when nothing fits', async () => {
  for (const name of ['search_plugins', 'search_skills']) {
    const r = await call(name, { query: 'our cloud bill jumped 60% last month' });
    assert.deepEqual(r.json, []);
    assert.match(r.structuredContent.message, /Nothing in the Sigistry catalog fits/);
    assert.match(r.content[1].text, /Do not install/);
  }
});

test('category still filters, with and without a query', async () => {
  const all = await call('search_plugins', { category: 'database' });
  assert.deepEqual(all.json.map((p) => p.id), ['sql-safety-net']);
  assert.deepEqual((await call('search_plugins', { query: 'database migration', category: 'git' })).json, []);
});

test('a filter that hides every match is named as the reason', async () => {
  const r = await call('search_plugins', { query: 'database migration', category: 'git' });
  assert.match(r.structuredContent.message, /filter "git"/);
});

test('huge batches are refused', async () => {
  const batch = Array.from({ length: 21 }, (_, id) => ({ jsonrpc: '2.0', id, method: 'ping' }));
  const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify(batch) });
  assert.equal(res.status, 400);
});

test('the REST API gives the same order as the MCP tools', async () => {
  const q = 'accessibility problems in our forms';
  const rest = await get(`/v1/plugins?q=${encodeURIComponent(q)}`);
  const mcp = await call('search_plugins', { query: q });
  assert.deepEqual(rest.body.plugins.slice(0, 15).map((p) => p.id), mcp.json.map((p) => p.id));
  assert.equal(rest.body.plugins[0].searchableText, undefined);
  const nothing = await get(`/v1/plugins?q=${encodeURIComponent('our cloud bill jumped 60% last month')}`);
  assert.equal(nothing.body.total, 0);
  const page = await get('/v1/plugins?limit=5&offset=40');
  assert.equal(page.body.total, 43);
  assert.equal(page.body.count, 3);
});

test('all skills can be fetched by the id that search returns, each with its own source', async () => {
  for (const s of skills) {
    const { status, body } = await get(`/v1/skills/${s.plugin}/${encodeURIComponent(s.name)}`);
    assert.equal(status, 200, s.name);
    assert.equal(body.id, `${s.plugin}/${s.name}`);
    assert.ok(body.source.includes(`/${s.path}/SKILL.md`), body.source);
  }
});

test('get_skill: any letter case, unique id, and same-named skills', async () => {
  assert.equal((await call('get_skill', { name: 'FlowForge' })).structuredContent.name, 'FlowForge');
  assert.equal((await call('get_skill', { name: 'flowforge' })).structuredContent.name, 'FlowForge');
  assert.equal((await call('get_skill', { name: 'kit-explain-diff/run' })).structuredContent.plugin, 'kit-explain-diff');
  assert.equal((await call('get_skill', { name: 'run', plugin: 'kit-storekit-check' })).structuredContent.plugin, 'kit-storekit-check');
  const bare = (await call('get_skill', { name: 'run' })).structuredContent;
  assert.deepEqual(bare.sameName, ['kit-explain-diff/run', 'kit-storekit-check/run']);
  assert.equal((await call('get_skill', { name: 'no-such-skill' })).isError, true);
  assert.equal((await get('/v1/skills/no-such-skill')).status, 404);
  assert.equal((await get('/v1/skills/run?plugin=kit-explain-diff')).body.plugin, 'kit-explain-diff');
});

test('verify_plugin returns reference data, never something to run', async () => {
  const tool = (await client.listTools()).tools.find((t) => t.name === 'verify_plugin');
  assert.doesNotMatch(JSON.stringify(tool), /download the script|follow the returned|run it against/i);
  // Clients that still send the old pluginPath argument keep working.
  const result = (await call('verify_plugin', { pluginPath: '/tmp/x' })).structuredContent;
  assert.equal(result.checks.length, 8);
  assert.equal(result.commands, undefined);
  assert.equal(result.steps, undefined);
  assert.doesNotMatch(JSON.stringify(result), /curl |iwr |git clone|&& ?node|raw\.githubusercontent/);
});

test('other tools and routes still answer', async () => {
  assert.ok((await client.listTools()).tools.length >= 8);
  assert.equal((await call('get_plugin', { id: 'sql-safety-net' })).structuredContent.id, 'sql-safety-net');
  assert.equal((await call('list_categories', {})).structuredContent.total, 43);
  assert.equal((await get('/health')).body.ok, true);
  assert.ok((await get('/v1/openapi.json')).body.paths['/v1/skills/{plugin}/{name}']);
});
