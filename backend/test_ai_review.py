"""Tests for backend/ai_review.py using mocked HTTP transport only (zero live calls)."""

from __future__ import annotations

import json
import logging

import httpx
from fastapi.testclient import TestClient

from ai_review import create_ai_review_app

ALLOWED_ORIGIN = "http://localhost:5173"
TEST_TOKEN = "test-local-token-abc123"


def _sample_payload(**overrides):
    base = {
        "redactedText": "msg-003 | Account A | 2026-12-19: Nice dp, we shud talk.",
        "messages": [
            {
                "messageId": "msg-003",
                "accountLabel": "Account A",
                "claimedAt": "2026-12-19T18:05:00+05:30",
                "text": "Nice dp, we shud talk.",
            }
        ],
        "consentConfirmed": True,
    }
    base.update(overrides)
    return base


def _mock_transport(captured: dict, response_status: int = 200, body: dict | None = None):
    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["body"] = json.loads(request.content.decode("utf-8"))
        if body is None:
            resp_body = {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "claims": [
                                        {
                                            "messageId": "msg-003",
                                            "claim": "Unwanted compliment followed by request to talk.",
                                            "quote": "Nice dp, we shud talk.",
                                        }
                                    ]
                                }
                            )
                        }
                    }
                ]
            }
        else:
            resp_body = body
        return httpx.Response(response_status, json=resp_body)

    return httpx.MockTransport(handler)


def test_requires_exact_origin_and_startup_token():
    captured: dict = {}
    app = create_ai_review_app(
        api_key_override="sk-fake",
        model_override="openai/gpt-4o-mini",
        allowed_origins_override=[ALLOWED_ORIGIN],
        local_token_override=TEST_TOKEN,
        transport_factory=lambda: _mock_transport(captured),
    )
    client = TestClient(app)

    # Missing Origin -> 403
    r_no_origin = client.post(
        "/ai-review",
        headers={"X-VYRA-Local-Token": TEST_TOKEN},
        json=_sample_payload(),
    )
    assert r_no_origin.status_code == 403

    # Wrong Origin -> 403
    r_bad_origin = client.post(
        "/ai-review",
        headers={"Origin": "https://evil.example", "X-VYRA-Local-Token": TEST_TOKEN},
        json=_sample_payload(),
    )
    assert r_bad_origin.status_code == 403

    # Missing / wrong token -> 401
    r_no_token = client.post(
        "/ai-review",
        headers={"Origin": ALLOWED_ORIGIN},
        json=_sample_payload(),
    )
    assert r_no_token.status_code == 401

    r_bad_token = client.post(
        "/ai-review",
        headers={"Origin": ALLOWED_ORIGIN, "X-VYRA-Local-Token": "wrong-token"},
        json=_sample_payload(),
    )
    assert r_bad_token.status_code == 401


def test_enforces_zdr_data_collection_deny_and_never_logs_case_text(caplog):
    captured: dict = {}
    app = create_ai_review_app(
        api_key_override="sk-fake",
        model_override="openai/gpt-4o-mini",
        allowed_origins_override=[ALLOWED_ORIGIN],
        local_token_override=TEST_TOKEN,
        transport_factory=lambda: _mock_transport(captured),
    )
    client = TestClient(app)

    with caplog.at_level(logging.DEBUG):
        resp = client.post(
            "/ai-review",
            headers={
                "Origin": ALLOWED_ORIGIN,
                "X-VYRA-Local-Token": TEST_TOKEN,
            },
            json=_sample_payload(),
        )

    assert resp.status_code == 200
    data = resp.json()
    assert data["zdrEnforced"] is True
    assert data["dataCollectionDenied"] is True
    assert captured["body"]["provider"] == {"zdr": True, "data_collection": "deny"}
    assert captured["body"]["max_tokens"] <= 800
    assert "<untrusted_case_data>" in captured["body"]["messages"][1]["content"]
    # Case text MUST NOT appear in logs
    assert "Nice dp, we shud talk." not in caplog.text


def test_fails_closed_when_no_zdr_provider_or_missing_key():
    app_no_zdr = create_ai_review_app(
        api_key_override="sk-fake",
        model_override="openai/gpt-4o-mini",
        allowed_origins_override=[ALLOWED_ORIGIN],
        local_token_override=TEST_TOKEN,
        transport_factory=lambda: _mock_transport({}, response_status=404, body={"error": "no endpoints"}),
    )
    c1 = TestClient(app_no_zdr)
    r1 = c1.post(
        "/ai-review",
        headers={"Origin": ALLOWED_ORIGIN, "X-VYRA-Local-Token": TEST_TOKEN},
        json=_sample_payload(),
    )
    assert r1.status_code == 503
    assert "zero-data-retention" in r1.json()["detail"].lower()

    app_no_key = create_ai_review_app(
        api_key_override="",
        model_override="openai/gpt-4o-mini",
        allowed_origins_override=[ALLOWED_ORIGIN],
        local_token_override=TEST_TOKEN,
    )
    c2 = TestClient(app_no_key)
    r2 = c2.post(
        "/ai-review",
        headers={"Origin": ALLOWED_ORIGIN, "X-VYRA-Local-Token": TEST_TOKEN},
        json=_sample_payload(),
    )
    assert r2.status_code == 503
    assert "OPENROUTER_API_KEY" in r2.json()["detail"]


def test_rejects_extra_fields_oversized_body_and_rate_limits():
    app = create_ai_review_app(
        api_key_override="sk-fake",
        model_override="openai/gpt-4o-mini",
        allowed_origins_override=[ALLOWED_ORIGIN],
        local_token_override=TEST_TOKEN,
        rate_limit_per_minute=2,
        transport_factory=lambda: _mock_transport({}),
    )
    client = TestClient(app)
    headers = {"Origin": ALLOWED_ORIGIN, "X-VYRA-Local-Token": TEST_TOKEN}

    # Extra field (image) rejected with 422
    r_extra = client.post(
        "/ai-review", headers=headers, json=_sample_payload(image="data:image/png;base64,abc")
    )
    assert r_extra.status_code == 422

    # Oversized body rejected with 413
    r_big = client.post(
        "/ai-review",
        headers=headers,
        json=_sample_payload(redactedText="x" * 25_000),
    )
    assert r_big.status_code == 413

    # Third call hits per-minute limit -> 429 (count includes earlier requests)
    r_limit = client.post("/ai-review", headers=headers, json=_sample_payload())
    assert r_limit.status_code == 429
