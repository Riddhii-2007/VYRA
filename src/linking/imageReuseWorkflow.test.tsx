import 'fake-indexeddb/auto';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import {
  loadEncryptedCaseState,
  resetLocalVault,
  unlockVault,
} from '../storage/evidenceDb';
import * as imageSafety from '../utils/imageSafety';
import type {
  ImageSafetyWorkerRequest,
  ImageSafetyWorkerResponse,
} from '../utils/imageSafety';

const VAULT_PASS = 'image-reuse-workflow-pass-2027';

/** Minimal valid 16x16 PNG header with a deterministic marker byte at offset 33. */
function makeTaggedPngFile(
  fileName: string,
  tagByte: number,
  extraByte = 0
): File {
  const bytes = new Uint8Array(new ArrayBuffer(35));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 16, false);
  view.setUint32(20, 16, false);
  bytes[24] = 8;
  bytes[25] = 2;
  bytes[33] = tagByte;
  bytes[34] = extraByte;
  return new File([bytes], fileName, { type: 'image/png' });
}

function spyImageSafetyWorker(
  resolver: (tagByte: number) =>
    | { ok: true; dHash: string }
    | { ok: false; code: 'decode_failed'; error: string }
) {
  return vi.spyOn(imageSafety, 'createImageSafetyWorker').mockImplementation(() => {
    const fake = {
      onmessage: null as
        | ((event: MessageEvent<ImageSafetyWorkerResponse>) => void)
        | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      onmessageerror: null as ((event: MessageEvent) => void) | null,
      postMessage(request: ImageSafetyWorkerRequest) {
        const view = new Uint8Array(request.bytes);
        const tagByte = view[33] ?? 0;
        const outcome = resolver(tagByte);
        queueMicrotask(() => {
          if (outcome.ok) {
            fake.onmessage?.({
              data: {
                requestId: request.requestId,
                kind: 'dhash',
                ok: true,
                dHash: outcome.dHash,
                width: 16,
                height: 16,
                mimeType: request.mimeType,
              },
            } as MessageEvent<ImageSafetyWorkerResponse>);
          } else {
            fake.onmessage?.({
              data: {
                requestId: request.requestId,
                kind: 'dhash',
                ok: false,
                code: outcome.code,
                error: outcome.error,
              },
            } as MessageEvent<ImageSafetyWorkerResponse>);
          }
        });
      },
      terminate() {},
    };
    return fake as unknown as Worker;
  });
}

describe('End-to-end image reuse workflow (EvidenceScreen + encrypted vault)', () => {
  beforeEach(async () => {
    window.location.hash = '';
    localStorage.clear();
    sessionStorage.clear();
    await resetLocalVault();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('persists perceptual fingerprints encrypted, detects reuse after reload, and keeps SHA-256 chain working on invalid image / worker failure', async () => {
    spyImageSafetyWorker((tagByte) => {
      if (tagByte === 1 || tagByte === 2) {
        // Visually identical (distance 0) with different file bytes.
        return { ok: true, dHash: '0123456789abcdef' };
      }
      if (tagByte === 3) {
        return {
          ok: false,
          code: 'decode_failed',
          error: 'Synthetic worker failure',
        };
      }
      return { ok: true, dHash: 'fedcba9876543210' };
    });

    const user = userEvent.setup();
    const { unmount } = render(<App />);

    // Enter app, open Evidence tab, and set up the vault.
    await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
    const passInput = await screen.findByLabelText(
      /Vault passphrase/i,
      {},
      { timeout: 5000 }
    );
    await user.type(passInput, VAULT_PASS);
    await user.click(screen.getByRole('button', { name: 'Set passphrase' }));
    await screen.findByText(/Attach media file/i, {}, { timeout: 5000 });

    const getFileInput = () =>
      screen
        .getByText(/Attach media file/i)
        .closest('label')!
        .querySelector('input[type="file"]') as HTMLInputElement;

    // 1. First image creates a perceptual fingerprint.
    await user.upload(getFileInput(), makeTaggedPngFile('first.png', 1, 0));
    await waitFor(() => {
      expect(screen.getAllByText('first.png').length).toBeGreaterThan(0);
      expect(getFileInput()).toBeEnabled();
    });

    // 2. Visually identical copy with different bytes (recompressed/resized).
    await user.upload(
      getFileInput(),
      makeTaggedPngFile('recompressed.png', 2, 9)
    );
    await waitFor(() => {
      expect(screen.getAllByText('recompressed.png').length).toBeGreaterThan(0);
      expect(getFileInput()).toBeEnabled();
    });

    // 3. Invalid non-image file: SHA-256 chain append still succeeds without crashing.
    await user.upload(
      getFileInput(),
      new File([new TextEncoder().encode('plain-text-not-image')], 'notes.png', {
        type: 'image/png',
      })
    );
    await waitFor(() => {
      expect(screen.getAllByText('notes.png').length).toBeGreaterThan(0);
      expect(getFileInput()).toBeEnabled();
    });

    // 4. Worker decode failure on a valid PNG header: SHA-256 chain append still succeeds.
    await user.upload(
      getFileInput(),
      makeTaggedPngFile('worker-fail.png', 3, 0)
    );
    await waitFor(() => {
      expect(screen.getAllByText('worker-fail.png').length).toBeGreaterThan(0);
      expect(getFileInput()).toBeEnabled();
    });

    // Verify encrypted IndexedDB state persists perceptual hashes and safe error messages.
    const unlocked = await unlockVault(VAULT_PASS);
    const persisted = await loadEncryptedCaseState(unlocked.key);
    expect(persisted?.attachedMediaHashes['real-media-1']).toMatchObject({
      fileName: 'first.png',
      provenanceLevel: 'USER_SUBMITTED',
      perceptualHash: '0123456789abcdef',
      perceptualHashError: null,
    });
    expect(persisted?.attachedMediaHashes['real-media-2']).toMatchObject({
      fileName: 'recompressed.png',
      provenanceLevel: 'USER_SUBMITTED',
      perceptualHash: '0123456789abcdef',
      perceptualHashError: null,
    });
    expect(persisted?.attachedMediaHashes['real-media-3']).toMatchObject({
      fileName: 'notes.png',
      perceptualHash: null,
    });
    expect(
      persisted?.attachedMediaHashes['real-media-3']?.perceptualHashError
    ).toContain('Unsupported format');
    expect(persisted?.attachedMediaHashes['real-media-4']).toMatchObject({
      fileName: 'worker-fail.png',
      perceptualHash: null,
    });
    expect(
      persisted?.attachedMediaHashes['real-media-4']?.perceptualHashError
    ).toContain('SHA-256');

    // Simulate reload: unmount, remount App, unlock vault, inspect real-media-1 drawer.
    unmount();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));
    const nav2 = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(nav2).getByRole('button', { name: /Evidence/i }));
    const unlockInput = await screen.findByLabelText(
      /Vault passphrase/i,
      {},
      { timeout: 5000 }
    );
    await user.type(unlockInput, VAULT_PASS);
    await user.click(screen.getByRole('button', { name: 'Unlock vault' }));

    const cells = await screen.findAllByText(
      'first.png',
      {},
      { timeout: 5000 }
    );
    const desktopRow = cells[0]!.closest('tr')!;
    await user.click(within(desktopRow).getByRole('button'));

    const drawer = await screen.findByRole('region', {
      name: /Possible image reuse matches/i,
    });
    expect(
      within(drawer).getByText(/Visually identical image fingerprint/i)
    ).toBeInTheDocument();
    expect(within(drawer).getByText(/recompressed\.png/i)).toBeInTheDocument();
    expect(
      within(drawer).getByText(/do not prove shared identity/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/dHash: 0123456789abcdef/i)).toBeInTheDocument();
  });
});
