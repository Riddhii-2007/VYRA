import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type ReactNode,
} from 'react';
import {
  findPrivateDetails,
  maskPrivateDetails,
} from '../detection/privateDetails';

interface MaskedMessageTextProps {
  text: string;
  className?: string;
  lang?: string;
  remaskDelayMs?: number;
  /** Incrementing this forces immediate re-masking (e.g. on auto-lock or Quick hide). */
  resetEpoch?: number;
  onRevealChange?: (hasRevealed: boolean) => void;
}

/**
 * Masks detected private details as blurred dummy chips with a short type label
 * (e.g. Aadhaar, PAN, Bank, IFSC). The real value is NEVER present in the DOM,
 * HTML attributes, or screen-reader text until the user taps to reveal it.
 * Revealed values re-mask automatically after 10 seconds or on resetEpoch.
 * Copying always places the text mask ([... hidden]) on the clipboard.
 */
export function MaskedMessageText({
  text,
  className,
  lang,
  remaskDelayMs = 10_000,
  resetEpoch = 0,
  onRevealChange,
}: MaskedMessageTextProps) {
  const spans = useMemo(() => findPrivateDetails(text), [text]);
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(() => new Set());
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    for (const timer of timersRef.current.values()) {
      clearTimeout(timer);
    }
    timersRef.current.clear();
    setRevealedKeys(new Set());
  }, [text, resetEpoch]);

  useEffect(() => {
    onRevealChange?.(revealedKeys.size > 0);
  }, [revealedKeys, onRevealChange]);

  function handleToggleReveal(key: string) {
    const existingTimer = timersRef.current.get(key);
    if (existingTimer) {
      clearTimeout(existingTimer);
      timersRef.current.delete(key);
    }

    setRevealedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
        const timer = setTimeout(() => {
          setRevealedKeys((curr) => {
            const updated = new Set(curr);
            updated.delete(key);
            return updated;
          });
          timersRef.current.delete(key);
        }, remaskDelayMs);
        timersRef.current.set(key, timer);
      }
      return next;
    });
  }

  function handleCopy(event: ClipboardEvent<HTMLParagraphElement>) {
    if (spans.length === 0) {
      return;
    }
    const selection = window.getSelection()?.toString() ?? '';
    const source = selection.length > 0 ? selection : text;
    event.clipboardData.setData('text/plain', maskPrivateDetails(source));
    event.preventDefault();
  }

  if (spans.length === 0) {
    return (
      <p className={className} lang={lang}>
        {text}
      </p>
    );
  }

  const nodes: ReactNode[] = [];
  let cursor = 0;

  for (const span of spans) {
    if (span.start > cursor) {
      nodes.push(text.slice(cursor, span.start));
    }
    const key = `${span.kind}-${span.start}-${span.end}`;
    const isRevealed = revealedKeys.has(key);

    nodes.push(
      <button
        key={key}
        type="button"
        className="btn btn-quiet btn-sm"
        data-private-chip={span.shortLabel}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          padding: '1px 7px',
          margin: '0 2px',
          verticalAlign: 'baseline',
        }}
        aria-label={
          isRevealed
            ? `Hide ${span.label}`
            : `Reveal ${span.label} for 10 seconds`
        }
        onClick={() => handleToggleReveal(key)}
      >
        <span style={{ fontSize: '12px', opacity: 0.9 }}>
          {span.shortLabel}
        </span>
        {isRevealed ? (
          <span>{text.slice(span.start, span.end)}</span>
        ) : (
          <span
            aria-hidden="true"
            style={{
              filter: 'blur(4px)',
              userSelect: 'none',
              letterSpacing: '0.04em',
            }}
          >
            {span.dummyText}
          </span>
        )}
      </button>
    );
    cursor = span.end;
  }

  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }

  return (
    <p className={className} lang={lang} onCopy={handleCopy}>
      {nodes}
    </p>
  );
}
