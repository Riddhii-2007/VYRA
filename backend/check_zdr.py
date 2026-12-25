"""Checks OpenRouter's live Zero Data Retention (ZDR) endpoints list.

Reads OPENROUTER_API_KEY from backend/.env (or environment) without EVER
printing the key or request headers.

Usage:
    backend\\.venv\\Scripts\\python.exe backend\\check_zdr.py
"""

from __future__ import annotations

import os
import sys

import httpx

ZDR_ENDPOINTS_URL = "https://openrouter.ai/api/v1/endpoints/zdr"


def _load_dotenv_if_present() -> None:
    env_path = os.path.join(os.path.dirname(__file__), ".env")
    if not os.path.isfile(env_path):
        return
    with open(env_path, "r", encoding="utf-8") as handle:
        for line in handle:
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            key, val = stripped.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val


def main() -> int:
    _load_dotenv_if_present()
    api_key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        print(
            "OPENROUTER_API_KEY is not set in backend/.env or environment.",
            file=sys.stderr,
        )
        return 1

    try:
        with httpx.Client(timeout=20.0) as client:
            resp = client.get(
                ZDR_ENDPOINTS_URL,
                headers={"Authorization": f"Bearer {api_key}"},
            )
    except httpx.RequestError as exc:
        print(f"Could not reach OpenRouter ZDR list: {type(exc).__name__}", file=sys.stderr)
        return 2

    if resp.status_code != 200:
        print(
            f"OpenRouter returned HTTP {resp.status_code} when checking ZDR endpoints.",
            file=sys.stderr,
        )
        return 3

    payload = resp.json()
    endpoints = payload.get("data", [])
    if not isinstance(endpoints, list) or len(endpoints) == 0:
        print("No ZDR endpoints were returned.")
        return 0

    print(f"Found {len(endpoints)} Zero Data Retention endpoint(s):\n")
    for item in endpoints:
        if not isinstance(item, dict):
            continue
        model_id = item.get("model_id") or item.get("name") or "unknown"
        provider = item.get("provider_name") or item.get("tag") or "unknown"
        pricing = item.get("pricing") or {}
        prompt_price = pricing.get("prompt", "?")
        completion_price = pricing.get("completion", "?")
        print(
            f"- {model_id} | provider: {provider} | "
            f"in: {prompt_price}/tok | out: {completion_price}/tok"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
