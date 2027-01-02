import 'fake-indexeddb/auto';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { verifyCasePackJson } from '../crypto/package';
import { resetLocalVault } from '../storage/evidenceDb';

function makeMinimalPng(tagByte: number): File {
  // Valid PNG signature + IHDR + tiny payload bytes so detectImageMimeFromBytes sees image/png
  const bytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02,
    0x08, 0x02, 0x00, 0x00, 0x00, tagByte, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
    0xae, 0x42, 0x60, 0x82,
  ]);
  return new File([bytes], `evidence-upload-${tagByte}.png`, {
    type: 'image/png',
  });
}

describe('P-E complete evidence-to-case workflow', () => {
  beforeEach(async () => {
    window.location.hash = '';
    await resetLocalVault();
  });

  it('imports WhatsApp chat, saves to case, persists across lock/unlock, prevents duplicate real media, reaches Graph & Complaint, and verifies encrypted export', async () => {
    const user = userEvent.setup();
    render(<App />);

    // Enter Inbox
    await user.click(screen.getByRole('button', { name: /Enter VYRA/i }));
    expect(await screen.findByRole('heading', { name: 'Inbox' })).toBeInTheDocument();

    const nav = screen.getByRole('navigation');
    // Setup local encrypted vault in Evidence first so every change is encrypted & chained
    await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
    await screen.findByRole('heading', { name: 'Evidence log' });
    expect(screen.getByText(/not proof of authenticity/i)).toBeInTheDocument();

    const passphraseInput = screen.getByLabelText('Vault passphrase');
    await user.type(passphraseInput, 'vyra-pe-vault-passphrase-123');
    await user.click(screen.getByRole('button', { name: 'Set passphrase' }));
    expect(
      await screen.findByText(/Encrypted evidence vault unlocked/i)
    ).toBeInTheDocument();

    // Attach a real image twice: second identical file must NOT create a duplicate real-media record
    const pngFile = makeMinimalPng(42);
    const fileInput = screen.getByLabelText('Attach media file');
    await user.upload(fileInput, pngFile);
    expect(
      (await screen.findAllByText(/Hashed real file bytes/i)).length
    ).toBeGreaterThanOrEqual(1);
    await user.upload(fileInput, makeMinimalPng(42));
    expect(
      (await screen.findAllByText(/already attached to the active case/i)).length
    ).toBeGreaterThanOrEqual(1);

    // Switch back to Inbox and import a WhatsApp .txt export containing a threat & harmless message
    await user.click(within(nav).getByRole('button', { name: /Inbox/i }));
    await user.click(
      screen.getByRole('button', { name: /Import chat \(\.txt\/\.zip\)/i })
    );
    const chatTranscript = [
      '24/12/2026, 20:00 - OutsideA: I will leak your private photo tonight.',
      '24/12/2026, 20:05 - OutsideA: Are you alone tonight? Come to my room.',
      '24/12/2026, 20:06 - Meera: Please stop messaging me.',
    ].join('\n');
    const chatFile = new File([chatTranscript], 'wa_threat_export.txt', {
      type: 'text/plain',
    });
    const chatInput = screen.getByLabelText(/Chat export file/i);
    await user.upload(chatInput, chatFile);
    expect(
      (await screen.findAllByText(/Imported 3 messages from wa_threat_export\.txt/i)).length
    ).toBeGreaterThanOrEqual(1);

    // Re-uploading exact same file skips duplicates
    await user.upload(chatInput, chatFile);
    expect(
      (await screen.findAllByText(/already loaded \(zero duplicates added\)/i)).length
    ).toBeGreaterThanOrEqual(1);

    // Save imported messages into the active case
    await user.click(
      screen.getByRole('button', { name: /Save imported messages to case/i })
    );
    expect(
      (await screen.findAllByText(/Saved 3 imported messages to the active case/i)).length
    ).toBeGreaterThanOrEqual(1);

    // Open Case screen and verify mixed provenance badge, real media SHA-256, and Evidence shortcut
    await user.click(within(nav).getByRole('button', { name: /Case/i }));
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByText(/Mixed \(Simulated \+ real\)/i)).toBeInTheDocument();
    expect(screen.getByText(/evidence-upload-42\.png/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Open evidence & 3D chain/i })
    ).toBeInTheDocument();

    // Verify Complaint helper includes saved imported message (previously vanished because of inboxMessages!)
    await user.click(
      screen.getByRole('button', { name: /Open complaint helper/i })
    );
    expect(
      await screen.findByRole('heading', { name: /Complaint helper/i })
    ).toBeInTheDocument();
    // Account OutsideA must appear in the complaint summary (not dropped!)
    expect(document.body.textContent).toContain('OutsideA');

    // Return to Case -> Attack Graph and verify real non-demo case data appears
    await user.click(screen.getByRole('button', { name: /Back to case/i }));
    await user.click(
      await screen.findByRole('button', { name: /Open attack graph/i })
    );
    expect(
      await screen.findByRole('heading', { name: /Attack graph/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/Mixed \(Simulated \+ real\)/i)).toBeInTheDocument();

    // Lock and unlock Evidence vault to confirm encrypted persistence survives reload cycle
    await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
    await user.click(screen.getByRole('button', { name: /Lock vault/i }));
    const unlockInput = await screen.findByLabelText(/Vault passphrase/i);
    await user.type(unlockInput, 'vyra-pe-vault-passphrase-123');
    await user.click(screen.getByRole('button', { name: /Unlock vault/i }));
    expect(
      await screen.findByText(/Encrypted evidence vault unlocked/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Append-only chain valid/i)).toBeInTheDocument();

    // Verify real-media-1 and EvidenceChainView survived lock/unlock
    const chainSection = screen.getByRole('region', {
      name: 'Evidence chain view',
    });
    expect(within(chainSection).getByText(/All links verified/i)).toBeInTheDocument();
    expect(document.body.textContent).toContain('evidence-upload-42.png');

    // Capture encrypted export JSON via Blob download intercept and verify independently
    const capturedBlobs: Blob[] = [];
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      if (obj instanceof Blob) capturedBlobs.push(obj);
      return 'blob:mock-export';
    };
    URL.revokeObjectURL = () => {};

    try {
      await user.click(
        screen.getByRole('button', { name: /Export encrypted pack/i })
      );
      const exportPassInput = await screen.findByLabelText(
        'Separate export passphrase'
      );
      await user.type(exportPassInput, 'separate-export-passphrase-999');
      await user.click(
        screen.getByRole('button', { name: /Download encrypted pack/i })
      );

      await waitFor(() => {
        expect(capturedBlobs.length).toBeGreaterThan(0);
      });
      const exportedJson = await capturedBlobs[0]!.text();
      const report = await verifyCasePackJson(exportedJson, {
        exportPassphrase: 'separate-export-passphrase-999',
      });
      expect(report.decrypted).toBe(true);
      expect(report.chain.valid).toBe(true);
      expect(report.signatureValid).toBe(true);
      expect(report.chain.recordCount).toBeGreaterThanOrEqual(4); // 1 real-media + 3 imported msgs
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
    }
  });
});
