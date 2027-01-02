"""Strictly separated local read-only FastAPI relay for a Telegram test bot.

Runs locally on 127.0.0.1:8002 ONLY (separate from backend/main.py on 8000 and
backend/ai_review.py on 8001).

Uses long polling (GET getUpdates) with a normal Telegram test bot:
  - Read-only: never sends, edits, or deletes anything in Telegram.
  - Text messages and supported image attachments only (JPEG, PNG, WebP):
    never auto-downloads images during polling. Videos, stickers, audio, voice,
    animations, non-image documents, and edits are dropped.
  - Access control: requires exact allowed Origin (403) and per-startup random
    X-VYRA-Local-Token (401, constant-time compare).
  - Join flow: creates a random per-startup join code. A PRIVATE chat sending
    `/start <code>` with the exact code is allowed until the relay stops.
    Optional TELEGRAM_ALLOWED_CHAT_IDS in backend/.env is also honored.
    Group/supergroup/channel chats, wrong codes, and bare `/start` are dropped.
    `/start` messages are NEVER returned to the Inbox.
  - Zero leakage: bot token lives in untracked backend/.env, httpx/httpcore INFO
    logs are silenced (Bot API URLs include the token), and message text and
    image bytes are NEVER logged or written to disk (small bounded RAM buffer only).
"""

from __future__ import annotations

import logging
import os
import re
import secrets
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Literal

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel

# Silence HTTP client request logs because Telegram Bot API URLs contain /bot<TOKEN>/.
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)

DEFAULT_ALLOWED_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]
TELEGRAM_API_BASE = "https://api.telegram.org"
MAX_BUFFERED_MESSAGES = 200
MAX_PENDING_MEDIA = 200
MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MiB strict cap
MAX_POLL_TIMEOUT_SECONDS = 5
START_COMMAND_RE = re.compile(r"^/start(?:\s+(\S+))?\s*$")
ALLOWED_IMAGE_MIMES = {"image/jpeg", "image/png", "image/webp"}
SAFE_FILENAME_RE = re.compile(r"[^a-zA-Z0-9._-]+")


class TelegramStatusResponse(BaseModel):
    configured: bool
    botUsername: str | None
    joinLink: str | None
    allowedChatCount: int
    staticAllowlistCount: int
    joinedChatCount: int


class TelegramImageAttachment(BaseModel):
    mediaId: str
    fileName: str
    mimeType: str
    sizeBytes: int
    width: int
    height: int
    status: Literal["available", "oversized", "unsupported", "malformed"]
    reason: str | None = None


class TelegramTextMessage(BaseModel):
    updateId: int
    messageId: int
    chatId: int
    senderName: str
    senderHandle: str | None
    claimedAt: str
    text: str
    sourceLabel: str = "Live (test bot)"
    attachment: TelegramImageAttachment | None = None


class TelegramMessagesResponse(BaseModel):
    messages: list[TelegramTextMessage]
    latestUpdateId: int
    botUsername: str | None
    joinLink: str | None


def detect_image_mime_from_bytes(data: bytes) -> str | None:
    """Detect JPEG, PNG, or WebP from magic bytes only (never trusts extension/MIME)."""
    if len(data) >= 3 and data[0:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if len(data) >= 8 and data[0:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(data) >= 12 and data[0:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _sanitize_filename(raw: object, fallback: str) -> str:
    if not isinstance(raw, str) or not raw.strip():
        return fallback
    base = Path(raw.strip()).name
    cleaned = SAFE_FILENAME_RE.sub("_", base).strip("._")
    if not cleaned:
        return fallback
    return cleaned[:80]


def _is_safe_telegram_file_path(file_path: object) -> bool:
    if not isinstance(file_path, str):
        return False
    cleaned = file_path.strip()
    if not cleaned or cleaned.startswith("/") or cleaned.startswith("\\"):
        return False
    if ".." in cleaned or "://" in cleaned or "\\" in cleaned:
        return False
    return True


def _parse_allowed_origins() -> list[str]:
    raw = os.getenv("VYRA_ALLOWED_ORIGINS", "").strip()
    origins = (
        [item.strip() for item in raw.split(",") if item.strip()]
        if raw
        else list(DEFAULT_ALLOWED_ORIGINS)
    )
    if "*" in origins:
        raise ValueError("Wildcard CORS origin '*' is not permitted.")
    return origins


def _parse_static_chat_ids(raw: str | None) -> set[int]:
    if not raw or not raw.strip():
        return set()
    allowed: set[int] = set()
    for part in raw.split(","):
        cleaned = part.strip()
        if not cleaned:
            continue
        try:
            allowed.add(int(cleaned))
        except ValueError:
            continue
    return allowed


def _format_unix_utc(value: object) -> str:
    if isinstance(value, (int, float)):
        return (
            datetime.fromtimestamp(value, tz=timezone.utc)
            .isoformat()
            .replace("+00:00", "Z")
        )
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _extract_sender(message: dict) -> tuple[str, str | None]:
    sender = message.get("from")
    if not isinstance(sender, dict):
        return "Telegram sender", None
    first = str(sender.get("first_name", "")).strip()
    last = str(sender.get("last_name", "")).strip()
    full_name = " ".join(part for part in (first, last) if part).strip()
    username = str(sender.get("username", "")).strip()
    handle = f"@{username}" if username else None
    display = full_name or handle or "Telegram sender"
    return display[:80], (handle[:64] if handle else None)


def _extract_image_attachment(
    message: dict, chat_id: int, message_id: int
) -> tuple[TelegramImageAttachment, str | None] | None:
    """Return (attachment_meta, telegram_file_id_or_none) for photos/image documents.

    Returns None when the message has no photo or image-document attachment.
    Videos, animations, stickers, audio, voice, and non-image documents are ignored.
    """
    media_id = f"media-tg-{chat_id}-{message_id}"

    raw_photo = message.get("photo")
    if raw_photo is not None:
        if not isinstance(raw_photo, list) or len(raw_photo) == 0:
            return (
                TelegramImageAttachment(
                    mediaId=media_id,
                    fileName=f"telegram_photo_{message_id}.jpg",
                    mimeType="image/jpeg",
                    sizeBytes=0,
                    width=0,
                    height=0,
                    status="malformed",
                    reason="Telegram photo attachment metadata was incomplete.",
                ),
                None,
            )

        valid_sizes: list[dict] = []
        for entry in raw_photo:
            if not isinstance(entry, dict):
                continue
            fid = entry.get("file_id")
            w = entry.get("width")
            h = entry.get("height")
            fsize = entry.get("file_size", 0)
            if (
                isinstance(fid, str)
                and fid.strip()
                and isinstance(w, int)
                and w > 0
                and isinstance(h, int)
                and h > 0
                and isinstance(fsize, int)
                and fsize >= 0
            ):
                valid_sizes.append(entry)

        if not valid_sizes:
            return (
                TelegramImageAttachment(
                    mediaId=media_id,
                    fileName=f"telegram_photo_{message_id}.jpg",
                    mimeType="image/jpeg",
                    sizeBytes=0,
                    width=0,
                    height=0,
                    status="malformed",
                    reason="Telegram photo attachment was missing valid dimensions or file ID.",
                ),
                None,
            )

        within_limit = [
            s for s in valid_sizes if int(s.get("file_size", 0)) <= MAX_IMAGE_BYTES
        ]
        if not within_limit:
            largest = max(valid_sizes, key=lambda s: int(s.get("file_size", 0)))
            return (
                TelegramImageAttachment(
                    mediaId=media_id,
                    fileName=f"telegram_photo_{message_id}.jpg",
                    mimeType="image/jpeg",
                    sizeBytes=int(largest.get("file_size", 0)),
                    width=int(largest["width"]),
                    height=int(largest["height"]),
                    status="oversized",
                    reason="Image exceeds the 5 MiB limit and was not downloaded.",
                ),
                None,
            )

        best = max(
            within_limit,
            key=lambda s: (int(s["width"]) * int(s["height"]), int(s.get("file_size", 0))),
        )
        return (
            TelegramImageAttachment(
                mediaId=media_id,
                fileName=f"telegram_photo_{message_id}.jpg",
                mimeType="image/jpeg",
                sizeBytes=int(best.get("file_size", 0)),
                width=int(best["width"]),
                height=int(best["height"]),
                status="available",
            ),
            str(best["file_id"]).strip(),
        )

    raw_doc = message.get("document")
    if isinstance(raw_doc, dict):
        mime = str(raw_doc.get("mime_type", "")).strip().lower()
        # Only handle image/* documents; non-image documents remain dropped.
        if not mime.startswith("image/"):
            return None
        file_name = _sanitize_filename(
            raw_doc.get("file_name"), f"telegram_image_{message_id}"
        )
        fsize = raw_doc.get("file_size", 0)
        if not isinstance(fsize, int) or fsize < 0:
            fsize = 0
        fid = raw_doc.get("file_id")
        if mime not in ALLOWED_IMAGE_MIMES:
            return (
                TelegramImageAttachment(
                    mediaId=media_id,
                    fileName=file_name,
                    mimeType=mime,
                    sizeBytes=fsize,
                    width=0,
                    height=0,
                    status="unsupported",
                    reason="Only JPEG, PNG, and WebP images are supported.",
                ),
                None,
            )
        if not isinstance(fid, str) or not fid.strip():
            return (
                TelegramImageAttachment(
                    mediaId=media_id,
                    fileName=file_name,
                    mimeType=mime,
                    sizeBytes=fsize,
                    width=0,
                    height=0,
                    status="malformed",
                    reason="Telegram image attachment was missing a valid file ID.",
                ),
                None,
            )
        if fsize > MAX_IMAGE_BYTES:
            return (
                TelegramImageAttachment(
                    mediaId=media_id,
                    fileName=file_name,
                    mimeType=mime,
                    sizeBytes=fsize,
                    width=0,
                    height=0,
                    status="oversized",
                    reason="Image exceeds the 5 MiB limit and was not downloaded.",
                ),
                None,
            )
        return (
            TelegramImageAttachment(
                mediaId=media_id,
                fileName=file_name,
                mimeType=mime,
                sizeBytes=fsize,
                width=0,
                height=0,
                status="available",
            ),
            fid.strip(),
        )

    return None


TransportFactory = Callable[[], httpx.BaseTransport | None]


def create_telegram_relay_app(
    *,
    bot_token_override: str | None = None,
    allowed_chat_ids_override: set[int] | None = None,
    allowed_origins_override: list[str] | None = None,
    local_token_override: str | None = None,
    join_code_override: str | None = None,
    transport_factory: TransportFactory | None = None,
    announce_token: bool = False,
) -> FastAPI:
    origins = (
        allowed_origins_override
        if allowed_origins_override is not None
        else _parse_allowed_origins()
    )
    if "*" in origins:
        raise ValueError("Wildcard CORS origin '*' is not permitted.")

    local_token = local_token_override or secrets.token_urlsafe(32)
    join_code = join_code_override or secrets.token_urlsafe(12)
    static_allowed_chats: set[int] = (
        set(allowed_chat_ids_override)
        if allowed_chat_ids_override is not None
        else _parse_static_chat_ids(os.getenv("TELEGRAM_ALLOWED_CHAT_IDS", ""))
    )
    session_allowed_chats: set[int] = set()
    buffered_messages: deque[TelegramTextMessage] = deque(maxlen=MAX_BUFFERED_MESSAGES)
    pending_media_order: deque[str] = deque()
    pending_media: dict[str, dict[str, object]] = {}
    state: dict[str, object] = {
        "next_offset": 0,
        "latest_update_id": 0,
        "bot_username": None,
    }

    if announce_token:
        print(
            "\nVYRA Telegram relay local token (paste into Inbox; kept in memory only):\n"
            f"{local_token}\n",
            flush=True,
        )

    app = FastAPI(
        title="VYRA Local Telegram Test-Bot Relay",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_methods=["GET", "OPTIONS"],
        allow_headers=["X-VYRA-Local-Token"],
        allow_credentials=False,
    )

    def _require_local_access(request: Request) -> None:
        origin = request.headers.get("origin", "").strip()
        if not origin or origin not in origins:
            raise HTTPException(
                status_code=403,
                detail="Origin is not allowed for the local Telegram relay.",
            )
        provided = request.headers.get("x-vyra-local-token", "").strip()
        if not provided or not secrets.compare_digest(provided, local_token):
            raise HTTPException(
                status_code=401,
                detail="Invalid or missing local Telegram relay token.",
            )

    def _resolve_bot_token() -> str:
        token = (
            bot_token_override
            if bot_token_override is not None
            else os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
        )
        return token

    def _join_link() -> str | None:
        username = state.get("bot_username")
        if isinstance(username, str) and username:
            return f"https://t.me/{username}?start={join_code}"
        return None

    def _remember_media(media_id: str, meta: TelegramImageAttachment, file_id: str | None) -> None:
        if media_id not in pending_media:
            while len(pending_media_order) >= MAX_PENDING_MEDIA:
                oldest = pending_media_order.popleft()
                pending_media.pop(oldest, None)
            pending_media_order.append(media_id)
        pending_media[media_id] = {
            "meta": meta,
            "fileId": file_id,
        }

    async def _fetch_bot_username(client: httpx.AsyncClient, bot_token: str) -> None:
        if state.get("bot_username"):
            return
        try:
            resp = await client.get(f"{TELEGRAM_API_BASE}/bot{bot_token}/getMe")
            if resp.status_code != 200:
                return
            data = resp.json()
            if data.get("ok") and isinstance(data.get("result"), dict):
                username = data["result"].get("username")
                if isinstance(username, str) and username.strip():
                    state["bot_username"] = username.strip()
        except Exception:
            # Never log exceptions that might include the Bot API URL containing the token.
            return

    def _process_update(update: object) -> None:
        if not isinstance(update, dict):
            return
        update_id = update.get("update_id")
        if not isinstance(update_id, int):
            return

        if update_id >= int(state["next_offset"]):  # type: ignore[arg-type]
            state["next_offset"] = update_id + 1
        if update_id > int(state["latest_update_id"]):  # type: ignore[arg-type]
            state["latest_update_id"] = update_id

        # Ignore edited messages, channel posts, callbacks, and non-message updates.
        message = update.get("message")
        if not isinstance(message, dict):
            return

        chat = message.get("chat")
        if not isinstance(chat, dict):
            return
        chat_id = chat.get("id")
        chat_type = str(chat.get("type", ""))
        if not isinstance(chat_id, int):
            return

        raw_text = message.get("text")
        text_str = raw_text if isinstance(raw_text, str) else ""

        # Never forward any /start command message to the Inbox.
        if text_str.strip():
            start_match = START_COMMAND_RE.match(text_str)
            if start_match:
                candidate_code = start_match.group(1) or ""
                # Only a private chat sending the exact startup join code may join.
                if (
                    chat_type == "private"
                    and candidate_code
                    and secrets.compare_digest(candidate_code, join_code)
                ):
                    session_allowed_chats.add(chat_id)
                return

        # Enforce allowed chats: optional env allowlist OR joined private chat.
        is_static_allowed = chat_id in static_allowed_chats
        is_session_allowed = chat_type == "private" and chat_id in session_allowed_chats
        if not (is_static_allowed or is_session_allowed):
            return

        message_id = message.get("message_id")
        if not isinstance(message_id, int):
            return

        attachment_result = _extract_image_attachment(message, chat_id, message_id)
        caption_str = message.get("caption")
        effective_text = (
            text_str
            if text_str.strip()
            else (caption_str if isinstance(caption_str, str) else "")
        )

        # Drop updates that have neither text nor a supported/reportable image attachment.
        if not effective_text.strip() and attachment_result is None:
            return

        attachment_meta: TelegramImageAttachment | None = None
        if attachment_result is not None:
            attachment_meta, file_id = attachment_result
            _remember_media(attachment_meta.mediaId, attachment_meta, file_id)

        sender_name, sender_handle = _extract_sender(message)
        buffered_messages.append(
            TelegramTextMessage(
                updateId=update_id,
                messageId=message_id,
                chatId=chat_id,
                senderName=sender_name,
                senderHandle=sender_handle,
                claimedAt=_format_unix_utc(message.get("date")),
                text=effective_text,
                attachment=attachment_meta,
            )
        )

    @app.get("/telegram/status", response_model=TelegramStatusResponse)
    async def get_status(request: Request) -> TelegramStatusResponse:
        _require_local_access(request)
        bot_token = _resolve_bot_token()
        if bot_token and not state.get("bot_username"):
            transport = transport_factory() if transport_factory else None
            async with httpx.AsyncClient(
                timeout=MAX_POLL_TIMEOUT_SECONDS, transport=transport
            ) as client:
                await _fetch_bot_username(client, bot_token)

        total_allowed = len(static_allowed_chats | session_allowed_chats)
        return TelegramStatusResponse(
            configured=bool(bot_token),
            botUsername=(
                str(state["bot_username"]) if state.get("bot_username") else None
            ),
            joinLink=_join_link() if bot_token else None,
            allowedChatCount=total_allowed,
            staticAllowlistCount=len(static_allowed_chats),
            joinedChatCount=len(session_allowed_chats),
        )

    @app.get("/telegram/messages", response_model=TelegramMessagesResponse)
    async def get_messages(
        request: Request,
        afterUpdateId: int = Query(default=0, ge=0),
    ) -> TelegramMessagesResponse:
        _require_local_access(request)
        bot_token = _resolve_bot_token()
        if not bot_token:
            raise HTTPException(
                status_code=503,
                detail="Telegram relay is not configured: set TELEGRAM_BOT_TOKEN in backend/.env.",
            )

        transport = transport_factory() if transport_factory else None
        try:
            async with httpx.AsyncClient(
                timeout=MAX_POLL_TIMEOUT_SECONDS + 2, transport=transport
            ) as client:
                await _fetch_bot_username(client, bot_token)
                params = {
                    "offset": int(state["next_offset"]),  # type: ignore[arg-type]
                    "timeout": 0,
                    "allowed_updates": '["message"]',
                }
                upstream = await client.get(
                    f"{TELEGRAM_API_BASE}/bot{bot_token}/getUpdates",
                    params=params,
                )
        except httpx.RequestError:
            raise HTTPException(
                status_code=503,
                detail="Could not reach Telegram Bot API (offline or network unavailable).",
            )

        if upstream.status_code != 200:
            raise HTTPException(
                status_code=502,
                detail="Telegram Bot API returned an unexpected status.",
            )

        try:
            payload = upstream.json()
        except Exception:
            raise HTTPException(
                status_code=502,
                detail="Could not parse Telegram Bot API response.",
            )

        if not isinstance(payload, dict) or payload.get("ok") is not True:
            raise HTTPException(
                status_code=502,
                detail="Telegram Bot API reported an error.",
            )

        updates = payload.get("result")
        if isinstance(updates, list):
            for update in updates:
                _process_update(update)

        filtered = [m for m in buffered_messages if m.updateId > afterUpdateId]
        return TelegramMessagesResponse(
            messages=filtered,
            latestUpdateId=int(state["latest_update_id"]),  # type: ignore[arg-type]
            botUsername=(
                str(state["bot_username"]) if state.get("bot_username") else None
            ),
            joinLink=_join_link(),
        )

    @app.get("/telegram/media/{media_id}")
    async def get_media(request: Request, media_id: str) -> Response:
        _require_local_access(request)
        bot_token = _resolve_bot_token()
        if not bot_token:
            raise HTTPException(
                status_code=503,
                detail="Telegram relay is not configured: set TELEGRAM_BOT_TOKEN in backend/.env.",
            )

        entry = pending_media.get(media_id)
        if not entry:
            raise HTTPException(
                status_code=404,
                detail="Requested image attachment is not available in the local relay buffer.",
            )

        meta = entry["meta"]
        file_id = entry["fileId"]
        assert isinstance(meta, TelegramImageAttachment)
        if meta.status == "oversized":
            raise HTTPException(
                status_code=413,
                detail=meta.reason or "Image exceeds the 5 MiB limit.",
            )
        if meta.status == "unsupported":
            raise HTTPException(
                status_code=415,
                detail=meta.reason or "Only JPEG, PNG, and WebP images are supported.",
            )
        if meta.status != "available" or not isinstance(file_id, str) or not file_id:
            raise HTTPException(
                status_code=422,
                detail=meta.reason or "Image attachment metadata is malformed.",
            )

        transport = transport_factory() if transport_factory else None
        try:
            async with httpx.AsyncClient(
                timeout=MAX_POLL_TIMEOUT_SECONDS + 5, transport=transport
            ) as client:
                file_meta_resp = await client.get(
                    f"{TELEGRAM_API_BASE}/bot{bot_token}/getFile",
                    params={"file_id": file_id},
                )
                if file_meta_resp.status_code != 200:
                    raise HTTPException(
                        status_code=502,
                        detail="Could not look up image file from Telegram Bot API.",
                    )
                try:
                    file_meta_json = file_meta_resp.json()
                except Exception:
                    raise HTTPException(
                        status_code=502,
                        detail="Could not parse Telegram file metadata response.",
                    )
                if (
                    not isinstance(file_meta_json, dict)
                    or file_meta_json.get("ok") is not True
                    or not isinstance(file_meta_json.get("result"), dict)
                ):
                    raise HTTPException(
                        status_code=502,
                        detail="Telegram Bot API reported an error looking up the image.",
                    )
                result_obj = file_meta_json["result"]
                reported_size = result_obj.get("file_size", 0)
                if isinstance(reported_size, int) and reported_size > MAX_IMAGE_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail="Image exceeds the 5 MiB limit and was not downloaded.",
                    )
                file_path = result_obj.get("file_path")
                if not _is_safe_telegram_file_path(file_path):
                    raise HTTPException(
                        status_code=502,
                        detail="Telegram returned an invalid file path for the image.",
                    )

                raw_chunks: list[bytes] = []
                total_read = 0
                async with client.stream(
                    "GET",
                    f"{TELEGRAM_API_BASE}/file/bot{bot_token}/{file_path}",
                ) as dl_resp:
                    if dl_resp.status_code != 200:
                        raise HTTPException(
                            status_code=502,
                            detail="Failed to download image bytes from Telegram Bot API.",
                        )
                    async for chunk in dl_resp.aiter_bytes():
                        total_read += len(chunk)
                        if total_read > MAX_IMAGE_BYTES:
                            raise HTTPException(
                                status_code=413,
                                detail="Image exceeds the 5 MiB limit and was stopped.",
                            )
                        raw_chunks.append(chunk)
                image_bytes = b"".join(raw_chunks)
        except httpx.RequestError:
            raise HTTPException(
                status_code=503,
                detail="Could not reach Telegram Bot API to download the image.",
            )

        detected_mime = detect_image_mime_from_bytes(image_bytes)
        if detected_mime not in ALLOWED_IMAGE_MIMES:
            raise HTTPException(
                status_code=415,
                detail="Downloaded file is not a supported JPEG, PNG, or WebP image.",
            )

        return Response(
            content=image_bytes,
            media_type=detected_mime,
            headers={
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )

    return app


def get_default_app() -> FastAPI:
    load_dotenv(Path(__file__).with_name(".env"), override=False)
    return create_telegram_relay_app(announce_token=True)
