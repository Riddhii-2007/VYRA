import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { ScreenId } from '../types/domain';
import { ButterflyLogo } from './ButterflyLogo';

interface AppShellProps {
  activeScreen: ScreenId;
  onSelectScreen: (screen: ScreenId) => void;
  onOpenIntro: () => void;
  threadCount: number;
  caseMessageCount: number;
  evidenceCount: number;
  isLight: boolean;
  switchRef: RefObject<HTMLButtonElement | null>;
  onToggleClick: () => void;
  children: ReactNode;
}

export function AppShell({
  activeScreen,
  onSelectScreen,
  onOpenIntro,
  threadCount,
  caseMessageCount,
  evidenceCount,
  isLight,
  switchRef,
  onToggleClick,
  children,
}: AppShellProps) {
  const headerRef = useRef<HTMLElement | null>(null);
  const [headerOffset, setHeaderOffset] = useState(88);

  useEffect(() => {
    const updateHeight = () => {
      if (headerRef.current) {
        setHeaderOffset(headerRef.current.offsetHeight);
      }
    };
    updateHeight();
    window.addEventListener('resize', updateHeight);
    return () => window.removeEventListener('resize', updateHeight);
  }, []);

  const navItems: Array<{
    id: ScreenId;
    label: string;
    count: number;
  }> = [
    { id: 'inbox', label: 'Inbox', count: threadCount },
    { id: 'case', label: 'Case', count: caseMessageCount },
    { id: 'evidence', label: 'Evidence', count: evidenceCount },
  ];

  return (
    <div className="app-layout">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <header ref={headerRef} className="vyra-header">
        <ButterflyLogo />

        <nav aria-label="Primary">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={activeScreen === item.id ? 'page' : undefined}
              onClick={() => onSelectScreen(item.id)}
            >
              <span>{item.label}</span>{' '}
              <span className="nav-count" aria-label={`${item.count} items`}>
                {item.count}
              </span>
            </button>
          ))}
          <button type="button" onClick={onOpenIntro}>
            Intro
          </button>
        </nav>

        <button
          ref={switchRef}
          id="sw"
          type="button"
          role="switch"
          aria-checked={isLight}
          aria-label="Light mode"
          onClick={onToggleClick}
        />
      </header>

      <main
        id="main-content"
        className="app-main"
        style={{ paddingTop: `${headerOffset + 24}px` }}
      >
        {children}
      </main>
    </div>
  );
}
