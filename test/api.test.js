import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Monitor } from '../src/monitor.js';
import { createApp } from '../src/server.js';
import { normalizeSites } from '../src/config.js';

let fake, api, monitor, fakeUrl, apiUrl;
let flakyCalls = 0;

const listen = (server) =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));

before(async () => {
  // Servidor falso que simula cada situação.
  fake = http.createServer((req, res) => {
    if (req.url === '/ok') return res.end('ok');
    if (req.url === '/redirect') { res.writeHead(301, { location: '/ok' }); return res.end(); }
    if (req.url === '/slow') return setTimeout(() => res.end('slow'), 300);
    if (req.url === '/error') { res.writeHead(500); return res.end(); }
    if (req.url === '/flaky') { // falha 1 vez, depois responde: não pode marcar "down"
      flakyCalls += 1;
      if (flakyCalls === 1) { res.writeHead(503); return res.end(); }
      return res.end('ok');
    }
    if (req.url === '/hang') return; // nunca responde → timeout
  });
  fakeUrl = await listen(fake);

  monitor = new Monitor({
    sites: normalizeSites([
      { id: 'ok', name: 'OK', url: `${fakeUrl}/ok` },
      { id: 'redirect', url: `${fakeUrl}/redirect` },
      { id: 'slow', url: `${fakeUrl}/slow` },
      { id: 'error', url: `${fakeUrl}/error` },
      { id: 'flaky', url: `${fakeUrl}/flaky` },
      { id: 'hang', url: `${fakeUrl}/hang` },
      { id: 'nodns', url: 'http://does-not-exist.invalid/' },
    ]),
    intervalMs: 60_000,
    timeoutMs: 400,
    slowThresholdMs: 150,
    historySize: 3,
    retryDelayMs: 10,
  });
  api = http.createServer(createApp(monitor));
  apiUrl = await listen(api);
});

after(() => {
  monitor.stop();
  api.close();
  fake.closeAllConnections();
  fake.close();
});

const get = async (path) => {
  const res = await fetch(apiUrl + path);
  return { res, body: res.headers.get('content-type')?.includes('json') ? await res.json() : null };
};

test('GET /status verifica na primeira chamada e classifica cada site', async () => {
  const { res, body } = await get('/status');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const byId = Object.fromEntries(body.sites.map((s) => [s.id, s]));

  assert.equal(byId.ok.status, 'up');
  assert.equal(byId.ok.statusCode, 200);
  assert.equal(byId.redirect.status, 'up');
  assert.equal(byId.slow.status, 'degraded');
  assert.equal(byId.error.status, 'down');
  assert.equal(byId.error.error, 'HTTP 500');
  assert.equal(byId.flaky.status, 'up', 'uma falha isolada é confirmada antes de marcar down');
  assert.equal(byId.hang.status, 'down');
  assert.match(byId.hang.error, /Timeout/);
  assert.equal(byId.nodns.status, 'down');

  assert.equal(body.overall, 'partial_outage');
  assert.deepEqual(body.summary, { total: 7, up: 3, degraded: 1, down: 3, unknown: 0 });
  assert.ok(body.lastRunAt);
});

test('GET /status/:id traz histórico limitado e uptime', async () => {
  await monitor.runChecks();
  await monitor.runChecks();
  await monitor.runChecks(); // 4 rodadas no total; histórico guarda só 3
  const { body } = await get('/status/ok');
  assert.equal(body.history.length, 3);
  assert.equal(body.uptimePercent, 100);
  assert.equal(body.checks, 3);

  const err = await get('/status/error');
  assert.equal(err.body.uptimePercent, 0);
});

test('rotas desconhecidas e site inexistente devolvem 404', async () => {
  assert.equal((await get('/status/nao-existe')).res.status, 404);
  assert.equal((await get('/qualquer')).res.status, 404);
});

test('GET /health e GET / respondem', async () => {
  assert.equal((await get('/health')).body.ok, true);
  assert.equal((await get('/')).body.sites.length, 7);
});

test('GET /events envia o status atual e as atualizações', async () => {
  const controller = new AbortController();
  const res = await fetch(apiUrl + '/events', { signal: controller.signal });
  assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const readUntil = async (n) => {
    while ((text.match(/event: status/g) || []).length < n) {
      const { value } = await reader.read();
      text += decoder.decode(value);
    }
  };
  await readUntil(1); // snapshot inicial
  monitor.runChecks();
  await readUntil(2); // atualização após nova rodada
  controller.abort();
  assert.equal(monitor.listenerCount('update') <= 1, true);
});

test('config: aceita lista de URLs e gera ids', () => {
  const sites = normalizeSites(['https://www.axalta.com/', 'https://www.colorsystem.info/']);
  assert.deepEqual(sites.map((s) => s.id), ['axalta', 'colorsystem']);
  assert.throws(() => normalizeSites(['ftp://x.com']));
  assert.throws(() => normalizeSites([]));
});
