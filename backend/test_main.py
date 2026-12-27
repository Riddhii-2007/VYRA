import base64
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from main import create_app

SAMPLE_HASH = "a" * 64


@pytest.fixture()
def client() -> TestClient:
    ephemeral_key = ec.generate_private_key(ec.SECP256R1())
    app = create_app(
        private_key_override=ephemeral_key,
        allowed_origins_override=["http://localhost:5173"],
    )
    return TestClient(app)


def test_expected_endpoints_exist(client: TestClient) -> None:
    paths = {route.path for route in client.app.routes}
    assert paths == {"/timestamp", "/verify", "/ai/review"}


def test_timestamp_and_verify_round_trip(client: TestClient) -> None:
    res = client.post("/timestamp", json={"hash": SAMPLE_HASH})
    assert res.status_code == 200
    body = res.json()
    assert set(body.keys()) == {"hash", "serverTime", "signature", "algorithm"}
    assert body["hash"] == SAMPLE_HASH
    assert len(base64.b64decode(body["signature"])) == 64

    verify_res = client.post(
        "/verify",
        json={
            "hash": body["hash"],
            "serverTime": body["serverTime"],
            "signature": body["signature"],
        },
    )
    assert verify_res.status_code == 200
    assert verify_res.json() == {"valid": True, "reason": None}


def test_timestamp_rejects_extra_fields_and_invalid_hashes(client: TestClient) -> None:
    extra = client.post(
        "/timestamp", json={"hash": SAMPLE_HASH, "message": "should be rejected"}
    )
    assert extra.status_code == 422

    bad_hex = client.post("/timestamp", json={"hash": "not-a-hash"})
    assert bad_hex.status_code == 422

    uppercase = client.post("/timestamp", json={"hash": "A" * 64})
    assert uppercase.status_code == 422


def test_verify_rejects_extra_fields_and_tampered_receipts(client: TestClient) -> None:
    res = client.post("/timestamp", json={"hash": SAMPLE_HASH})
    body = res.json()

    extra = client.post(
        "/verify",
        json={
            "hash": body["hash"],
            "serverTime": body["serverTime"],
            "signature": body["signature"],
            "extra": "nope",
        },
    )
    assert extra.status_code == 422

    wrong_hash = client.post(
        "/verify",
        json={
            "hash": "b" * 64,
            "serverTime": body["serverTime"],
            "signature": body["signature"],
        },
    )
    assert wrong_hash.status_code == 200
    assert wrong_hash.json()["valid"] is False

    wrong_time = client.post(
        "/verify",
        json={
            "hash": body["hash"],
            "serverTime": "2099-01-01T00:00:00Z",
            "signature": body["signature"],
        },
    )
    assert wrong_time.status_code == 200
    assert wrong_time.json()["valid"] is False

    raw = bytearray(base64.b64decode(body["signature"]))
    raw[0] ^= 0xFF
    tampered_sig = base64.b64encode(bytes(raw)).decode("ascii")
    wrong_sig = client.post(
        "/verify",
        json={
            "hash": body["hash"],
            "serverTime": body["serverTime"],
            "signature": tampered_sig,
        },
    )
    assert wrong_sig.status_code == 200
    assert wrong_sig.json()["valid"] is False


def test_cors_allows_configured_origin_only(client: TestClient) -> None:
    allowed = client.options(
        "/timestamp",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert allowed.headers.get("access-control-allow-origin") == "http://localhost:5173"

    blocked = client.options(
        "/timestamp",
        headers={
            "Origin": "https://untrusted.example",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert blocked.headers.get("access-control-allow-origin") is None


def test_rejects_wildcard_cors_and_missing_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("VYRA_TIMESTAMP_PRIVATE_KEY_PEM", raising=False)
    monkeypatch.delenv("VYRA_TIMESTAMP_PRIVATE_KEY_PATH", raising=False)
    with pytest.raises(RuntimeError):
        create_app(allowed_origins_override=["http://localhost:5173"])

    ephemeral_key = ec.generate_private_key(ec.SECP256R1())
    with pytest.raises(ValueError):
        create_app(
            private_key_override=ephemeral_key,
            allowed_origins_override=["*"],
        )


def test_ai_review_requires_explicit_consent(client: TestClient) -> None:
    response = client.post(
        "/ai/review",
        json={
            "consent": False,
            "incidentId": "incident-001",
            "messageIds": ["msg-001"],
            "redactedText": "msg-001 | Account A: Please stop contacting me.",
        },
    )
    assert response.status_code == 400


def test_ai_review_rejects_untrusted_message_ids(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    response = client.post(
        "/ai/review",
        json={
            "consent": True,
            "incidentId": "incident-001",
            "messageIds": ["msg/001"],
            "redactedText": "msg/001 | Account A: Please stop contacting me.",
        },
    )
    assert response.status_code == 422
