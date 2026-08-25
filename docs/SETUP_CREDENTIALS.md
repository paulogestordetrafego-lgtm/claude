# Configurando as credenciais

Este guia cobre como gerar cada credencial e onde colocá-la como *GitHub Secret*.
Nenhuma dessas credenciais deve ir para o código, para o dashboard ou para
qualquer arquivo versionado — elas só existem como Secrets do repositório,
injetados como variáveis de ambiente dentro do GitHub Actions.

Repositório → **Settings → Secrets and variables → Actions → New repository secret**

---

## 1. Meta Ads (Facebook/Instagram) — System User Token

Um **System User** é a forma correta de automação headless: o token gerado
não expira por tempo (só é revogado manualmente ou se as permissões forem
removidas), diferente de um token de usuário normal, que expira em ~60 dias.

### Passo a passo

1. **Criar um app no Meta for Developers** (se ainda não tiver um):
   - Acesse [developers.facebook.com/apps](https://developers.facebook.com/apps) → **Criar app**.
   - Tipo de app: **Negócios (Business)**.
   - Adicione o produto **Marketing API** ao app.

2. **Vincular o app ao seu Business Manager**, se ainda não estiver:
   - [business.facebook.com](https://business.facebook.com) → **Configurações do negócio → Contas → Apps** → adicionar o app criado acima.

3. **Criar o System User**:
   - Configurações do negócio → **Usuários → Usuários do sistema** → **Adicionar**.
   - Nome (ex.: `dashboard-automacao`), Função: **Admin** (ou "Funcionário" se você quiser restringir depois — Admin é mais simples para o system user acessar a conta de anúncios).

4. **Atribuir a conta de anúncios ao System User**:
   - Na tela do System User → **Adicionar ativos** → aba **Contas de anúncios** → selecione a conta → marque **Controle total** (ou no mínimo acesso de **análise/leitura**, suficiente para puxar insights).

5. **Gerar o token**:
   - Ainda na tela do System User → **Gerar novo token**.
   - Selecione o **app** criado no passo 1.
   - Escopos (permissões) necessários:
     - `ads_read` — leitura de campanhas/insights (é tudo que este projeto precisa).
     - Se no futuro você quiser também pausar/editar campanhas por aqui, adicione `ads_management`.
   - Copie o token gerado — ele só aparece uma vez.

6. **Acesso ao app (App Review)**:
   - Enquanto o app só acessa **ativos do próprio Business Manager** (sua própria conta de anúncios), ele opera em **Standard Access** sem precisar passar por App Review. Isso é suficiente para este projeto.
   - Se algum dia o app precisar acessar contas de **outros** Business Managers, aí sim entra em jogo o App Review para `ads_read` em Advanced Access.

7. **Pegar o ID da conta de anúncios**:
   - No Gerenciador de Anúncios, o ID aparece como `act_1234567890`. Você só precisa da parte numérica (`1234567890`) — o script já adiciona o prefixo `act_`.
   - **Várias contas/BMs compartilhadas**: você não precisa criar um app por Business Manager. Um único app + um único System User na sua própria BM bastam — para acessar uma conta de anúncios de outra BM, peça para o dono compartilhar essa conta com a sua BM (Business Settings → Contas → Contas de anúncios → Adicionar → "Solicitar acesso", ou peça para eles te adicionarem como parceiro) e depois atribua essa conta ao mesmo System User. Com isso, um único `META_ACCESS_TOKEN` funciona para todas as contas. Para ler todas de uma vez, informe os IDs separados por vírgula em `META_AD_ACCOUNT_ID` (ex.: `111111,222222,333333`) — o script coleta cada uma e junta os resultados; se uma conta perder acesso, as outras continuam sendo coletadas normalmente.

### Secrets a cadastrar

| Secret | Valor |
|---|---|
| `META_ACCESS_TOKEN` | Token do System User gerado no passo 5 |
| `META_AD_ACCOUNT_ID` | ID(s) numérico(s) da(s) conta(s), sem `act_` — uma só ou várias separadas por vírgula |

---

## 2. Google Ads API — Developer Token + OAuth Client

Aqui são necessárias duas coisas separadas: um **developer token** (identifica
sua integração perante o Google Ads) e um **cliente OAuth2** (identifica você
como usuário autorizando o acesso).

### 2.1 Developer Token

1. Você precisa de uma conta **Google Ads Manager (MCC)**. Se ainda não tiver, crie uma em [ads.google.com/home/tools/manager-accounts](https://ads.google.com/home/tools/manager-accounts).
2. Na MCC: **Ferramentas e configurações → Configuração → Central da API** (*API Center*).
3. Solicite o **developer token**. Ele nasce em nível **Test Access** (só funciona com contas de teste). Para usar com sua conta real, solicite o upgrade para **Basic Access** — normalmente aprovado em 1–2 dias úteis, pedindo para descrever o caso de uso ("dashboard interno para acompanhar minhas próprias campanhas").
4. Guarde o token — é uma string única por MCC.

### 2.2 Cliente OAuth2 (Client ID + Client Secret)

1. Acesse o [Google Cloud Console](https://console.cloud.google.com) e crie (ou reaproveite) um projeto.
2. **APIs e Serviços → Biblioteca** → ative a **Google Ads API**.
3. **APIs e Serviços → Tela de consentimento OAuth**:
   - Tipo: **Externo** (se for conta pessoal) → preencha nome do app e seu e-mail.
   - Não precisa publicar/verificar o app — como você mesmo será o único usuário, basta adicionar seu e-mail Google em **Usuários de teste**.
4. **APIs e Serviços → Credenciais → Criar credenciais → ID do cliente OAuth**:
   - Tipo de aplicativo: **App para computador (Desktop app)**.
   - Isso gera **Client ID** e **Client Secret**.

### 2.3 Gerar o Refresh Token

O refresh token só precisa ser gerado **uma vez** (localmente, na sua máquina)
— depois disso o GitHub Actions o reutiliza indefinidamente.

```bash
pip install google-ads
python -c "
from google_auth_oauthlib.flow import InstalledAppFlow
flow = InstalledAppFlow.from_client_config(
    {'installed': {
        'client_id': 'SEU_CLIENT_ID',
        'client_secret': 'SEU_CLIENT_SECRET',
        'auth_uri': 'https://accounts.google.com/o/oauth2/auth',
        'token_uri': 'https://oauth2.googleapis.com/token',
    }},
    scopes=['https://www.googleapis.com/auth/adwords'],
)
creds = flow.run_local_server(port=0)
print('REFRESH TOKEN:', creds.refresh_token)
"
```

Isso abre o navegador, pede login com a conta Google dona/associada ao Google
Ads, você autoriza, e o script imprime o `refresh_token` no terminal.

### 2.4 IDs de conta

- `GOOGLE_ADS_LOGIN_CUSTOMER_ID`: ID da sua conta **MCC** (aparece no canto superior direito do Google Ads), sem hífens.
- `GOOGLE_ADS_CUSTOMER_ID`: ID da conta de anúncios específica que você quer monitorar (a conta "filha" dentro da MCC), sem hífens. Se quiser monitorar várias contas, dá para estender o script depois para iterar sobre uma lista de customer IDs.

### Secrets a cadastrar

| Secret | Valor |
|---|---|
| `GOOGLE_ADS_DEVELOPER_TOKEN` | Token do passo 2.1 |
| `GOOGLE_ADS_CLIENT_ID` | Client ID do passo 2.2 |
| `GOOGLE_ADS_CLIENT_SECRET` | Client Secret do passo 2.2 |
| `GOOGLE_ADS_REFRESH_TOKEN` | Refresh token do passo 2.3 |
| `GOOGLE_ADS_LOGIN_CUSTOMER_ID` | ID da conta MCC |
| `GOOGLE_ADS_CUSTOMER_ID` | ID da conta de anúncios a consultar |

---

## 3. Testando localmente antes de confiar no GitHub Actions

```bash
cd scripts
pip install -r requirements.txt

export META_ACCESS_TOKEN="..."
export META_AD_ACCOUNT_ID="..."
python fetch_meta.py

export GOOGLE_ADS_DEVELOPER_TOKEN="..."
export GOOGLE_ADS_CLIENT_ID="..."
export GOOGLE_ADS_CLIENT_SECRET="..."
export GOOGLE_ADS_REFRESH_TOKEN="..."
export GOOGLE_ADS_LOGIN_CUSTOMER_ID="..."
export GOOGLE_ADS_CUSTOMER_ID="..."
python fetch_google_ads.py
```

Se os dois rodarem sem erro, `data/meta_ads.json` e `data/google_ads.json`
terão sido atualizados — abra `dashboard/index.html` num servidor local
(`python -m http.server`, pois `fetch()` não funciona em `file://`) para
conferir.

## 4. Depois de cadastrar os Secrets

Rode o workflow manualmente para validar de ponta a ponta antes de esperar o
cron: **Actions → Coleta de dados Meta Ads e Google Ads → Run workflow**.
