import type { ReactNode } from 'react';
import type { ScreenId } from '../types/domain';
import { CaseIcon, EvidenceIcon, InboxIcon } from './Icons';

interface AppShellProps {
  activeScreen: ScreenId;
  onSelectScreen: (screen: ScreenId) => void;
  threadCount: number;
  caseMessageCount: number;
  evidenceCount: number;
  children: ReactNode;
}

export function AppShell({
  activeScreen,
  onSelectScreen,
  threadCount,
  caseMessageCount,
  evidenceCount,
  children,
}: AppShellProps) {
  const navItems: Array<{
    id: ScreenId;
    label: string;
    count: number;
    icon: ReactNode;
  }> = [
    { id: 'inbox', label: 'Inbox', count: threadCount, icon: <InboxIcon /> },
    { id: 'case', label: 'Case', count: caseMessageCount, icon: <CaseIcon /> },
    {
      id: 'evidence',
      label: 'Evidence',
      count: evidenceCount,
      icon: <EvidenceIcon />,
    },
  ];

  return (
    <div className="app-layout">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <header className="app-header">
        <div className="app-header-inner">
          <div className="brand-group">
            <span className="brand-name">VYRA</span>
            <span className="brand-tag">Private record workspace</span>
          </div>

          <nav className="app-nav" aria-label="Primary">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="nav-tab"
                aria-current={activeScreen === item.id ? 'page' : undefined}
                onClick={() => onSelectScreen(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
                <span className="nav-count" aria-label={`${item.count} items`}>
                  {item.count}
                </span>
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main id="main-content" className="app-main">
        {children}
      </main>
    </div>
  );
}
