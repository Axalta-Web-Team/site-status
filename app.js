(function () {
  'use strict';

  // URL da API. Para testar outra, abra a página com ?api=https://outra-url
  var params = new URLSearchParams(location.search);
  var API = (params.get('api') || 'https://site-status-api.onrender.com').replace(/\/+$/, '');
  var HISTORY_TICKS = 60; // 60 verificações = 1 hora

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    hero: document.querySelector('.hero'),
    headline: $('headline'),
    subline: $('subline'),
    tally: $('tally'),
    grid: $('grid'),
    live: $('live'),
    liveText: $('live-text'),
    updated: $('updated'),
    footer: $('footer-text'),
    apiLink: $('api-link'),
    themeToggle: $('theme-toggle'),
    template: $('chip-template'),
  };

  var state = { snapshot: null, history: {}, chips: {}, lastOverall: null };

  els.apiLink.href = API + '/status';

  /* ---------------- Tema ---------------- */
  function applyThemeLabel() {
    var dark = document.documentElement.dataset.theme === 'dark';
    els.themeToggle.textContent = dark ? 'Modo claro' : 'Modo escuro';
    els.themeToggle.setAttribute('aria-label', dark ? 'Mudar para o modo claro' : 'Mudar para o modo escuro');
  }
  els.themeToggle.addEventListener('click', function () {
    var next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch (e) {}
    applyThemeLabel();
  });
  applyThemeLabel();

  /* ---------------- Textos ---------------- */
  var STATUS_TEXT = { up: 'No ar', degraded: 'Lento', down: 'Fora do ar', unknown: 'Verificando' };
  var rtf = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
  var timeFmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
  var dateTimeFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  var pct = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

  function plural(n, one, many) { return n === 1 ? one : many; }

  function headlineFor(s) {
    var total = s.summary.total;
    var down = s.summary.down;
    var slow = s.summary.degraded;
    switch (s.overall) {
      case 'operational': return 'Todos os ' + total + ' sites estão no ar';
      case 'degraded': return 'Tudo no ar, mas ' + slow + ' ' + plural(slow, 'site está lento', 'sites estão lentos');
      case 'partial_outage': return down + ' de ' + total + ' sites fora do ar';
      case 'major_outage': return 'Todos os sites estão fora do ar';
      default: return 'Verificando os sites';
    }
  }

  function sublineFor(s) {
    var names = function (status) {
      return s.sites.filter(function (x) { return x.status === status; }).map(function (x) { return x.name; });
    };
    if (s.overall === 'partial_outage') return 'Sem resposta: ' + names('down').join(', ') + '. O monitor confirma cada falha com uma segunda tentativa.';
    if (s.overall === 'degraded') return 'Respondendo devagar: ' + names('degraded').join(', ') + '.';
    if (s.overall === 'major_outage') return 'Nenhum site respondeu. Se todos caíram ao mesmo tempo, verifique também a rede do monitor.';
    if (s.overall === 'operational') return 'Todos responderam normalmente na última verificação.';
    return 'Conectando ao monitor.';
  }

  function setHeadline(text, overall) {
    if (els.headline.textContent === text) return;
    els.headline.textContent = text;
    els.headline.dataset.text = text;
    if (state.lastOverall !== null && overall !== state.lastOverall) glitch();
    state.lastOverall = overall;
  }

  function glitch() {
    els.headline.classList.remove('is-glitching');
    void els.headline.offsetWidth; // reinicia a animação
    els.headline.classList.add('is-glitching');
  }

  function setLive(kind, text) {
    els.live.dataset.state = kind;
    els.liveText.textContent = text;
  }

  /* ---------------- Chips ---------------- */
  function chipFor(site) {
    if (state.chips[site.id]) return state.chips[site.id];
    var li = els.template.content.firstElementChild.cloneNode(true);
    var c = {
      root: li,
      name: li.querySelector('.chip-name'),
      link: li.querySelector('.chip-link'),
      ms: li.querySelector('.chip-ms-value'),
      unit: li.querySelector('.chip-ms-unit'),
      status: li.querySelector('.chip-status'),
      detail: li.querySelector('.chip-detail'),
      history: li.querySelector('.chip-history'),
    };
    c.name.textContent = site.name;
    c.link.href = site.url;
    c.link.textContent = new URL(site.url).hostname.replace(/^www\./, '');
    for (var i = 0; i < HISTORY_TICKS; i++) {
      var t = document.createElement('span');
      t.className = 'tick is-empty';
      c.history.appendChild(t);
    }
    els.grid.appendChild(li);
    state.chips[site.id] = c;
    return c;
  }

  function renderChip(site) {
    var c = chipFor(site);
    c.root.dataset.status = site.status;
    var down = site.status === 'down';
    c.ms.textContent = site.responseTimeMs == null || down ? (down ? 'Erro' : '—') : site.responseTimeMs;
    c.unit.hidden = down || site.responseTimeMs == null;
    c.status.textContent = STATUS_TEXT[site.status] || site.status;

    var detail = [];
    if (down && site.error) detail.push(site.error);
    if (site.uptimePercent != null) detail.push(pct.format(site.uptimePercent) + '% disponível');
    c.detail.textContent = detail.join(', ');

    renderHistory(site.id);
  }

  function renderHistory(id) {
    var c = state.chips[id];
    var h = (state.history[id] || []).slice(-HISTORY_TICKS);
    var max = h.reduce(function (m, x) { return Math.max(m, x.responseTimeMs || 0); }, 800);
    var ticks = c.history.children;
    var offset = HISTORY_TICKS - h.length;
    var downCount = 0;
    for (var i = 0; i < HISTORY_TICKS; i++) {
      var t = ticks[i];
      var entry = h[i - offset];
      if (!entry) {
        t.className = 'tick is-empty';
        t.removeAttribute('data-status');
        t.style.height = '';
        t.title = '';
        continue;
      }
      if (entry.status === 'down') downCount++;
      t.className = 'tick';
      t.dataset.status = entry.status;
      var ratio = entry.status === 'down' ? 1 : Math.max(0.12, (entry.responseTimeMs || 0) / max);
      t.style.height = Math.round(ratio * 100) + '%';
      t.title = dateTimeFmt.format(new Date(entry.checkedAt)) + ': ' +
        (entry.status === 'down' ? 'fora do ar' : entry.responseTimeMs + ' ms');
    }
    c.history.setAttribute('aria-label', h.length
      ? 'Últimas ' + h.length + ' verificações: ' + downCount + ' com falha.'
      : 'Sem histórico ainda.');
  }

  function pushHistory(site) {
    if (!site.lastCheckedAt) return;
    var list = state.history[site.id] || (state.history[site.id] = []);
    var last = list[list.length - 1];
    if (last && last.checkedAt === site.lastCheckedAt) return;
    list.push({ checkedAt: site.lastCheckedAt, status: site.status, statusCode: site.statusCode, responseTimeMs: site.responseTimeMs });
    if (list.length > HISTORY_TICKS) list.splice(0, list.length - HISTORY_TICKS);
  }

  /* ---------------- Render geral ---------------- */
  function render(s) {
    state.snapshot = s;
    els.hero.dataset.overall = s.overall;
    setHeadline(headlineFor(s), s.overall);
    els.subline.textContent = sublineFor(s);

    els.tally.hidden = s.overall === 'unknown';
    ['up', 'degraded', 'down'].forEach(function (k) {
      var dd = $('count-' + k);
      dd.textContent = s.summary[k];
      dd.classList.toggle('is-zero', s.summary[k] === 0);
    });

    s.sites.forEach(function (site) {
      pushHistory(site);
      renderChip(site);
    });

    if (s.monitoringSince) {
      var since = new Date(s.monitoringSince);
      els.footer.textContent = 'Verificação automática a cada ' + s.intervalSeconds +
        ' segundos. Disponibilidade calculada desde ' + timeFmt.format(since) +
        ', quando o monitor ligou.';
    }
    tick();
  }

  function tick() {
    var s = state.snapshot;
    if (!s || !s.lastRunAt) { els.updated.textContent = ''; return; }
    var secs = Math.round((new Date(s.lastRunAt).getTime() - Date.now()) / 1000);
    els.updated.textContent = 'Verificado ' + (Math.abs(secs) < 5 ? 'agora' : rtf.format(secs, 'second'));
    if (Math.abs(secs) >= 120) els.updated.textContent = 'Verificado ' + rtf.format(Math.round(secs / 60), 'minute');
  }
  setInterval(tick, 1000);

  /* ---------------- Rede ---------------- */
  function getJSON(path, timeoutMs) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs);
    return fetch(API + path, { signal: ctrl.signal, cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .finally(function () { clearTimeout(timer); });
  }

  function loadHistory(sites) {
    return Promise.all(sites.map(function (site) {
      return getJSON('/status/' + site.id, 30000).then(function (d) {
        // A API manda o mais recente primeiro; aqui guardamos do mais antigo para o mais novo.
        state.history[site.id] = d.history.slice().reverse().slice(-HISTORY_TICKS);
        renderHistory(site.id);
      }).catch(function () { /* o histórico é opcional */ });
    }));
  }

  var source = null;
  function connectEvents() {
    if (!('EventSource' in window)) {
      setInterval(function () { getJSON('/status', 30000).then(render).catch(function () {}); }, 60000);
      setLive('open', 'Atualizando a cada minuto');
      return;
    }
    source = new EventSource(API + '/events');
    source.addEventListener('open', function () { setLive('open', 'Ao vivo'); });
    source.addEventListener('status', function (e) {
      setLive('open', 'Ao vivo');
      render(JSON.parse(e.data));
    });
    source.addEventListener('error', function () {
      // O navegador reconecta sozinho.
      setLive('error', 'Reconectando');
    });
  }

  function start() {
    setLive('connecting', 'Conectando');
    // Se demorar, provavelmente o servidor gratuito está acordando.
    var wakeTimer = setTimeout(function () {
      setHeadline('Ligando o monitor', 'unknown');
      els.subline.textContent = 'O servidor desliga quando ninguém acessa e leva até um minuto para voltar. Esta página atualiza sozinha.';
    }, 3500);

    getJSON('/status', 90000)
      .then(function (s) {
        clearTimeout(wakeTimer);
        render(s);
        return loadHistory(s.sites);
      })
      .then(connectEvents)
      .catch(function () {
        clearTimeout(wakeTimer);
        setLive('error', 'Sem conexão');
        setHeadline('Monitor fora de alcance', 'unknown');
        els.subline.textContent = 'A API em ' + API.replace(/^https?:\/\//, '') + ' não respondeu. Nova tentativa em 15 segundos.';
        setTimeout(start, 15000);
      });
  }

  start();
})();
