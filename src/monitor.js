import { EventEmitter } from 'node:events';

const USER_AGENT =
  'Mozilla/5.0 (compatible; SiteStatusAPI/1.0; +https://github.com/poloik007/site-status-api)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Faz uma requisição GET e mede o tempo até chegarem os cabeçalhos.
 * Segue redirecionamentos. Nunca lança erro: devolve sempre um resultado.
 */
export async function probe(url, { timeoutMs }) {
  const started = performance.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'user-agent': USER_AGENT,
        accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      },
    });
    const responseTimeMs = Math.round(performance.now() - started);
    // Não precisamos do corpo da página: libera a conexão.
    res.body?.cancel().catch(() => {});
    return {
      ok: res.status < 400,
      statusCode: res.status,
      responseTimeMs,
      error: res.status < 400 ? null : `HTTP ${res.status}`,
    };
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      statusCode: null,
      responseTimeMs: Math.round(performance.now() - started),
      error: timedOut ? `Timeout após ${timeoutMs} ms` : describeError(err),
    };
  }
}

function describeError(err) {
  const cause = err?.cause;
  if (cause?.code) return `${cause.code}${cause.hostname ? ` (${cause.hostname})` : ''}`;
  return err?.message || 'Erro desconhecido';
}

/**
 * Mantém o status atual e o histórico de cada site e avisa (evento "update")
 * sempre que uma rodada de verificações termina.
 */
export class Monitor extends EventEmitter {
  constructor({ sites, intervalMs, timeoutMs, slowThresholdMs, historySize, retryDelayMs = 2000 }) {
    super();
    this.setMaxListeners(0); // cada cliente SSE é um listener
    this.intervalMs = intervalMs;
    this.timeoutMs = timeoutMs;
    this.slowThresholdMs = slowThresholdMs;
    this.historySize = historySize;
    this.retryDelayMs = retryDelayMs;
    this.startedAt = new Date().toISOString();
    this.lastRunAt = null;
    this.inFlight = null;
    this.timer = null;
    this.state = new Map(
      sites.map((site) => [
        site.id,
        {
          ...site,
          status: 'unknown',
          statusCode: null,
          responseTimeMs: null,
          error: null,
          lastCheckedAt: null,
          lastChangedAt: null,
          history: [],
        },
      ]),
    );
  }

  start() {
    this.runChecks();
    this.timer = setInterval(() => this.runChecks(), this.intervalMs);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /** Roda uma verificação de todos os sites. Chamadas simultâneas compartilham a mesma rodada. */
  runChecks() {
    if (!this.inFlight) {
      this.inFlight = Promise.all([...this.state.values()].map((site) => this.#checkSite(site)))
        .then(() => {
          this.lastRunAt = Date.now();
          this.emit('update', this.snapshot());
        })
        .finally(() => {
          this.inFlight = null;
        });
    }
    return this.inFlight;
  }

  /**
   * Garante que os dados não estão mais velhos que um intervalo.
   * No plano gratuito do Render o serviço "dorme"; ao acordar, a primeira
   * consulta espera a verificação em vez de devolver dados vazios.
   */
  async ensureFresh() {
    if (this.inFlight && this.lastRunAt === null) return this.inFlight;
    if (this.lastRunAt === null || Date.now() - this.lastRunAt > this.intervalMs) {
      return this.runChecks();
    }
  }

  async #checkSite(site) {
    let result = await probe(site.url, { timeoutMs: this.timeoutMs });
    // Uma falha isolada pode ser só um soluço de rede: confirma antes de marcar como fora do ar.
    if (!result.ok) {
      await sleep(this.retryDelayMs);
      result = await probe(site.url, { timeoutMs: this.timeoutMs });
    }

    const now = new Date().toISOString();
    const status = !result.ok
      ? 'down'
      : result.responseTimeMs > this.slowThresholdMs
        ? 'degraded'
        : 'up';

    if (status !== site.status) site.lastChangedAt = now;
    site.status = status;
    site.statusCode = result.statusCode;
    site.responseTimeMs = result.responseTimeMs;
    site.error = result.error;
    site.lastCheckedAt = now;
    site.history.push({ checkedAt: now, status, statusCode: result.statusCode, responseTimeMs: result.responseTimeMs });
    if (site.history.length > this.historySize) site.history.shift();
  }

  #publicSite(site, { withHistory = false } = {}) {
    const total = site.history.length;
    const online = site.history.filter((h) => h.status !== 'down').length;
    const times = site.history.filter((h) => h.status !== 'down').map((h) => h.responseTimeMs);
    const out = {
      id: site.id,
      name: site.name,
      url: site.url,
      status: site.status,
      statusCode: site.statusCode,
      responseTimeMs: site.responseTimeMs,
      error: site.error,
      lastCheckedAt: site.lastCheckedAt,
      lastChangedAt: site.lastChangedAt,
      uptimePercent: total ? Math.round((online / total) * 10000) / 100 : null,
      avgResponseTimeMs: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
      checks: total,
    };
    if (withHistory) out.history = [...site.history].reverse(); // mais recente primeiro
    return out;
  }

  snapshot() {
    const sites = [...this.state.values()].map((s) => this.#publicSite(s));
    const count = (st) => sites.filter((s) => s.status === st).length;
    const summary = { total: sites.length, up: count('up'), degraded: count('degraded'), down: count('down'), unknown: count('unknown') };
    const overall =
      summary.unknown === summary.total ? 'unknown'
      : summary.down === summary.total ? 'major_outage'
      : summary.down > 0 ? 'partial_outage'
      : summary.degraded > 0 ? 'degraded'
      : 'operational';
    return {
      overall,
      summary,
      lastRunAt: this.lastRunAt ? new Date(this.lastRunAt).toISOString() : null,
      intervalSeconds: this.intervalMs / 1000,
      monitoringSince: this.startedAt,
      sites,
    };
  }

  site(id) {
    const site = this.state.get(id);
    return site ? this.#publicSite(site, { withHistory: true }) : null;
  }
}
