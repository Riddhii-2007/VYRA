import { useState } from 'react';
import {
  E5_MODEL_CONFIG,
  type AiRuntimeKind,
  type OnDeviceAiStatus,
} from '../detection/aiSignal';

export interface OnDeviceAiControlProps {
  status: OnDeviceAiStatus;
  runtime: AiRuntimeKind;
  progress: number;
  error: string | null;
  lastLoadMs: number | null;
  onEnable: () => void;
  onCancel: () => void;
  onDisable: () => void;
}

/**
 * Compact, opt-in disclosure allowing the user to download and enable the
 * local `Xenova/multilingual-e5-small` (INT8 ONNX, ~135.14 MB) semantic
 * similarity worker. Never downloads automatically and never overrides rules.
 */
export function OnDeviceAiControl({
  status,
  runtime,
  progress,
  error,
  lastLoadMs,
  onEnable,
  onCancel,
  onDisable,
}: OnDeviceAiControlProps) {
  const [open, setOpen] = useState(false);

  const statusLabel =
    status === 'ready'
      ? `Ready (${runtime.toUpperCase()})`
      : status === 'loading'
        ? `Loading (${Math.round(progress)}%)`
        : status === 'error'
          ? 'Unavailable (error)'
          : status === 'unavailable'
            ? 'Unavailable'
            : 'Not downloaded';

  return (
    <div
      style={{
        margin: '0 0 12px',
        border: '1px solid var(--line)',
        borderRadius: '8px',
        background: 'var(--surface)',
      }}
    >
      <button
        type="button"
        className="btn btn-quiet btn-sm"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        style={{
          width: '100%',
          justifyContent: 'space-between',
          display: 'flex',
        }}
      >
        <span>Optional on-device AI signal (E5-small)</span>
        <span style={{ color: 'var(--muted)', fontWeight: 400 }}>
          {statusLabel}
        </span>
      </button>

      {open && (
        <div
          style={{
            padding: '10px 14px 12px',
            borderTop: '1px solid var(--line)',
            fontSize: '13px',
            color: 'var(--muted)',
            lineHeight: 1.5,
          }}
        >
          <p style={{ margin: '0 0 8px' }}>
            Downloads <strong>{E5_MODEL_CONFIG.modelId}</strong> (INT8 ONNX,
            about {E5_MODEL_CONFIG.approxDownloadMb} MB, {E5_MODEL_CONFIG.license}
            ) once and runs locally inside a Web Worker. Your messages are never
            sent to external AI services.
          </p>
          <p style={{ margin: '0 0 10px' }}>
            This is a multilingual semantic-similarity model, not a calibrated
            harassment classifier. Its signals are review leads only and never
            replace or lower rule-based warnings or holds. Rule-based checks
            work fully offline without downloading it.
          </p>

          {status === 'ready' && lastLoadMs !== null && (
            <p style={{ margin: '0 0 8px' }}>
              Loaded locally in {Math.round(lastLoadMs)} ms ({runtime.toUpperCase()}).
            </p>
          )}

          {error && (
            <p role="alert" style={{ margin: '0 0 8px', color: 'var(--text)' }}>
              {error}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {(status === 'not_downloaded' ||
              status === 'disabled' ||
              status === 'error') && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onEnable}
              >
                Download &amp; enable ({Math.round(E5_MODEL_CONFIG.approxDownloadMb)} MB)
              </button>
            )}
            {status === 'loading' && (
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={onCancel}
              >
                Cancel download
              </button>
            )}
            {status === 'ready' && (
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={onDisable}
              >
                Disable on-device AI
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
