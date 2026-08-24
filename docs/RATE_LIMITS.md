# Rate limits x intervalo de coleta (a cada 2–3h, 8h–20h)

Resumo: com o volume de chamadas que este projeto faz (uma consulta de
insights por plataforma, poucas vezes por dia), estamos **muito abaixo** dos
limites das duas APIs. Os números abaixo são para você confirmar a ordem de
grandeza, não para memorizar.

## Quantas chamadas o projeto faz por execução do workflow

- **Meta**: 1 requisição a `/act_.../insights` por execução (pode virar 2–3
  se a conta tiver mais de 200 campanhas ativas, por causa da paginação).
- **Google Ads**: 1 requisição GAQL (`search`) por execução.

Rodando a cada 3h das 8h às 20h (cron atual: `11,14,17,20,23 UTC`) = **5
execuções/dia**, ou seja, **5 a ~15 chamadas de API por dia, no total, para
as duas plataformas somadas**.

## Meta Marketing API

- O throttling da Marketing API é medido por **BUC (Business Use Case)
  score**, atrelado ao app + conta de anúncios, renovado a cada hora. Contas
  com poucas campanhas ativas têm folga de centenas de chamadas/hora antes
  de esbarrar no limite.
- Os erros que indicam throttling são os códigos `4`, `17`, `32` e `613`
  (é exatamente o que o `fetch_meta.py` trata como retryable).
- Com 1–3 chamadas a cada 3h, estamos ordens de grandeza abaixo do teto —
  não há risco de estourar, mesmo rodando de hora em hora.

## Google Ads API

- **Basic Access** (nível que você provavelmente terá, ver
  `SETUP_CREDENTIALS.md`): **15.000 operações/dia** por developer token.
  Uma consulta `search` custa poucas operações (proporcional ao número de
  linhas retornadas, ou seja, ao número de campanhas).
- Mesmo uma conta com **centenas de campanhas** consultada a cada 3h fica
  muito abaixo de 15.000 operações/dia.
- Erros transitórios (`RESOURCE_EXHAUSTED`, `UNAVAILABLE`,
  `DEADLINE_EXCEEDED`, `INTERNAL`, `ABORTED`) são tratados com retry e
  backoff exponencial em `fetch_google_ads.py`.

## Conclusão prática

- O intervalo de 2–3h (5–8 execuções/dia) é seguro com folga confortável em
  ambas as APIs, mesmo em contas com um volume razoável de campanhas.
- O único cenário que mudaria essa conta seria monitorar **muitas contas de
  anúncio ao mesmo tempo** (dezenas de clientes numa MCC, por exemplo) — se
  esse for o seu caso, me avise para dimensionarmos o intervalo e/ou
  paralelizar as chamadas com mais cuidado.
- Os valores exatos de quota podem mudar conforme a Meta/Google ajustam
  suas políticas — se um dia os retries começarem a esgotar (5 tentativas)
  e ainda assim falhar, o job fica vermelho no GitHub Actions e você recebe
  notificação por e-mail, então dá para reagir antes de qualquer coisa
  quebrar silenciosamente.
