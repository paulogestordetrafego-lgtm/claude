#!/usr/bin/env python3
"""Coleta insights de campanhas da Meta Marketing API (Facebook/Instagram Ads)
para uma ou mais contas de anúncio e grava data/meta_ads.json + snapshot de
histórico.

Variáveis de ambiente necessárias:
  META_ACCESS_TOKEN   - token de um System User (ver docs/SETUP_CREDENTIALS.md)
  META_AD_ACCOUNT_ID  - ID(s) da(s) conta(s) de anúncios, sem o prefixo "act_".
                        Aceita uma lista separada por vírgula (ex.: "111,222,333")
                        para ler várias contas/BMs compartilhadas com o mesmo
                        System User.
"""
import sys

import requests

from common import append_history, env, retry, save_platform_data

API_VERSION = "v21.0"
BASE_URL = f"https://graph.facebook.com/{API_VERSION}"
MAX_RETRIES = 5
INITIAL_BACKOFF = 5  # segundos

FIELDS = [
    "campaign_id",
    "campaign_name",
    "spend",
    "impressions",
    "clicks",
    "ctr",
    "cpc",
    "actions",
]

# Códigos de erro do Graph API que indicam throttling/rate limit (retryable)
RETRYABLE_CODES = {4, 17, 32, 613}


class MetaAPIError(Exception):
    """Erro não recuperável (ex.: token inválido, parâmetro inválido)."""


class MetaRetryableError(MetaAPIError):
    """Erro recuperável (rate limit, instabilidade momentânea do lado da Meta)."""


def _get(url: str, params: dict) -> dict:
    resp = requests.get(url, params=params, timeout=30)
    if resp.status_code == 200:
        return resp.json()

    try:
        error = resp.json().get("error", {})
    except ValueError:
        error = {}
    code = error.get("code")
    subcode = error.get("error_subcode")
    message = error.get("message", resp.text[:300])

    if resp.status_code == 429 or code in RETRYABLE_CODES or resp.status_code >= 500:
        raise MetaRetryableError(f"[{resp.status_code}] code={code} subcode={subcode} {message}")
    raise MetaAPIError(f"[{resp.status_code}] code={code} subcode={subcode} {message}")


def fetch_page(url: str, params: dict) -> dict:
    def attempt():
        return _get(url, params)

    def on_retry(attempt_n, exc):
        print(f"[Meta] tentativa {attempt_n}/{MAX_RETRIES} falhou: {exc}", file=sys.stderr)

    return retry(
        attempt,
        max_retries=MAX_RETRIES,
        initial_backoff=INITIAL_BACKOFF,
        retryable_exceptions=(MetaRetryableError, requests.RequestException),
        on_retry=on_retry,
    )


def fetch_campaign_insights(account_id: str, token: str) -> list:
    url = f"{BASE_URL}/act_{account_id}/insights"
    params = {
        "access_token": token,
        "level": "campaign",
        "fields": ",".join(FIELDS),
        "date_preset": "today",
        "limit": 200,
    }
    rows = []
    while url:
        payload = fetch_page(url, params)
        rows.extend(payload.get("data", []))
        next_url = payload.get("paging", {}).get("next")
        url, params = (next_url, {}) if next_url else (None, None)
    return rows


def fetch_account_currency(account_id: str, token: str) -> str | None:
    url = f"{BASE_URL}/act_{account_id}"
    params = {"access_token": token, "fields": "currency"}
    try:
        payload = fetch_page(url, params)
    except MetaAPIError as exc:
        print(f"AVISO: não foi possível obter a moeda da conta: {exc}", file=sys.stderr)
        return None
    return payload.get("currency")


def normalize(raw: list, account_id: str, currency: str | None) -> list:
    out = []
    for row in raw:
        actions = {a["action_type"]: float(a["value"]) for a in row.get("actions", [])}
        leads = actions.get("lead", 0) + actions.get("offsite_conversion.fb_pixel_lead", 0)
        purchases = actions.get("purchase", 0) + actions.get("offsite_conversion.fb_pixel_purchase", 0)
        conversions = leads + purchases
        spend = float(row.get("spend", 0))
        out.append({
            "account_id": account_id,
            "currency": currency,
            "campaign_id": row.get("campaign_id"),
            "campaign_name": row.get("campaign_name"),
            "spend": round(spend, 2),
            "impressions": int(row.get("impressions", 0)),
            "clicks": int(row.get("clicks", 0)),
            "ctr": float(row.get("ctr", 0)),
            "cpc": float(row.get("cpc", 0)) if row.get("cpc") else None,
            "conversions": round(conversions, 2),
            "cpa": round(spend / conversions, 2) if conversions else None,
        })
    return out


def main():
    token = env("META_ACCESS_TOKEN")
    account_ids = [a.strip() for a in env("META_AD_ACCOUNT_ID").split(",") if a.strip()]

    all_campaigns = []
    currencies_seen = set()
    any_success = False

    for account_id in account_ids:
        try:
            raw = fetch_campaign_insights(account_id, token)
        except MetaAPIError as exc:
            # Uma conta sem acesso (ex.: compartilhamento de BM revogado) não
            # deve derrubar a coleta das outras contas que ainda funcionam.
            print(f"AVISO: falha ao coletar a conta {account_id}, pulando: {exc}", file=sys.stderr)
            continue

        any_success = True
        currency = fetch_account_currency(account_id, token)
        if currency:
            currencies_seen.add(currency)
        all_campaigns.extend(normalize(raw, account_id, currency))

    if not any_success:
        print("ERRO Meta API: nenhuma das contas configuradas pôde ser coletada.", file=sys.stderr)
        sys.exit(1)

    if len(currencies_seen) > 1:
        print(
            f"AVISO: as contas Meta coletadas usam moedas diferentes ({', '.join(sorted(currencies_seen))}); "
            "o dashboard vai tratar isso como moeda mista.",
            file=sys.stderr,
        )
    combined_currency = next(iter(currencies_seen)) if len(currencies_seen) == 1 else None

    save_platform_data("meta_ads.json", "meta", all_campaigns, currency=combined_currency)
    append_history("meta", all_campaigns)
    print(f"OK: {len(all_campaigns)} campanhas Meta salvas de {len(account_ids)} conta(s) configurada(s).")


if __name__ == "__main__":
    main()
