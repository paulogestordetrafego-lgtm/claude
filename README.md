# Dashboard de Campanhas — Meta Ads & Google Ads

Dashboard estático para acompanhar campanhas do Meta Ads e Google Ads,
sem Windsor.ai, sem banco de dados e sem custo de hospedagem.

## Como funciona

```
Meta Marketing API ─┐
                     ├─► GitHub Actions (cron) ─► data/*.json (commit no repo) ─► dashboard/ (lê os JSONs)
Google Ads API ──────┘
```

1. **Coleta** (`scripts/`): dois scripts Python chamam direto a Meta
   Marketing API e a Google Ads API.
2. **Orquestração**: um workflow do GitHub Actions roda os scripts a cada
   3h, das 8h às 20h (horário de Brasília).
3. **Armazenamento**: os scripts gravam JSON versionado no próprio repo —
   sem banco de dados.
4. **Dashboard**: página estática (HTML + Chart.js) hospedável no GitHub
   Pages ou Vercel, que só lê os JSONs já commitados — nenhuma chamada de
   API acontece no navegador do usuário.
5. **Segurança**: tokens ficam só como GitHub Secrets, usados dentro da
   Action. Nunca chegam ao front-end.

## Estrutura

```
.
├── data/
│   ├── meta_ads.json          # snapshot atual (sobrescrito a cada coleta)
│   ├── google_ads.json        # snapshot atual (sobrescrito a cada coleta)
│   └── history/
│       ├── index.json         # datas disponíveis (usado pelo dashboard)
│       └── AAAA-MM-DD.json    # snapshots do dia, para o gráfico de tendência
├── scripts/
│   ├── common.py              # retry/backoff + I/O dos JSONs, compartilhado
│   ├── fetch_meta.py          # coleta Meta Marketing API
│   ├── fetch_google_ads.py    # coleta Google Ads API
│   └── requirements.txt
├── dashboard/
│   ├── index.html
│   ├── css/style.css
│   └── js/app.js              # lê os JSONs de data/ e renderiza os gráficos
├── .github/workflows/
│   └── fetch-data.yml         # cron + commit automático dos dados
└── docs/
    ├── SETUP_CREDENTIALS.md   # passo a passo das credenciais
    └── RATE_LIMITS.md         # análise de rate limit x intervalo de coleta
```

## Passo a passo para colocar no ar

1. **Gerar as credenciais** — siga [`docs/SETUP_CREDENTIALS.md`](docs/SETUP_CREDENTIALS.md).
2. **Cadastrar os GitHub Secrets** (Settings → Secrets and variables → Actions):
   `META_ACCESS_TOKEN`, `META_AD_ACCOUNT_ID`, `GOOGLE_ADS_DEVELOPER_TOKEN`,
   `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`,
   `GOOGLE_ADS_REFRESH_TOKEN`, `GOOGLE_ADS_LOGIN_CUSTOMER_ID`,
   `GOOGLE_ADS_CUSTOMER_ID`.
3. **Rodar o workflow manualmente** uma vez (Actions → *Coleta de dados Meta
   Ads e Google Ads* → Run workflow) para validar e popular `data/*.json`.
4. **Publicar o dashboard**:
   - **GitHub Pages**: Settings → Pages → Source: *Deploy from a branch* →
     branch `main` (ou a branch que você usar em produção) → pasta `/ (root)`.
     O dashboard fica em `https://<usuário>.github.io/<repo>/dashboard/`.
   - **Vercel**: importe o repositório sem configurar build (framework
     "Other"). O site fica em `https://<projeto>.vercel.app/dashboard/`.
     Não é necessário definir *Root Directory* — o dashboard usa caminhos
     relativos (`../data/...`) que dependem do `data/` estar ao lado de
     `dashboard/` no deploy.
5. A cada execução do workflow, os JSONs em `data/` são atualizados e
   commitados automaticamente — o dashboard sempre reflete a última coleta,
   sem rebuild manual (o próprio host, Pages ou Vercel, redeploya ao ver o
   novo commit).

## Rodando localmente

```bash
# testar a coleta
cd scripts && pip install -r requirements.txt
python fetch_meta.py      # requer as env vars da Meta
python fetch_google_ads.py  # requer as env vars do Google Ads

# ver o dashboard (fetch() não funciona em file://, precisa de servidor)
cd ../dashboard && python -m http.server 8000
# abrir http://localhost:8000
```

## Cron atual

`0 11,14,17,20,23 * * *` (UTC) = 08h, 11h, 14h, 17h, 20h no horário de
Brasília — 5 coletas/dia, todos os dias. Ajuste em
`.github/workflows/fetch-data.yml` se quiser mudar a janela ou os dias.
Ver [`docs/RATE_LIMITS.md`](docs/RATE_LIMITS.md) para a análise de por que
esse intervalo é seguro para as duas APIs.
