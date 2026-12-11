# site-status-api

API que verifica periodicamente se uma lista de sites está no ar e expõe o status atual em JSON, para qualquer front-end consumir. Node.js puro, sem dependências.

## Endpoints

| Rota | O que devolve |
|---|---|
| `GET /status` | Status de todos os sites + resumo geral |
| `GET /status/:id` | Um site, com o histórico das verificações (mais recente primeiro) |
| `GET /events` | Server-Sent Events: manda o status atual na conexão e a cada nova verificação |
| `GET /health` | Saúde da própria API |
| `GET /` | Lista de endpoints e de sites monitorados |

CORS liberado (`*` por padrão).

### Exemplo de `GET /status`

```json
{
  "overall": "operational",
  "summary": { "total": 5, "up": 5, "degraded": 0, "down": 0, "unknown": 0 },
  "lastRunAt": "2026-12-11T14:51:37.090Z",
  "intervalSeconds": 60,
  "monitoringSince": "2026-12-11T14:40:00.000Z",
  "sites": [
    {
      "id": "axalta",
      "name": "Axalta",
      "url": "https://www.axalta.com/",
      "status": "up",
      "statusCode": 200,
      "responseTimeMs": 412,
      "error": null,
      "lastCheckedAt": "2026-12-11T14:51:37.089Z",
      "lastChangedAt": "2026-12-11T14:40:01.120Z",
      "uptimePercent": 100,
      "avgResponseTimeMs": 398,
      "checks": 12
    }
  ]
}
```

**`status` de cada site**
- `up`: respondeu com código < 400
- `degraded`: respondeu, mas demorou mais que `SLOW_THRESHOLD_MS`
- `down`: erro HTTP ≥ 400, timeout ou falha de rede (confirmado com uma segunda tentativa)
- `unknown`: ainda não foi verificado

**`overall`**: `operational`, `degraded`, `partial_outage`, `major_outage` ou `unknown`.

## Sites monitorados

Edite `sites.json` (cada item com `id`, `name`, `url`) e faça push: o Render faz o deploy sozinho.
Também dá para sobrescrever pela variável de ambiente `SITES` com o mesmo JSON, sem mexer no código.

## Configuração (variáveis de ambiente)

| Variável | Padrão | Descrição |
|---|---|---|
| `CHECK_INTERVAL_SECONDS` | `60` | Intervalo entre verificações |
| `REQUEST_TIMEOUT_MS` | `10000` | Tempo máximo de cada requisição |
| `SLOW_THRESHOLD_MS` | `3000` | Acima disso o site fica `degraded` |
| `HISTORY_SIZE` | 24 h de verificações | Quantas verificações guardar por site |
| `CORS_ORIGIN` | `*` | Origem permitida no CORS |
| `SITES` | — | Lista de sites em JSON (tem prioridade sobre `sites.json`) |
| `PORT` | `3000` | Porta (o Render define sozinho) |

## Plano gratuito do Render

O serviço "dorme" após 15 min sem requisições. Enquanto dorme, ninguém verifica os sites e o histórico em memória é perdido.
Ao acordar (a primeira requisição leva ~50 s), a API roda uma verificação na hora e devolve dados frescos.
Para monitoramento contínuo, mude o serviço para o plano Starter no painel do Render: nada no código precisa mudar.

## Rodar localmente

```bash
npm start        # http://localhost:3000/status
npm test
```

## Front-end

Veja `examples/index.html`: uma página simples que usa `/events` (tempo real) com fallback para `/status`.

```js
const es = new EventSource('https://SEU-SERVICO.onrender.com/events');
es.addEventListener('status', (e) => console.log(JSON.parse(e.data)));
```
