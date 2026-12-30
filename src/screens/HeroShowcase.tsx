import { useState } from 'react';
import { ButterflyMark } from '../components/ButterflyLogo';

type ShowcaseMode = 'timeline' | 'protection' | 'evidence';

const LINKED_ROWS = [
  {
    handle: 'Rohan V',
    label: 'Asks for personal details',
    color: '#FFC857',
    time: '19 Dec · 22:47',
    snippet: 'Just share the number here — why acting so busy?',
  },
  {
    handle: 'Night Owl',
    label: 'Threat or blackmail',
    color: '#FF8272',
    time: '20 Dec · 01:18',
    snippet: 'Same photo mere paas bhi hai. [address masked]',
  },
  {
    handle: 'Kiran 88',
    label: 'Threat or blackmail',
    color: '#FF8272',
    time: '20 Dec · 01:25',
    snippet: 'Why are you acting so busy now? [phone masked]',
  },
];

const CHAIN_BLOCKS = [
  {
    id: 'REC-001',
    claimed: '19 Dec · 18:05',
    imported: '20 Dec · 09:13',
    hash: 'prev: genesis → 8f4a…29c1',
    kind: 'Message saved',
  },
  {
    id: 'REC-002',
    claimed: '19 Dec · 22:47',
    imported: '20 Dec · 09:13',
    hash: 'prev: 8f4a… → 3c1e…b704',
    kind: 'Lead linked',
  },
  {
    id: 'REC-003',
    claimed: '20 Dec · 01:18',
    imported: '20 Dec · 09:13',
    hash: 'prev: 3c1e… → a92d…f5e8',
    kind: 'Media hash sealed',
  },
];

/**
 * Rich, interactive 16:9 UI showcase embedded below the hero headline,
 * pairing the VYRA mascot artwork with live simulated product views.
 */
export function HeroShowcase() {
  const [mode, setMode] = useState<ShowcaseMode>('timeline');
  const [peeked, setPeeked] = useState(false);

  return (
    <div className="hero-showcase" role="region" aria-label="Interactive VYRA workspace preview">
      <div className="hs-chrome">
        <div className="hs-chrome-left">
          <ButterflyMark width={24} height={19} mode="idle" />
          <span className="hs-chrome-title">VYRA workspace</span>
          <span className="hs-chrome-pill">Simulated preview</span>
        </div>

        <div className="hs-tabs" role="tablist" aria-label="Preview view">
          {(
            [
              { id: 'timeline', label: 'Linked case' },
              { id: 'protection', label: 'Protected View' },
              { id: 'evidence', label: 'Hash chain' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={mode === tab.id}
              className={`hs-tab${mode === tab.id ? ' is-active' : ''}`}
              onClick={() => {
                setMode(tab.id);
                setPeeked(false);
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="hs-grid">
        <div className="hs-visual-col">
          <img
            src="/assets/vyra-mascot.jpg"
            alt="Illustrated VYRA guardian portrait in deep teal wearing an engraved butterfly-wing shawl"
            className="hs-mascot-img"
          />
          <div className="hs-visual-overlay">
            <span className="hs-status-chip">
              <span className="hs-status-dot" aria-hidden="true" />
              On-device only · Offline ready
            </span>
            <p className="hs-visual-caption">
              Your messages, photos, and decisions stay on this device.
            </p>
          </div>
        </div>

        <div className="hs-stage-col">
          {mode === 'timeline' && (
            <div className="hs-panel" role="tabpanel">
              <div className="hs-panel-head">
                <div>
                  <span className="hs-panel-kicker">Case lead summary</span>
                  <h3 className="hs-panel-title">3 accounts · 1 connected pattern</h3>
                </div>
                <span className="hs-badge-muted">Lead, not proof</span>
              </div>

              <div className="hs-thread-stack">
                {LINKED_ROWS.map((row, idx) => (
                  <div
                    key={row.handle}
                    className="hs-row-card"
                    style={{ ['--row-accent' as string]: row.color }}
                  >
                    <div className="hs-row-top">
                      <span className="hs-row-who">
                        <span className="hs-row-index" aria-hidden="true">
                          0{idx + 1}
                        </span>
                        {row.handle}
                      </span>
                      <span className="hs-row-time">{row.time}</span>
                    </div>
                    <p className="hs-row-snippet">{row.snippet}</p>
                    <span className="hs-row-label" style={{ color: row.color }}>
                      ■ {row.label}
                    </span>
                  </div>
                ))}
              </div>

              <div className="hs-link-foot">
                <span>Reason: similar phrasing within 3 hours across separate handles.</span>
              </div>
            </div>
          )}

          {mode === 'protection' && (
            <div className="hs-panel" role="tabpanel">
              <div className="hs-panel-head">
                <div>
                  <span className="hs-panel-kicker">Safety gate</span>
                  <h3 className="hs-panel-title">Harsh messages wait behind Protected View</h3>
                </div>
                <span className="hs-badge-muted">Masking on</span>
              </div>

              <div className="hs-protect-card">
                <div className="hs-protect-meta">
                  <span className="hs-protect-flag">■ Threat · Held before reading</span>
                  <span className="hs-row-time">20 Dec · 01:18</span>
                </div>
                <p className={`hs-protect-text${peeked ? ' is-revealed' : ''}`}>
                  {peeked
                    ? 'Same photo mere paas bhi hai. Send your PG details before tomorrow or everyone sees it.'
                    : 'This message was held locally because it matches threat and pressure rules.'}
                </p>
                <div className="hs-protect-actions">
                  <button
                    type="button"
                    className="hs-mini-btn"
                    onClick={() => setPeeked((prev) => !prev)}
                  >
                    {peeked ? 'Keep hidden' : 'Preview message'}
                  </button>
                  <span className="hs-row-time">Auto-hides on Quick hide</span>
                </div>
              </div>

              <div className="hs-mask-grid">
                <div className="hs-mask-chip">
                  <span>Phone</span>
                  <strong>[masked]</strong>
                </div>
                <div className="hs-mask-chip">
                  <span>UPI ID</span>
                  <strong>[masked]</strong>
                </div>
                <div className="hs-mask-chip">
                  <span>Address</span>
                  <strong>[masked]</strong>
                </div>
                <div className="hs-mask-chip">
                  <span>Aadhaar / PAN</span>
                  <strong>[masked]</strong>
                </div>
              </div>
            </div>
          )}

          {mode === 'evidence' && (
            <div className="hs-panel" role="tabpanel">
              <div className="hs-panel-head">
                <div>
                  <span className="hs-panel-kicker">Append-only evidence chain</span>
                  <h3 className="hs-panel-title">Tamper-evident local records</h3>
                </div>
                <span className="hs-badge-ok">AES-GCM encrypted</span>
              </div>

              <div className="hs-chain-stack">
                {CHAIN_BLOCKS.map((block, idx) => (
                  <div key={block.id} className="hs-chain-card">
                    <div className="hs-chain-left">
                      <span className="hs-chain-id">{block.id}</span>
                      <span className="hs-chain-kind">{block.kind}</span>
                    </div>
                    <div className="hs-chain-right">
                      <span className="hs-chain-hash">{block.hash}</span>
                      <span className="hs-chain-times">
                        Claimed {block.claimed} · Imported {block.imported}
                      </span>
                    </div>
                    {idx < CHAIN_BLOCKS.length - 1 && (
                      <span className="hs-chain-connector" aria-hidden="true" />
                    )}
                  </div>
                ))}
              </div>

              <div className="hs-link-foot">
                <span>Timestamp calls send only the latest SHA-256 chain hash — never message text or images.</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
