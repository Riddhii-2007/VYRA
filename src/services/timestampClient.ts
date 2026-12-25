import { base64ToBytes, utf8ToBytes } from '../crypto/canonical';

export interface TimestampReceipt {
  hash: string;
  serverTime: string;
  signature: string;
  algorithm: 'ECDSA-P256-SHA256-P1363';
}

export interface TimestampAttemptResult {
  status: 'timestamped' | 'not_timestamped';
  receipt: TimestampReceipt | null;
  error: string | null;
}

export interface ConfiguredTimestampConfig {
  serverUrl: string;
  serverPublicKeyRaw: string;
}

export function getConfiguredTimestampConfig(): ConfiguredTimestampConfig {
  const serverUrl = (
    import.meta.env.VITE_TIMESTAMP_URL as string | undefined
  )?.trim();
  const serverPublicKeyRaw = (
    import.meta.env.VITE_TIMESTAMP_PUBLIC_KEY as string | undefined
  )?.trim();

  return {
    serverUrl: serverUrl || 'http://127.0.0.1:8000',
    serverPublicKeyRaw: serverPublicKeyRaw || '',
  };
}

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

/**
 * Sends ONLY the latest evidence-chain SHA-256 hash to POST /timestamp.
 * Never sends messages, media, names, handles, or extra fields.
 */
export async function requestChainTimestamp(
  chainHash: string,
  serverUrl: string = getConfiguredTimestampConfig().serverUrl,
  fetchImpl: typeof fetch = fetch
): Promise<TimestampAttemptResult> {
  const cleanHash = chainHash.trim().toLowerCase();
  if (!SHA256_HEX_REGEX.test(cleanHash)) {
    return {
      status: 'not_timestamped',
      receipt: null,
      error: 'Chain hash must be a 64-character lowercase SHA-256 hex value.',
    };
  }

  try {
    const response = await fetchImpl(`${serverUrl.replace(/\/$/, '')}/timestamp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hash: cleanHash }),
    });

    if (!response.ok) {
      return {
        status: 'not_timestamped',
        receipt: null,
        error: `Timestamp server returned HTTP ${response.status}.`,
      };
    }

    const data = (await response.json()) as Partial<TimestampReceipt>;
    if (
      typeof data.hash !== 'string' ||
      typeof data.serverTime !== 'string' ||
      typeof data.signature !== 'string' ||
      data.hash.toLowerCase() !== cleanHash
    ) {
      return {
        status: 'not_timestamped',
        receipt: null,
        error: 'Timestamp server returned an incomplete or mismatched receipt.',
      };
    }

    return {
      status: 'timestamped',
      receipt: {
        hash: data.hash.toLowerCase(),
        serverTime: data.serverTime,
        signature: data.signature,
        algorithm: 'ECDSA-P256-SHA256-P1363',
      },
      error: null,
    };
  } catch {
    return {
      status: 'not_timestamped',
      receipt: null,
      error: 'Not yet timestamped (server unreachable or offline).',
    };
  }
}

async function importConfiguredServerPublicKey(
  rawKey: string
): Promise<CryptoKey | null> {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    return null;
  }

  // Supports either JWK JSON string or SPKI PEM public key
  if (trimmed.startsWith('{')) {
    const jwk = JSON.parse(trimmed) as JsonWebKey;
    return crypto.subtle.importKey(
      'jwk',
      { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
  }

  const base64Body = trimmed
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');

  return crypto.subtle.importKey(
    'spki',
    base64ToBytes(base64Body),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify']
  );
}

export async function verifyTimestampReceiptLocally(
  receipt: TimestampReceipt,
  expectedHash: string,
  configuredServerPublicKeyRaw: string = getConfiguredTimestampConfig()
    .serverPublicKeyRaw
): Promise<{ valid: boolean; configured: boolean; reason: string }> {
  if (!configuredServerPublicKeyRaw.trim()) {
    return {
      valid: false,
      configured: false,
      reason:
        'No server public key is configured in this app, so the timestamp receipt could not be verified.',
    };
  }

  if (receipt.hash.toLowerCase() !== expectedHash.trim().toLowerCase()) {
    return {
      valid: false,
      configured: true,
      reason: 'Timestamp receipt hash does not match the latest chain hash.',
    };
  }

  try {
    const key = await importConfiguredServerPublicKey(
      configuredServerPublicKeyRaw
    );
    if (!key) {
      return {
        valid: false,
        configured: false,
        reason: 'Configured server public key is empty.',
      };
    }
    const payload = `${receipt.hash.toLowerCase()}|${receipt.serverTime}`;
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      base64ToBytes(receipt.signature),
      utf8ToBytes(payload)
    );
    return valid
      ? {
          valid: true,
          configured: true,
          reason: `Valid receipt signed by the configured server at ${receipt.serverTime}.`,
        }
      : {
          valid: false,
          configured: true,
          reason: 'Timestamp receipt signature failed verification.',
        };
  } catch {
    return {
      valid: false,
      configured: true,
      reason: 'Could not parse the configured server public key or receipt.',
    };
  }
}
