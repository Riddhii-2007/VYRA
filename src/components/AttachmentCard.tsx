import { useEffect, useState } from 'react';
import type { MediaItem } from '../types/domain';
import { formatBytes } from '../utils/format';
import { ImageIcon } from './Icons';

interface AttachmentCardProps {
  item: MediaItem;
  resetEpoch?: number;
}

/**
 * Safe placeholder card for fictional attachments.
 * - Pictures start covered and open a simulated preview only on tap.
 * - Video and audio render as static cards saying "VYRA can't check this file yet"
 *   with NO playback element and NO analysis.
 */
export function AttachmentCard({ item, resetEpoch = 0 }: AttachmentCardProps) {
  const [imageOpen, setImageOpen] = useState(false);

  useEffect(() => {
    setImageOpen(false);
  }, [resetEpoch]);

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
