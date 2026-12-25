import { useEffect, useRef, useState } from 'react';
import {
  CATEGORY_LABELS,
  formatInferenceMs,
  type MessageDetectionResult,
} from '../detection/types';

interface ProtectedMessageGateProps {
  detection: MessageDetectionResult;
  onConfirmRelease: () => void;
}

/**
 * Shared Protected View with a single confirmation step before showing a held
 * message ("Keep hidden" is focused by default).
 */
export function ProtectedMessageGate({
  detection,
  onConfirmRelease,
}: ProtectedMessageGateProps) {
  const [confirming, setConfirming] = useState(false);
  const keepHiddenRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (confirming) {
      keepHiddenRef.current?.focus();
    }
  }, [confirming]);

  return (
    <div
      className="media-placeholder"
      role="region"
      aria-label="Protected View"
      style={{ borderLeft: '3px solid var(--color-danger)' }}
    >
      <div className="media-placeholder-title">
        <span>
          Protected View · Held ({CATEGORY_LABELS[detection.category]})
        </span>
      </div>
      <p className="media-placeholder-meta">
        Rule-based · {formatInferenceMs(detection.inferenceMs)} ·{' '}
        {detection.reason}
      </p>
      <p className="media-placeholder-meta">
        Hiding applies inside VYRA only. You can release and read this message
        anytime.
      </p>

      {!confirming ? (
        <div className="mt-2">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setConfirming(true)}
          >
            Release message
          </button>
        </div>
      ) : (
        <div className="mt-3" role="group" aria-label="Confirm showing held message">
          <p className="media-placeholder-meta mb-2">
            Show this held message now? It may contain threatening or
            distressing wording.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              ref={keepHiddenRef}
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setConfirming(false)}
            >
              Keep hidden
            </button>
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => {
                setConfirming(false);
                onConfirmRelease();
              }}
            >
              Show message
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
