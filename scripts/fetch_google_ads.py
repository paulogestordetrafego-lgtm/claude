#!/usr/bin/env python3
"""Coleta métricas de campanhas da Google Ads API para a conta configurada
e grava data/google_ads.json + snapshot de histórico.

Variáveis de ambiente necessárias (ver docs/SETUP_CREDENTIALS.md):
  GOOGLE_ADS_DEVELOPER_TOKEN
  GOOGLE_ADS_CLIENT_ID
  GOOGLE_ADS_CLIENT_SECRET
  GOOGLE_ADS_REFRESH_TOKEN
  GOOGLE_ADS_LOGIN_CUSTOMER_ID  - ID da MCC (sem hífens)
  GOOGLE_ADS_CUSTOMER_ID        - ID da conta de anúncios a consultar (sem hífens)
"""
import sys

from google.ads.googleads.client import GoogleAdsClient
from google.ads.googleads.errors import GoogleAdsException

from common import append_history, env, retry, save_platform_data

MAX_RETRIES = 5
INITIAL_BACKOFF = 5  # segundos

# Códigos de status gRPC que indicam erro transitório (retryable)
RETRYABLE_GRPC_CODES = {"RESOURCE_EXHAUSTED", "UNAVAILABLE", "DEADLINE_EXCEEDED", "INTERNAL", "ABORTED"}

# customer.currency_code vem "de graça" com a query de campanha, pois
# customer é o recurso pai de campaign em GAQL — evita uma chamada extra.
QUERY = """
    SELECT
        customer.currency_code,
        campaign.id,
        campaign.name,
        metrics.cost_micros,
        metrics.impressions,
        metrics.clicks,
        metrics.ctr,
        metrics.conversions
    FROM campaign
    WHERE segments.date DURING TODAY
      AND campaign.status != 'REMOVED'
"""


class GoogleAdsRetryableError(Exception):
    """Envelope para uma GoogleAdsException transitória, para o retry()
    conseguir distinguir por tipo o que deve ser retentado do que não deve."""

    def __init__(self, original: GoogleAdsException):
        super().__init__(str(original))
        self.original = original


def build_client() -> GoogleAdsClient:
    config = {
        "developer_token": env("GOOGLE_ADS_DEVELOPER_TOKEN"),
        "client_id": env("GOOGLE_ADS_CLIENT_ID"),
        "client_secret": env("GOOGLE_ADS_CLIENT_SECRET"),
        "refresh_token": env("GOOGLE_ADS_REFRESH_TOKEN"),
        "login_customer_id": env("GOOGLE_ADS_LOGIN_CUSTOMER_ID").replace("-", ""),
        "use_proto_plus": True,
    }
    return GoogleAdsClient.load_from_dict(config)


def is_retryable(exc: GoogleAdsException) -> bool:
    try:
        return exc.error.code().name in RETRYABLE_GRPC_CODES
    except AttributeError:
        return False


def fetch_campaign_metrics(client: GoogleAdsClient, customer_id: str) -> list:
    ga_service = client.get_service("GoogleAdsService")

    def attempt():
        try:
            return list(ga_service.search(customer_id=customer_id, query=QUERY))
        except GoogleAdsException as exc:
            # Erro permanente (auth inválida, customer_id errado etc.): não
            # embrulha em GoogleAdsRetryableError, então o retry() não o
            # pega em retryable_exceptions e ele propaga na hora, sem
            # gastar as 5 tentativas / ~75s de backoff à toa.
            if is_retryable(exc):
                raise GoogleAdsRetryableError(exc) from exc
            raise

    def on_retry(attempt_n, exc):
        print(f"[Google Ads] tentativa {attempt_n}/{MAX_RETRIES} falhou: {exc}", file=sys.stderr)

    try:
        return retry(
            attempt,
            max_retries=MAX_RETRIES,
            initial_backoff=INITIAL_BACKOFF,
            retryable_exceptions=(GoogleAdsRetryableError,),
            on_retry=on_retry,
        )
    except GoogleAdsRetryableError as exc:
        raise exc.original from exc


def normalize(rows) -> tuple[list, str | None]:
    out = []
    currency = None
    for row in rows:
        currency = currency or row.customer.currency_code
        spend = row.metrics.cost_micros / 1_000_000
        conversions = row.metrics.conversions
        out.append({
            "campaign_id": str(row.campaign.id),
            "campaign_name": row.campaign.name,
            "spend": round(spend, 2),
            "impressions": row.metrics.impressions,
            "clicks": row.metrics.clicks,
            "ctr": round(row.metrics.ctr * 100, 4),
            "conversions": round(conversions, 2),
            "cpa": round(spend / conversions, 2) if conversions else None,
        })
    return out, currency


def main():
    customer_id = env("GOOGLE_ADS_CUSTOMER_ID").replace("-", "")
    client = build_client()

    try:
        rows = fetch_campaign_metrics(client, customer_id)
    except GoogleAdsException as exc:
        for error in exc.failure.errors:
            print(f"ERRO Google Ads: {error.message}", file=sys.stderr)
        sys.exit(1)

    campaigns, currency = normalize(rows)
    save_platform_data("google_ads.json", "google", campaigns, currency=currency)
    append_history("google", campaigns)
    print(f"OK: {len(campaigns)} campanhas Google Ads salvas.")


if __name__ == "__main__":
    main()
