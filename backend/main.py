"""Minimal FastAPI evidence timestamping service.

Strictly two endpoints:
  - POST /timestamp: accepts ONLY a 64-char lowercase SHA-256 hex hash.
  - POST /verify: accepts ONLY hash, serverTime, and signature.

Private key is loaded exclusively from environment variables and never stored in
source code or the repository. CORS allows only configured app origins.
"""

from __future__ import annotations

import base64
import os
from datetime import datetime, timezone
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import (
    decode_dss_signature,
    encode_dss_signature,
)
from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field

ALGORITHM_NAME = "ECDSA-P256-SHA256-P1363"
DEFAULT_ALLOWED_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]

load_dotenv(Path(__file__).with_name(".env"), override=False)


class TimestampRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    hash: str = Field(..., pattern=r"^[0-9a-f]{64}$")


class TimestampResponse(BaseModel):
    hash: str
    serverTime: str
    signature: str
    algorithm: str


class VerifyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    hash: str = Field(..., pattern=r"^[0-9a-f]{64}$")
    serverTime: str = Field(..., min_length=10, max_length=64)
    signature: str = Field(..., min_length=16, max_length=256)


class VerifyResponse(BaseModel):
    valid: bool
    reason: str | None


def _der_to_p1363(der_signature: bytes) -> bytes:
    r, s = decode_dss_signature(der_signature)
    return r.to_bytes(32, "big") + s.to_bytes(32, "big")


def _p1363_to_der(raw_signature: bytes) -> bytes:
    if len(raw_signature) != 64:
        raise ValueError("Signature must be 64 bytes (IEEE P1363 P-256).")
    r = int.from_bytes(raw_signature[:32], "big")
    s = int.from_bytes(raw_signature[32:], "big")
    return encode_dss_signature(r, s)


def _load_private_key() -> ec.EllipticCurvePrivateKey:
    pem_inline = os.getenv("VYRA_TIMESTAMP_PRIVATE_KEY_PEM", "").strip()
    if pem_inline:
        pem_bytes = pem_inline.replace("\\n", "\n").encode("utf-8")
    else:
        key_path_str = os.getenv("VYRA_TIMESTAMP_PRIVATE_KEY_PATH", "").strip()
        if not key_path_str:
            raise RuntimeError(
                "Missing signing key configuration. Set VYRA_TIMESTAMP_PRIVATE_KEY_PATH "
                "or VYRA_TIMESTAMP_PRIVATE_KEY_PEM."
            )
        pem_bytes = Path(key_path_str).read_bytes()

    key = serialization.load_pem_private_key(pem_bytes, password=None)
    if not isinstance(key, ec.EllipticCurvePrivateKey):
        raise RuntimeError("Configured signing key must be an ECDSA P-256 private key.")
    return key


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


def create_app(
    private_key_override: ec.EllipticCurvePrivateKey | None = None,
    allowed_origins_override: list[str] | None = None,
) -> FastAPI:
    origins = (
        allowed_origins_override
        if allowed_origins_override is not None
        else _parse_allowed_origins()
    )
    if "*" in origins:
        raise ValueError("Wildcard CORS origin '*' is not permitted.")

    private_key = (
        private_key_override if private_key_override is not None else _load_private_key()
    )
    public_key = private_key.public_key()

    app = FastAPI(
        title="VYRA Timestamp Service",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_methods=["POST", "OPTIONS"],
        allow_headers=["Content-Type"],
        allow_credentials=False,
    )

    @app.post("/timestamp", response_model=TimestampResponse)
    def timestamp_hash(req: TimestampRequest) -> TimestampResponse:
        server_time = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        payload = f"{req.hash}|{server_time}".encode("utf-8")
        der_sig = private_key.sign(payload, ec.ECDSA(hashes.SHA256()))
        raw_sig = _der_to_p1363(der_sig)
        return TimestampResponse(
            hash=req.hash,
            serverTime=server_time,
            signature=base64.b64encode(raw_sig).decode("ascii"),
            algorithm=ALGORITHM_NAME,
        )

    @app.post("/verify", response_model=VerifyResponse)
    def verify_receipt(req: VerifyRequest) -> VerifyResponse:
        try:
            raw_sig = base64.b64decode(req.signature, validate=True)
            der_sig = _p1363_to_der(raw_sig)
        except Exception:
            return VerifyResponse(valid=False, reason="Malformed signature encoding.")

        payload = f"{req.hash}|{req.serverTime}".encode("utf-8")
        try:
            public_key.verify(der_sig, payload, ec.ECDSA(hashes.SHA256()))
            return VerifyResponse(valid=True, reason=None)
        except InvalidSignature:
            return VerifyResponse(
                valid=False,
                reason="Signature does not match this server's signing key.",
            )

    return app


def get_default_app() -> FastAPI:
    return create_app()
