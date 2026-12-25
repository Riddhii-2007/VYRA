import { useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from './components/AppShell';
import {
  FlyingPlaneController,
  type FlyingPlaneHandle,
} from './components/FlyingPlaneController';
import {
  DEMO_ACCOUNTS,
  DEMO_INCIDENTS,
  DEMO_MEDIA,
  DEMO_MESSAGES,
} from './data/demoData';
import type { EvidenceRecord, Incident, ScreenId } from './types/domain';
import { IntroScreen } from './screens/IntroScreen';
import {
  INITIAL_INBOX_VIEW_STATE,
  InboxScreen,
  type InboxViewState,
} from './screens/InboxScreen';
import { CaseScreen } from './screens/CaseScreen';
import { EvidenceScreen } from './screens/EvidenceScreen';

type AppView = 'intro' | ScreenId;

interface UndoState {
  label: string;
  restore: () => void;
}

function buildEvidenceRecordsFromIncident(incident: Incident): EvidenceRecord[] {
  const messageRecords: EvidenceRecord[] = incident.messageIds
    .map((messageId, index): EvidenceRecord | null => {
      const msg = DEMO_MESSAGES.find((m) => m.id === messageId);
      if (!msg) {
        return null;
      }
      const mediaHashes: Record<string, string | null> = {};
      for (const mediaId of msg.mediaIds) {
        mediaHashes[mediaId] = null;
      }
      return {
        id: `ev-msg-${String(index + 1).padStart(3, '0')}`,
        incidentId: incident.id,
        sourceType: 'message',
        sourceId: msg.id,
        claimedAt: msg.claimedAt,
        importedAt: msg.importedAt,
        recordHash: null,
        previousHash: null,
        mediaHashes,
        verificationState: null,
        timestampReceiptState: null,
        isSimulated: true,
      };
    })
    .filter((rec): rec is EvidenceRecord => rec !== null);

  const mediaRecords: EvidenceRecord[] = incident.mediaIds
    .map((mediaId, index): EvidenceRecord | null => {
      const item = DEMO_MEDIA.find((m) => m.id === mediaId);
      if (!item) {
        return null;
      }
      return {
        id: `ev-med-${String(index + 1).padStart(3, '0')}`,
        incidentId: incident.id,
        sourceType: 'media',
        sourceId: item.id,
        claimedAt: item.createdAt,
        importedAt: '2026-12-20T09:13:05+05:30',
        recordHash: null,
        previousHash: null,
        mediaHashes: { [item.id]: null },
        verificationState: null,
        timestampReceiptState: null,
        isSimulated: true,
      };
    })
    .filter((rec): rec is EvidenceRecord => rec !== null);

  return [...messageRecords, ...mediaRecords];
}

export function App() {
  const [view, setView] = useState<AppView>('intro');
  const [isLight, setIsLight] = useState(false);
  const [incident, setIncident] = useState<Incident>(() => DEMO_INCIDENTS[0]!);
  const [inboxViewState, setInboxViewState] = useState<InboxViewState>(
    INITIAL_INBOX_VIEW_STATE
  );
  const [undoState, setUndoState] = useState<UndoState | null>(null);

  const switchRef = useRef<HTMLButtonElement | null>(null);
  const planeRef = useRef<FlyingPlaneHandle | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('light', isLight);
    return () => {
      document.documentElement.classList.remove('light');
    };
  }, [isLight]);

  const threadCount = useMemo(
    () => new Set(DEMO_MESSAGES.map((m) => m.threadId)).size,
    []
  );

  const evidenceRecords = useMemo(
    () => buildEvidenceRecordsFromIncident(incident),
    [incident]
  );

  function handleNavigate(nextView: AppView) {
    // Cancel any in-progress plane flight cleanly so theme and toggle stay in agreement
    planeRef.current?.cancelFlight();
    setView(nextView);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function handleToggleTheme() {
    setIsLight((prev) => !prev);
  }

  function handleSwitchClick() {
    planeRef.current?.triggerFlight();
  }

  function deriveMediaIds(messageIds: string[]): string[] {
    const mediaIds = new Set<string>();
    for (const id of messageIds) {
      const msg = DEMO_MESSAGES.find((m) => m.id === id);
      if (!msg) {
        continue;
      }
      for (const mediaId of msg.mediaIds) {
        mediaIds.add(mediaId);
      }
    }
    return Array.from(mediaIds);
  }

  function handleToggleSaveMessage(messageId: string) {
    const previous = incident;
    const exists = incident.messageIds.includes(messageId);
    const nextMessageIds = exists
      ? incident.messageIds.filter((id) => id !== messageId)
      : [...incident.messageIds, messageId];
    const nextMediaIds = deriveMediaIds(nextMessageIds);
    const nextAccountIds = Array.from(
      new Set(
        nextMessageIds
          .map((id) => DEMO_MESSAGES.find((m) => m.id === id))
          .filter((msg) => msg && msg.direction === 'incoming')
          .map((msg) => msg!.accountId)
      )
    );

    setIncident({
      ...incident,
      messageIds: nextMessageIds,
      mediaIds: nextMediaIds,
      accountIds: nextAccountIds,
      updatedAt: new Date().toISOString(),
    });

    setUndoState({
      label: exists
        ? 'Removed message from case.'
        : 'Saved message to case.',
      restore: () => {
        setIncident(previous);
        setUndoState(null);
      },
    });
  }

  function handleUpdateUserNote(nextNote: string) {
    const previous = incident;
    setIncident({
      ...incident,
      userNote: nextNote,
      updatedAt: new Date().toISOString(),
    });
    setUndoState({
      label: 'Updated your private note.',
      restore: () => {
        setIncident(previous);
        setUndoState(null);
      },
    });
  }

  function handleRestoreDemoCase() {
    const previous = incident;
    setIncident(DEMO_INCIDENTS[0]!);
    setUndoState({
      label: 'Restored demo messages to the case.',
      restore: () => {
        setIncident(previous);
        setUndoState(null);
      },
    });
  }

  return (
    <>
      {view === 'intro' ? (
        <IntroScreen
          isLight={isLight}
          switchRef={switchRef}
          onToggleClick={handleSwitchClick}
          onSkipToInbox={() => handleNavigate('inbox')}
        />
      ) : (
        <AppShell
          activeScreen={view}
          onSelectScreen={handleNavigate}
          onOpenIntro={() => handleNavigate('intro')}
          threadCount={threadCount}
          caseMessageCount={incident.messageIds.length}
          evidenceCount={evidenceRecords.length}
          isLight={isLight}
          switchRef={switchRef}
          onToggleClick={handleSwitchClick}
        >
          {view === 'inbox' && (
            <InboxScreen
              accounts={DEMO_ACCOUNTS}
              messages={DEMO_MESSAGES}
              media={DEMO_MEDIA}
              savedMessageIds={incident.messageIds}
              viewState={inboxViewState}
              onViewStateChange={setInboxViewState}
              onToggleSaveMessage={handleToggleSaveMessage}
            />
          )}

          {view === 'case' && (
            <CaseScreen
              incident={incident}
              accounts={DEMO_ACCOUNTS}
              messages={DEMO_MESSAGES}
              media={DEMO_MEDIA}
              onRemoveMessage={handleToggleSaveMessage}
              onUpdateUserNote={handleUpdateUserNote}
              onGoToInbox={() => handleNavigate('inbox')}
              onRestoreDemoCase={handleRestoreDemoCase}
            />
          )}

          {view === 'evidence' && (
            <EvidenceScreen
              records={evidenceRecords}
              accounts={DEMO_ACCOUNTS}
              messages={DEMO_MESSAGES}
              media={DEMO_MEDIA}
            />
          )}

          {undoState && (
            <div className="undo-bar" role="status" aria-live="polite">
              <span>{undoState.label}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={undoState.restore}
                >
                  Undo
                </button>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => setUndoState(null)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
        </AppShell>
      )}

      <FlyingPlaneController
        ref={planeRef}
        isLight={isLight}
        onToggleTheme={handleToggleTheme}
        switchRef={switchRef}
        mode={view === 'intro' ? 'intro' : 'app'}
      />
    </>
  );
}
