import {
  base64ToBytes,
  bytesToBase64,
  utf8ToBytes,
} from './canonical';

export const PBKDF2_ITERATIONS = 600_000;
export const MIN_NEW_PASSPHRASE_LENGTH = 12;
const SALT_BYTES = 16;
const IV_BYTES = 12;

export interface EncryptedBlob {
  iv: string;
  ciphertext: string;
}

export interface EncryptedBinaryBlob {
  iv: ArrayBuffer;
  ciphertext: ArrayBuffer;
}

export async function encryptBytes(
  key: CryptoKey,
  data: Uint8Array
): Promise<EncryptedBinaryBlob> {
  const ivBuffer = new ArrayBuffer(IV_BYTES);
  const iv = new Uint8Array(ivBuffer);
  crypto.getRandomValues(iv);
  const plaintext = new ArrayBuffer(data.byteLength);
  new Uint8Array(plaintext).set(data);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext
  );
  return { iv: ivBuffer, ciphertext };
}

export async function decryptBytes(
  key: CryptoKey,
  blob: EncryptedBinaryBlob
): Promise<Uint8Array> {
  try {
    const iv = new Uint8Array(blob.iv);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      blob.ciphertext
    );
    return new Uint8Array(decrypted);
  } catch {
    throw new Error('Incorrect passphrase or corrupted encrypted image data.');
  }
}

export interface EncryptedExportEnvelope {
  format: 'vyra-encrypted-case-pack-v1';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export function createSaltBase64(): string {
  const buffer = new ArrayBuffer(SALT_BYTES);
  const salt = new Uint8Array(buffer);
  crypto.getRandomValues(salt);
  return bytesToBase64(salt);
}

export async function deriveAesKey(
  passphrase: string,
  saltBase64: string,
  iterations: number = PBKDF2_ITERATIONS,
  minLength: number = 1
): Promise<CryptoKey> {
  if (!passphrase || passphrase.length < minLength) {
    throw new Error(`Passphrase must be at least ${minLength} characters.`);
  }
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    utf8ToBytes(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: base64ToBytes(saltBase64),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptJson(
  key: CryptoKey,
  data: unknown
): Promise<EncryptedBlob> {
  const ivBuffer = new ArrayBuffer(IV_BYTES);
  const iv = new Uint8Array(ivBuffer);
  crypto.getRandomValues(iv);
  const plaintext = utf8ToBytes(JSON.stringify(data));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext
  );
  return {
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptJson<T>(
  key: CryptoKey,
  blob: EncryptedBlob
): Promise<T> {
  try {
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(blob.iv) },
      key,
      base64ToBytes(blob.ciphertext)
    );
    const text = new TextDecoder().decode(decrypted);
    return JSON.parse(text) as T;
  } catch {
    throw new Error('Incorrect passphrase or corrupted encrypted data.');
  }
}

export async function encryptExportPackage(
  payload: unknown,
  exportPassphrase: string,
  iterations: number = PBKDF2_ITERATIONS
): Promise<EncryptedExportEnvelope> {
  if (!exportPassphrase || exportPassphrase.length < MIN_NEW_PASSPHRASE_LENGTH) {
    throw new Error(
      `Export passphrase must be at least ${MIN_NEW_PASSPHRASE_LENGTH} characters.`
    );
  }
  const salt = createSaltBase64();
  const key = await deriveAesKey(
    exportPassphrase,
    salt,
    iterations,
    MIN_NEW_PASSPHRASE_LENGTH
  );
  const blob = await encryptJson(key, payload);
  return {
    format: 'vyra-encrypted-case-pack-v1',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt,
    iv: blob.iv,
    ciphertext: blob.ciphertext,
  };
}

export async function decryptExportPackage<T>(
  envelope: EncryptedExportEnvelope,
  exportPassphrase: string
): Promise<T> {
  if (
    envelope.format !== 'vyra-encrypted-case-pack-v1' ||
    envelope.kdf !== 'PBKDF2-SHA256' ||
    typeof envelope.iterations !== 'number' ||
    envelope.iterations < 100_000
  ) {
    throw new Error('Unsupported or invalid encrypted package format.');
  }
  const key = await deriveAesKey(
    exportPassphrase,
    envelope.salt,
    envelope.iterations
  );
  return decryptJson<T>(key, {
    iv: envelope.iv,
    ciphertext: envelope.ciphertext,
  });
}

export function isEncryptedExportEnvelope(
  value: unknown
): value is EncryptedExportEnvelope {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return obj.format === 'vyra-encrypted-case-pack-v1';
}
