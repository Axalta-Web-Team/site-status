import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function int(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Variável ${name} inválida: "${raw}"`);
  }
  return value;
}

function slug(text) {
  return text
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

// Aceita uma lista de objetos { id, name, url } ou de strings (só a URL).
export function normalizeSites(list) {
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('A lista de sites precisa ser um array com pelo menos um item');
  }
  const seen = new Set();
  return list.map((item, index) => {
    const entry = typeof item === 'string' ? { url: item } : { ...item };
    if (!entry.url) throw new Error(`Site na posição ${index} está sem "url"`);
    const parsed = new URL(entry.url); // lança erro se a URL for inválida
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error(`URL não é http(s): ${entry.url}`);
    }
    const id = entry.id ? slug(String(entry.id)) : slug(parsed.hostname.split('.').slice(-2, -1)[0] || parsed.hostname);
    if (seen.has(id)) throw new Error(`id repetido: "${id}"`);
    seen.add(id);
    return { id, name: entry.name || parsed.hostname, url: parsed.toString() };
  });
}

function loadSites() {
  // 1) Variável SITES (JSON) tem prioridade — permite mudar a lista pelo painel do Render.
  if (process.env.SITES) {
    return normalizeSites(JSON.parse(process.env.SITES));
  }
  // 2) Senão, lê o arquivo sites.json (ou o caminho em SITES_FILE).
  const file = process.env.SITES_FILE || path.join(rootDir, 'sites.json');
  return normalizeSites(JSON.parse(readFileSync(file, 'utf8')));
}

export function loadConfig() {
  const intervalSeconds = int('CHECK_INTERVAL_SECONDS', 60);
  return {
    port: int('PORT', 3000),
    intervalMs: intervalSeconds * 1000,
    timeoutMs: int('REQUEST_TIMEOUT_MS', 10_000),
    slowThresholdMs: int('SLOW_THRESHOLD_MS', 3_000),
    // Por padrão guarda 24 h de histórico por site.
    historySize: int('HISTORY_SIZE', Math.ceil((24 * 3600) / intervalSeconds)),
    corsOrigin: process.env.CORS_ORIGIN || '*',
    sites: loadSites(),
  };
}
