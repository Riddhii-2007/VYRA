"""Generate a local ECDSA P-256 key pair inside gitignored backend/keys/."""

from pathlib import Path
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec


def main() -> None:
    keys_dir = Path(__file__).parent / "keys"
    keys_dir.mkdir(parents=True, exist_ok=True)

    private_key = ec.generate_private_key(ec.SECP256R1())
    private_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    public_pem = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )

    priv_path = keys_dir / "private_key.pem"
    pub_path = keys_dir / "public_key.pem"
    priv_path.write_bytes(private_pem)
    pub_path.write_bytes(public_pem)

    print(f"Wrote private key (DO NOT COMMIT): {priv_path}")
    print(f"Wrote public key: {pub_path}")
    print("\nConfigure this public key as VITE_TIMESTAMP_PUBLIC_KEY in your app .env:")
    print(public_pem.decode("utf-8"))


if __name__ == "__main__":
    main()
