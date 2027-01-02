"""Tests for backend/telegram_relay.py using mocked Telegram Bot API only."""

from __future__ import annotations

import logging

import httpx
from fastapi.testclient import TestClient

from telegram_relay import create_telegram_relay_app

ALLOWED_ORIGIN = "http://localhost:5173"
LOCAL_TOKEN = "relay-local-token-xyz"
BOT_TOKEN = "123456:SECRET_BOT_TOKEN_NEVER_LOG"
JOIN_CODE = "join-code-secret-99"


def _make_mock_telegram(
    calls: list[tuple[str, str]],
    updates: list[dict],
    username: str = "vyra_test_bot",
    files: dict[str, tuple[str, bytes]] | None = None,
    file_errors: dict[str, int] | None = None,
):
    files_map = files or {}
    errors_map = file_errors or {}

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, str(request.url)))
        path = request.url.path
        if path.endswith("/getMe"):
            return httpx.Response(200, json={"ok": True, "result": {"username": username}})
        if path.endswith("/getUpdates"):
            # Return updates once on first poll, then empty list on subsequent polls
            payload = list(updates)
            updates.clear()
            return httpx.Response(200, json={"ok": True, "result": payload})
        if path.endswith("/getFile"):
            fid = request.url.params.get("file_id", "")
            if fid in errors_map:
                return httpx.Response(errors_map[fid], json={"ok": False})
            if fid not in files_map:
                return httpx.Response(404, json={"ok": False})
            fpath, fbytes = files_map[fid]
            return httpx.Response(
                200,
                json={"ok": True, "result": {"file_path": fpath, "file_size": len(fbytes)}},
            )
        if "/file/bot" in path:
            for fpath, fbytes in files_map.values():
                if path.endswith(f"/{fpath}"):
                    return httpx.Response(200, content=fbytes)
            return httpx.Response(500, content=b"download failed")
        raise AssertionError(f"Unexpected Telegram call: {request.method} {path}")

    return httpx.MockTransport(handler)


def test_requires_exact_origin_and_local_token():
    calls: list[tuple[str, str]] = []
    app = create_telegram_relay_app(
        bot_token_override=BOT_TOKEN,
        allowed_origins_override=[ALLOWED_ORIGIN],
        local_token_override=LOCAL_TOKEN,
        join_code_override=JOIN_CODE,
        transport_factory=lambda: _make_mock_telegram(calls, []),
    )
    client = TestClient(app)

    assert client.get("/telegram/status").status_code == 403
    assert (
        client.get(
            "/telegram/status",
            headers={"Origin": "https://evil.example", "X-VYRA-Local-Token": LOCAL_TOKEN},
        ).status_code
        == 403
    )
    assert client.get("/telegram/messages", headers={"Origin": ALLOWED_ORIGIN}).status_code == 401
    assert (
        client.get(
            "/telegram/messages",
            headers={"Origin": ALLOWED_ORIGIN, "X-VYRA-Local-Token": "wrong"},
        ).status_code
        == 401
    )
    assert calls == []


def test_empty_env_allowlist_works_with_join_link_and_never_logs_secrets(caplog):
    calls: list[tuple[str, str]] = []
    updates = [
        # Correct join code in private chat -> joins, /start hidden from Inbox
        {
            "update_id": 10,
            "message": {
                "message_id": 1,
                "chat": {"id": 5001, "type": "private"},
                "from": {"first_name": "Asha", "username": "asha_test"},
                "date": 1767180000,
                "text": f"/start {JOIN_CODE}",
            },
        },
        # Unsupported non-image media (video, PDF document) -> still dropped completely
        {
            "update_id": 11,
            "message": {
                "message_id": 2,
                "chat": {"id": 5001, "type": "private"},
                "from": {"first_name": "Asha", "username": "asha_test"},
                "date": 1767180005,
                "video": {"file_id": "vid-1"},
            },
        },
        {
            "update_id": 13,
            "message": {
                "message_id": 4,
                "chat": {"id": 5001, "type": "private"},
                "from": {"first_name": "Asha", "username": "asha_test"},
                "date": 1767180006,
                "document": {"file_id": "pdf-1", "mime_type": "application/pdf", "file_name": "doc.pdf"},
            },
        },
        # Real text message from joined private chat -> returned
        {
            "update_id": 12,
            "message": {
                "message_id": 3,
                "chat": {"id": 5001, "type": "private"},
                "from": {"first_name": "Asha", "username": "asha_test"},
                "date": 1767180010,
                "text": "Sensitive test message text 9876543210",
            },
        },
    ]

    app = create_telegram_relay_app(
        bot_token_override=BOT_TOKEN,
        allowed_chat_ids_override=set(),  # empty env allowlist MUST NOT return 503
        allowed_origins_override=[ALLOWED_ORIGIN],
        local_token_override=LOCAL_TOKEN,
        join_code_override=JOIN_CODE,
        transport_factory=lambda: _make_mock_telegram(calls, updates),
    )
    client = TestClient(app)
    headers = {"Origin": ALLOWED_ORIGIN, "X-VYRA-Local-Token": LOCAL_TOKEN}

    with caplog.at_level(logging.DEBUG):
        status_res = client.get("/telegram/status", headers=headers)
        assert status_res.status_code == 200
        status_data = status_res.json()
        assert status_data["configured"] is True
        assert status_data["joinLink"] == f"https://t.me/vyra_test_bot?start={JOIN_CODE}"
        assert status_data["joinedChatCount"] == 0

        msg_res = client.get("/telegram/messages?afterUpdateId=0", headers=headers)
        assert msg_res.status_code == 200
        body = msg_res.json()
        assert len(body["messages"]) == 1
        assert body["messages"][0]["text"] == "Sensitive test message text 9876543210"
        assert body["messages"][0]["sourceLabel"] == "Live (test bot)"
        assert body["messages"][0]["senderHandle"] == "@asha_test"
        assert all("/start" not in m["text"] for m in body["messages"])

    # Read-only check: only GET /getMe and GET /getUpdates
    assert all(method == "GET" for method, _ in calls)
    assert all(("/getMe" in url or "/getUpdates" in url) for _, url in calls)
    # Zero leakage of bot token or message text in logs
    assert BOT_TOKEN not in caplog.text
    assert "Sensitive test message text" not in caplog.text


def test_rejects_wrong_code_no_code_and_group_chat():
    calls: list[tuple[str, str]] = []
    updates = [
        # Wrong code in private chat
        {
            "update_id": 1,
            "message": {
                "message_id": 1,
                "chat": {"id": 7001, "type": "private"},
                "from": {"first_name": "Wrong"},
                "date": 1767180000,
                "text": "/start wrong-code",
            },
        },
        {
            "update_id": 2,
            "message": {
                "message_id": 2,
                "chat": {"id": 7001, "type": "private"},
                "from": {"first_name": "Wrong"},
                "date": 1767180001,
                "text": "Should be dropped (wrong code)",
            },
        },
        # Bare /start (no code) in private chat
        {
            "update_id": 3,
            "message": {
                "message_id": 3,
                "chat": {"id": 7002, "type": "private"},
                "from": {"first_name": "Bare"},
                "date": 1767180002,
                "text": "/start",
            },
        },
        {
            "update_id": 4,
            "message": {
                "message_id": 4,
                "chat": {"id": 7002, "type": "private"},
                "from": {"first_name": "Bare"},
                "date": 1767180003,
                "text": "Should be dropped (no code)",
            },
        },
        # Correct code in GROUP chat -> still rejected!
        {
            "update_id": 5,
            "message": {
                "message_id": 5,
                "chat": {"id": -100999, "type": "group"},
                "from": {"first_name": "GroupUser"},
                "date": 1767180004,
                "text": f"/start {JOIN_CODE}",
            },
        },
        {
            "update_id": 6,
            "message": {
                "message_id": 6,
                "chat": {"id": -100999, "type": "group"},
                "from": {"first_name": "GroupUser"},
                "date": 1767180005,
                "text": "Should be dropped (group chat)",
            },
        },
        # Correct code in SUPERGROUP chat -> also rejected!
        {
            "update_id": 7,
            "message": {
                "message_id": 7,
                "chat": {"id": -100888, "type": "supergroup"},
                "from": {"first_name": "SuperUser"},
                "date": 1767180006,
                "text": f"/start {JOIN_CODE}",
            },
        },
        {
            "update_id": 8,
            "message": {
                "message_id": 8,
                "chat": {"id": -100888, "type": "supergroup"},
                "from": {"first_name": "SuperUser"},
                "date": 1767180007,
                "text": "Should be dropped (supergroup chat)",
            },
        },
    ]

    app = create_telegram_relay_app(
        bot_token_override=BOT_TOKEN,
        allowed_chat_ids_override=set(),
        allowed_origins_override=[ALLOWED_ORIGIN],
        local_token_override=LOCAL_TOKEN,
        join_code_override=JOIN_CODE,
        transport_factory=lambda: _make_mock_telegram(calls, updates),
    )
    client = TestClient(app)
    headers = {"Origin": ALLOWED_ORIGIN, "X-VYRA-Local-Token": LOCAL_TOKEN}

    res = client.get("/telegram/messages?afterUpdateId=0", headers=headers)
    assert res.status_code == 200
    assert res.json()["messages"] == []

    status = client.get("/telegram/status", headers=headers).json()
    assert status["joinedChatCount"] == 0
    assert status["allowedChatCount"] == 0


def test_optional_env_allowlist_and_missing_token_returns_503():
    calls: list[tuple[str, str]] = []
    updates = [
        {
            "update_id": 20,
            "message": {
                "message_id": 9,
                "chat": {"id": 4242, "type": "private"},
                "from": {"first_name": "EnvAllowed"},
                "date": 1767180100,
                "text": "Allowed by env list",
            },
        },
    ]

    app = create_telegram_relay_app(
        bot_token_override=BOT_TOKEN,
        allowed_chat_ids_override={4242},
        allowed_origins_override=[ALLOWED_ORIGIN],
        local_token_override=LOCAL_TOKEN,
        join_code_override=JOIN_CODE,
        transport_factory=lambda: _make_mock_telegram(calls, updates),
    )
    client = TestClient(app)
    headers = {"Origin": ALLOWED_ORIGIN, "X-VYRA-Local-Token": LOCAL_TOKEN}
    res = client.get("/telegram/messages?afterUpdateId=0", headers=headers)
    assert res.status_code == 200
    assert [m["text"] for m in res.json()["messages"]] == ["Allowed by env list"]

    app_unconfigured = create_telegram_relay_app(
        bot_token_override="",
        allowed_origins_override=[ALLOWED_ORIGIN],
        local_token_override=LOCAL_TOKEN,
        join_code_override=JOIN_CODE,
    )
    c2 = TestClient(app_unconfigured)
    assert c2.get("/telegram/messages", headers=headers).status_code == 503


def test_image_attachments_no_auto_download_magic_bytes_and_error_handling(caplog):
    valid_jpeg = b"\xff\xd8\xff\xe0\x00\x10JFIFfake-jpeg-bytes"
    valid_png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRfake-png"
    disguised_svg = b"<svg xmlns='http://www.w3.org/2000/svg'></svg>"

    calls: list[tuple[str, str]] = []
    updates = [
        # Account A sends photo with caption
        {
            "update_id": 100,
            "message": {
                "message_id": 1,
                "chat": {"id": 1001, "type": "private"},
                "from": {"first_name": "Account A", "username": "acct_a"},
                "date": 1767180200,
                "caption": "Check this photo",
                "photo": [
                    {"file_id": "thumb-a", "width": 90, "height": 90, "file_size": 500},
                    {"file_id": "full-a", "width": 800, "height": 600, "file_size": len(valid_jpeg)},
                ],
            },
        },
        # Account B sends PNG image document (captionless)
        {
            "update_id": 101,
            "message": {
                "message_id": 2,
                "chat": {"id": 2002, "type": "private"},
                "from": {"first_name": "Account B", "username": "acct_b"},
                "date": 1767180210,
                "document": {
                    "file_id": "png-b",
                    "file_name": "../evil/photo.png",
                    "mime_type": "image/png",
                    "file_size": len(valid_png),
                },
            },
        },
        # Unsupported image format (GIF)
        {
            "update_id": 102,
            "message": {
                "message_id": 3,
                "chat": {"id": 1001, "type": "private"},
                "from": {"first_name": "Account A", "username": "acct_a"},
                "date": 1767180220,
                "document": {
                    "file_id": "gif-a",
                    "file_name": "anim.gif",
                    "mime_type": "image/gif",
                    "file_size": 1200,
                },
            },
        },
        # Oversized photo (> 5 MiB)
        {
            "update_id": 103,
            "message": {
                "message_id": 4,
                "chat": {"id": 1001, "type": "private"},
                "from": {"first_name": "Account A", "username": "acct_a"},
                "date": 1767180230,
                "photo": [
                    {"file_id": "huge-a", "width": 4000, "height": 3000, "file_size": 6 * 1024 * 1024},
                ],
            },
        },
        # Malformed photo metadata
        {
            "update_id": 104,
            "message": {
                "message_id": 5,
                "chat": {"id": 1001, "type": "private"},
                "from": {"first_name": "Account A", "username": "acct_a"},
                "date": 1767180240,
                "photo": [{"file_id": "broken"}],
            },
        },
        # Disguised non-image claiming image/jpeg
        {
            "update_id": 105,
            "message": {
                "message_id": 6,
                "chat": {"id": 1001, "type": "private"},
                "from": {"first_name": "Account A", "username": "acct_a"},
                "date": 1767180250,
                "document": {
                    "file_id": "fake-jpg",
                    "file_name": "trick.jpg",
                    "mime_type": "image/jpeg",
                    "file_size": len(disguised_svg),
                },
            },
        },
        # Upstream download failure
        {
            "update_id": 106,
            "message": {
                "message_id": 7,
                "chat": {"id": 2002, "type": "private"},
                "from": {"first_name": "Account B", "username": "acct_b"},
                "date": 1767180260,
                "photo": [
                    {"file_id": "fail-b", "width": 640, "height": 480, "file_size": 200},
                ],
            },
        },
        # Path traversal returned by Telegram getFile
        {
            "update_id": 107,
            "message": {
                "message_id": 8,
                "chat": {"id": 2002, "type": "private"},
                "from": {"first_name": "Account B", "username": "acct_b"},
                "date": 1767180270,
                "photo": [
                    {"file_id": "trav-b", "width": 640, "height": 480, "file_size": 200},
                ],
            },
        },
    ]

    files = {
        "full-a": ("photos/full_a.jpg", valid_jpeg),
        "png-b": ("documents/photo_b.png", valid_png),
        "fake-jpg": ("documents/trick.jpg", disguised_svg),
        "trav-b": ("../secret/passwd", valid_jpeg),
    }

    app = create_telegram_relay_app(
        bot_token_override=BOT_TOKEN,
        allowed_chat_ids_override={1001, 2002},
        allowed_origins_override=[ALLOWED_ORIGIN],
        local_token_override=LOCAL_TOKEN,
        join_code_override=JOIN_CODE,
        transport_factory=lambda: _make_mock_telegram(
            calls, updates, files=files, file_errors={"fail-b": 502}
        ),
    )
    client = TestClient(app)
    headers = {"Origin": ALLOWED_ORIGIN, "X-VYRA-Local-Token": LOCAL_TOKEN}

    with caplog.at_level(logging.DEBUG):
        res = client.get("/telegram/messages?afterUpdateId=0", headers=headers)
        assert res.status_code == 200
        msgs = res.json()["messages"]
        assert len(msgs) == 8

        # NO auto-download happened during polling!
        assert not any("/getFile" in url or "/file/bot" in url for _, url in calls)

        by_msg = {m["messageId"]: m for m in msgs}
        assert by_msg[1]["chatId"] == 1001
        assert by_msg[1]["text"] == "Check this photo"
        assert by_msg[1]["attachment"]["status"] == "available"
        assert by_msg[2]["chatId"] == 2002
        assert by_msg[2]["text"] == ""
        assert by_msg[2]["attachment"]["fileName"] == "photo.png"
        assert by_msg[3]["attachment"]["status"] == "unsupported"
        assert by_msg[4]["attachment"]["status"] == "oversized"
        assert by_msg[5]["attachment"]["status"] == "malformed"

        # Media endpoint enforces auth
        assert client.get("/telegram/media/media-tg-1001-1").status_code == 403
        assert (
            client.get(
                "/telegram/media/media-tg-1001-1",
                headers={"Origin": ALLOWED_ORIGIN, "X-VYRA-Local-Token": "wrong"},
            ).status_code
            == 401
        )

        # Valid JPEG & PNG succeed with nosniff and no-store
        r1 = client.get("/telegram/media/media-tg-1001-1", headers=headers)
        assert r1.status_code == 200
        assert r1.headers["content-type"] == "image/jpeg"
        assert r1.headers["x-content-type-options"] == "nosniff"
        assert r1.headers["cache-control"] == "no-store"
        assert r1.content == valid_jpeg

        r2 = client.get("/telegram/media/media-tg-2002-2", headers=headers)
        assert r2.status_code == 200
        assert r2.headers["content-type"] == "image/png"
        assert r2.content == valid_png

        # Unsupported, oversized, malformed, disguised SVG, failed download, traversal all fail safely
        assert client.get("/telegram/media/media-tg-1001-3", headers=headers).status_code == 415
        assert client.get("/telegram/media/media-tg-1001-4", headers=headers).status_code == 413
        assert client.get("/telegram/media/media-tg-1001-5", headers=headers).status_code == 422
        assert client.get("/telegram/media/media-tg-1001-6", headers=headers).status_code == 415
        assert client.get("/telegram/media/media-tg-2002-7", headers=headers).status_code == 502
        assert client.get("/telegram/media/media-tg-2002-8", headers=headers).status_code == 502
        assert client.get("/telegram/media/does-not-exist", headers=headers).status_code == 404

    assert BOT_TOKEN not in caplog.text
    assert "fake-jpeg-bytes" not in caplog.text
    assert all(method == "GET" for method, _ in calls)
