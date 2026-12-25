import {
  base64ToBytes,
  bytesToBase64,
  canonicalJson,
  utf8ToBytes,
} from './canonical';
import { sha256Text } from './chain';

export interface DeviceSigningKeyPair {
  /** Stored non-extractable (extractable: false) inside IndexedDB. */
  privateKey: CryptoKey;
  publicKeyJwk: JsonWebKey;
  fingerprint: string;
}

export function buildSignedSummaryMessage(
  recordCount: number,
  latestHash: string | null
): string {
  return `vyra-chain-v1|${recordCount}|${latestHash ?? 'EMPTY'}`;
}

export function formatFingerprint(hex64: string): string {
  return hex64
    .toUpperCase()
    .slice(0, 32)
    .match(/.{1,4}/g)!
    .join('-');
}

export function normalizeFingerprint(input: string): string {
  return input.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
}

export async function computePublicKeyFingerprint(
  publicKeyJwk: JsonWebKey
): Promise<string> {
  const minimal = canonicalJson({
    crv: publicKeyJwk.crv,
    kty: publicKeyJwk.kty,
    x: publicKeyJwk.x,
    y: publicKeyJwk.y,
  });
  const hex = await sha256Text(minimal);
  return formatFingerprint(hex);
}

/**
 * Generates an ECDSA P-256 device signing key whose private key is
 * non-extractable (`extractable: false`).
 */
export async function generateDeviceSigningKeyPair(): Promise<DeviceSigningKeyPair> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify']
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const fingerprint = await computePublicKeyFingerprint(publicKeyJwk);
  return {
    privateKey: pair.privateKey,
    publicKeyJwk,
    fingerprint,
  };
}

export async function signChainSummary(
  privateKey: CryptoKey,
  recordCount: number,
  latestHash: string | null
): Promise<string> {
  const message = buildSignedSummaryMessage(recordCount, latestHash);
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    utf8ToBytes(message)
  );
  return bytesToBase64(new Uint8Array(sig));
}

export async function verifyChainSummarySignature(
  publicKeyJwk: JsonWebKey,
  recordCount: number,
  latestHash: string | null,
  signatureBase64: string
): Promise<boolean> {
  try {
    const publicKey = await crypto.subtle.importKey(
      'jwk',
      {
        kty: publicKeyJwk.kty,
        crv: publicKeyJwk.crv,
        x: publicKeyJwk.x,
        y: publicKeyJwk.y,
      },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const message = buildSignedSummaryMessage(recordCount, latestHash);
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      base64ToBytes(signatureBase64),
      utf8ToBytes(message)
    );
  } catch {
    return false;
  }
}

export function fingerprintsMatchExactly(
  actualFingerprint: string,
  expectedFingerprint: string
): boolean {
  const expected = normalizeFingerprint(expectedFingerprint);
  const actual = normalizeFingerprint(actualFingerprint);
  if (!expected || expected.length < 32) {
    return false;
  }
  return actual === expected;
}
