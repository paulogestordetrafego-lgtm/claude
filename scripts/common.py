"""Funções compartilhadas pelos scripts de coleta: retry com backoff e I/O dos JSONs."""
import json
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
HISTORY_DIR = DATA_DIR / "history"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def today_str() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def retry(fn, *, max_retries=5, initial_backoff=5, retryable_exceptions=(Exception,), on_retry=None):
    """Executa fn() com retry e backoff exponencial (5s, 10s, 20s, 40s, 80s)."""
    backoff = initial_backoff
    last_error = None
    for attempt in range(1, max_retries + 1):
        try:
            return fn()
        except retryable_exceptions as exc:
            last_error = exc
            if on_retry:
                on_retry(attempt, exc)
            if attempt < max_retries:
                time.sleep(backoff)
                backoff *= 2
    raise last_error


def save_platform_data(filename: str, platform: str, campaigns: list) -> None:
    """Sobrescreve data/<filename> com o snapshot mais recente (estado atual)."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    path = DATA_DIR / filename
    payload = {"updated_at": now_iso(), "platform": platform, "campaigns": campaigns}
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def append_history(platform: str, campaigns: list) -> None:
    """Acrescenta um snapshot ao arquivo do dia em data/history/AAAA-MM-DD.json
    e mantém data/history/index.json com a lista de datas disponíveis
    (usado pelo dashboard para montar o gráfico de tendência)."""
    HISTORY_DIR.mkdir(parents=True, exist_ok=True)
    date = today_str()
    path = HISTORY_DIR / f"{date}.json"
    if path.exists():
        history = json.loads(path.read_text(encoding="utf-8"))
    else:
        history = {"date": date, "meta": [], "google": []}
    history.setdefault(platform, []).append({
        "captured_at": now_iso(),
        "campaigns": campaigns,
    })
    path.write_text(json.dumps(history, ensure_ascii=False, indent=2), encoding="utf-8")

    index_path = HISTORY_DIR / "index.json"
    if index_path.exists():
        index = json.loads(index_path.read_text(encoding="utf-8"))
    else:
        index = {"dates": []}
    if date not in index["dates"]:
        index["dates"].append(date)
        index["dates"].sort()
    index_path.write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8")
