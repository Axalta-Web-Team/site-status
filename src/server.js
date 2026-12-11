import http from 'node:http';
import { loadConfig } from './config.js';
import { Monitor } from './monitor.js';

export function createApp(monitor, { corsOrigin = '*' } = {}) {
  const baseHeaders = {
    'access-control-allow-origin': corsOrigin,
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'cache-control': 'no-store',
  };

  const json = (res, code, body) => {
    res.writeHead(code, { ...baseHeaders, 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body, null, 2));
  };

  const routes = {
    '/': (req, res) =>
      json(res, 200, {
        name: 'site-status-api',
        endpoints: {
          'GET /status': 'Status atual de todos os sites e resumo geral',
          'GET /status/:id': 'Status de um site com o histórico recente',
          'GET /events': 'Atualizações em tempo real (Server-Sent Events)',
          'GET /health': 'Saúde da própria API',
        },
        sites: monitor.snapshot().sites.map(({ id, name, url }) => ({ id, name, url })),
      }),

    '/health': (req, res) => json(res, 200, { ok: true, uptimeSeconds: Math.round(process.uptime()) }),

    '/status': async (req, res) => {
      await monitor.ensureFresh();
      json(res, 200, monitor.snapshot());
    },

    '/events': (req, res) => {
      res.writeHead(200, {
        ...baseHeaders,
        'content-type': 'text/event-stream; charset=utf-8',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      const send = (data) => res.write(`event: status\ndata: ${JSON.stringify(data)}\n\n`);
      res.write('retry: 5000\n\n');
      send(monitor.snapshot());
      monitor.on('update', send);
      // Comentário periódico para proxies não fecharem a conexão ociosa.
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
      req.on('close', () => {
        clearInterval(ping);
        monitor.off('update', send);
      });
    },
  };

  return async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, baseHeaders);
        return res.end();
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return json(res, 405, { error: 'Método não permitido' });
      }

      const { pathname } = new URL(req.url, 'http://localhost');
      const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

      if (routes[path]) return await routes[path](req, res);

      const match = path.match(/^\/status\/([a-z0-9-]+)$/);
      if (match) {
        await monitor.ensureFresh();
        const site = monitor.site(match[1]);
        return site ? json(res, 200, site) : json(res, 404, { error: `Site "${match[1]}" não encontrado` });
      }

      json(res, 404, { error: 'Rota não encontrada' });
    } catch (err) {
      console.error(err);
      if (!res.headersSent) json(res, 500, { error: 'Erro interno' });
      else res.end();
    }
  };
}

// Só sobe o servidor quando o arquivo é executado diretamente (não nos testes).
if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  const monitor = new Monitor(config);

  monitor.on('update', ({ overall, summary }) => {
    console.log(`[check] ${overall} — up ${summary.up}, degraded ${summary.degraded}, down ${summary.down}`);
  });

  const server = http.createServer(createApp(monitor, config));
  server.listen(config.port, '0.0.0.0', () => {
    console.log(`site-status-api ouvindo na porta ${config.port}`);
    console.log(`Monitorando ${config.sites.length} sites a cada ${config.intervalMs / 1000}s`);
    monitor.start();
  });

  const shutdown = () => {
    monitor.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
