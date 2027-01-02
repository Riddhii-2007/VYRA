import { useEffect, useState } from 'react';
import type { MediaItem } from '../types/domain';
import { formatBytes } from '../utils/format';
import { ImageIcon } from './Icons';

export interface LiveImagePreviewState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  dataUrl?: string;
  width?: number;
  height?: number;
  mimeType?: string;
  error?: string;
}

export interface LiveImageControls {
  availability: 'available' | 'oversized' | 'unsupported' | 'malformed';
  reason?: string | null;
  preview: LiveImagePreviewState;
  isImported: boolean;
  fingerprintOnly?: boolean;
  isImporting: boolean;
  importError?: string | null;
  onLoadPreview: () => void;
  onImportToCase: () => void;
}

interface AttachmentCardProps {
  item: MediaItem;
  resetEpoch?: number;
  liveImage?: LiveImageControls;
}

/**
 * Safe card for image, video, and audio attachments.
 * - Fictional simulated pictures keep the existing covered placeholder behaviour.
 * - Live Telegram images NEVER auto-download or auto-open, enforce magic-byte
 *   and size checks before previewing a re-encoded copy, keep provenance as
 *   IMPORTED_EXPORT, and never auto-import into a case.
 * - Video and audio render as static cards saying "VYRA can't check this file yet"
 *   with NO playback element and NO analysis.
 * - Never labels any image "safe" or "virus-free".
 */
export function AttachmentCard({
  item,
  resetEpoch = 0,
  liveImage,
}: AttachmentCardProps) {
  const [imageOpen, setImageOpen] = useState(false);

  useEffect(() => {
    setImageOpen(false);
  }, [resetEpoch]);

  if (liveImage) {
    const canDownload = liveImage.availability === 'available';
    const previewReady = liveImage.preview.status === 'ready' && liveImage.preview.dataUrl;
    const isShowingPreview = imageOpen && previewReady;
    const displayWidth = liveImage.preview.width || item.width;
    const displayHeight = liveImage.preview.height || item.height;

    return (
      <div
        className="media-placeholder"
        role="region"
        aria-label={`Live image attachment ${item.fileName}`}
      >
        <div className="media-placeholder-title">
          <ImageIcon size={16} />
          <span>{item.placeholderLabel} · Live (test bot)</span>
        </div>
        <p className="media-placeholder-meta">
          {item.fileName}
          {displayWidth > 0 && displayHeight > 0
            ? ` · ${displayWidth} × ${displayHeight}`
            : ''}{' '}
          · {item.sizeBytes > 0 ? formatBytes(item.sizeBytes) : 'Unknown size'} ·{' '}
          {liveImage.preview.mimeType ?? item.mimeType} · Provenance: Imported from
          relay or export
        </p>

        {!canDownload ? (
          <p className="media-placeholder-meta mt-2" role="alert">
            {liveImage.reason ??
              (liveImage.availability === 'oversized'
                ? 'This image exceeds the 5 MiB size limit and was not downloaded.'
                : liveImage.availability === 'unsupported'
                  ? 'Only JPEG, PNG, and WebP images are supported.'
                  : 'This attachment metadata is malformed and cannot be loaded.')}
          </p>
        ) : !isShowingPreview ? (
          <div className="mt-2">
            <p className="media-placeholder-meta mb-2">
              Image is covered by default and is not downloaded automatically. Tap
              to fetch from the local relay and view a re-encoded preview.
            </p>
            {liveImage.preview.status === 'error' && liveImage.preview.error && (
              <p
                className="media-placeholder-meta mb-2"
                role="alert"
                style={{ color: 'var(--color-danger)' }}
              >
                {liveImage.preview.error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                disabled={liveImage.preview.status === 'loading'}
                onClick={() => {
                  setImageOpen(true);
                  if (liveImage.preview.status !== 'ready') {
                    liveImage.onLoadPreview();
                  }
                }}
              >
                {liveImage.preview.status === 'loading'
                  ? 'Loading preview...'
                  : liveImage.preview.status === 'error'
                    ? 'Retry preview'
                    : 'Load & open preview'}
              </button>
              <button
                type="button"
                className={
                  liveImage.isImported
                    ? 'btn btn-quiet btn-sm'
                    : 'btn btn-primary btn-sm'
                }
                disabled={liveImage.isImported || liveImage.isImporting}
                onClick={liveImage.onImportToCase}
              >
                {liveImage.isImported
                  ? 'Image encrypted and saved'
                  : liveImage.isImporting
                    ? 'Encrypting & saving...'
                    : liveImage.fingerprintOnly
                      ? 'Save encrypted copy'
                      : 'Import image to active case'}
              </button>
            </div>
            {liveImage.isImported ? (
              <p className="media-placeholder-meta mt-2" role="status">
                Image encrypted and saved to active case.
              </p>
            ) : liveImage.fingerprintOnly ? (
              <p className="media-placeholder-meta mt-2" role="status">
                Fingerprint saved — no encrypted copy yet
              </p>
            ) : null}
            {liveImage.importError && (
              <p
                className="media-placeholder-meta mt-2"
                role="alert"
                style={{ color: 'var(--color-danger)' }}
              >
                {liveImage.importError}
              </p>
            )}
          </div>
        ) : (
          <div className="mt-2">
            <img
              src={liveImage.preview.dataUrl}
              alt={`Re-encoded preview of ${item.fileName}`}
              style={{
                maxWidth: '100%',
                maxHeight: '320px',
                borderRadius: '8px',
                border: '1px solid var(--line)',
                display: 'block',
                background: 'var(--surface)',
              }}
            />
            <p className="media-placeholder-meta mt-2">
              Re-encoded preview checked by file signature (JPEG, PNG, or WebP).
              Not automatically added to any case, and not sent to the
              timestamping service.
            </p>
            <div className="flex flex-wrap gap-2 mt-2">
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => setImageOpen(false)}
              >
                Cover picture
              </button>
              <button
                type="button"
                className={
                  liveImage.isImported
                    ? 'btn btn-quiet btn-sm'
                    : 'btn btn-primary btn-sm'
                }
                disabled={liveImage.isImported || liveImage.isImporting}
                onClick={liveImage.onImportToCase}
              >
                {liveImage.isImported
                  ? 'Image encrypted and saved'
                  : liveImage.isImporting
                    ? 'Encrypting & saving...'
                    : liveImage.fingerprintOnly
                      ? 'Save encrypted copy'
                      : 'Import image to active case'}
              </button>
            </div>
            {liveImage.isImported ? (
              <p className="media-placeholder-meta mt-2" role="status">
                Image encrypted and saved to active case.
              </p>
            ) : liveImage.fingerprintOnly ? (
              <p className="media-placeholder-meta mt-2" role="status">
                Fingerprint saved — no encrypted copy yet
              </p>
            ) : null}
            {liveImage.importError && (
              <p
                className="media-placeholder-meta mt-2"
                role="alert"
                style={{ color: 'var(--color-danger)' }}
              >
                {liveImage.importError}
              </p>
            )}
          </div>
        )}
      </div>
    );
  }

  const isVideo = item.mimeType.startsWith('video/');
  const isAudio = item.mimeType.startsWith('audio/');

  if (isVideo || isAudio) {
    const kindLabel = isVideo ? 'Video' : 'Audio';
    return (
      <div
        className="media-placeholder"
        role="note"
        aria-label={`${kindLabel} attachment ${item.fileName}`}
      >
        <div className="media-placeholder-title">
          <span>
            {kindLabel} file · {item.fileName}
            {item.isSimulated ? ' (Simulated)' : ''}
          </span>
        </div>
        <p className="media-placeholder-meta">
          {formatBytes(item.sizeBytes)} · {item.mimeType}
        </p>
        <p className="media-placeholder-meta">
          VYRA can't check this file yet. No playback or analysis is performed.
        </p>
      </div>
    );
  }

  return (
    <div
      className="media-placeholder"
      role="region"
      aria-label={`Picture attachment ${item.fileName}`}
    >
      <div className="media-placeholder-title">
        <ImageIcon size={16} />
        <span>
          {item.placeholderLabel}
          {item.isSimulated ? ' (Simulated)' : ''}
        </span>
      </div>
      <p className="media-placeholder-meta">
        {item.fileName} · {item.width} × {item.height} ·{' '}
        {formatBytes(item.sizeBytes)}
      </p>

      {!imageOpen ? (
        <div className="mt-2">
          <p className="media-placeholder-meta mb-2">
            Picture is covered by default. Tap only if you want to open this
            placeholder.
          </p>
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={() => setImageOpen(true)}
          >
            Open picture
          </button>
        </div>
      ) : (
        <div className="mt-2">
          <div
            style={{
              border: '1px dashed var(--line)',
              borderRadius: '8px',
              padding: '16px',
              background: 'var(--surface)',
              color: 'var(--muted)',
              fontSize: 'var(--text-sm)',
            }}
          >
            <strong>Simulated picture preview</strong> — {item.description} No
            real photograph, no analysis, and no file fingerprint yet.
          </div>
          <div className="mt-2">
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => setImageOpen(false)}
            >
              Cover picture
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
