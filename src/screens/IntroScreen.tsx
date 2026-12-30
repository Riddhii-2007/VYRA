import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { User } from 'firebase/auth';
import { ButterflyLogo, ButterflyMark } from '../components/ButterflyLogo';
import { ProfileMenu } from '../auth/ProfileMenu';
import { HeroShowcase } from './HeroShowcase';
import { getIntroMessages } from '../data/introMessages';
import {
  HOME_CAPABILITY_ROWS,
  HOME_FAQ_ITEMS,
  HOME_FEATURE_TABS,
  HOME_PRINCIPLES,
  SUPPORT_CONTACTS,
  type HomeFeatureTab,
} from '../data/homeContent';
import {
  HomeAmbientCanvas,
  STORY_END,
  STORY_KIND,
  STORY_TYPES,
  StoryParticleCanvas,
} from './IntroStoryStage';

interface IntroScreenProps {
  isLight: boolean;
  isAuthenticated?: boolean;
  switchRef: RefObject<HTMLButtonElement | null>;
  onToggleClick: () => void;
  onSkipToInbox: () => void;
  onOpenAuth?: (mode: 'sign-in' | 'sign-up') => void;
  user?: User | null;
  onSignOut?: () => Promise<void>;
  onReady?: () => void;
}

const TOC_ITEMS = [
  { id: 'mission', label: 'Why VYRA exists' },
  { id: 'story', label: 'Interactive 3D story' },
  { id: 'features', label: 'Inside the app' },
  { id: 'capabilities', label: 'Privacy & capabilities' },
  { id: 'list-wrap', label: 'Preview messages' },
  { id: 'help', label: 'Help and privacy' },
];

const STEP_TITLES = [
  'A stranger notices you',
  'You say stop',
  'He wants your number',
  'A photo becomes a threat',
  'A second account pushes',
  'The same photo returns',
  'Now your address',
  'A third account joins',
  'Everyone will see',
  'Your daily route',
];

const CHAPTERS: Array<{ label: string; step: number }> = [
  { label: 'Overview', step: 0 },
  { label: 'Messages', step: 1 },
  { label: 'Pattern', step: 11 },
  { label: 'Evidence', step: 12 },
  { label: 'Your choice', step: 13 },
];

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Editorial home page modeled closely on the OpenAI Astra launch layout:
 * flat 64px top bar, full-bleed glowing horizon-dome hero with split two-tier
 * title, centered statement + single primary pill CTA + 16:9 showcase frame,
 * sticky left Table of Contents with a 668px reading column and wider
 * interactive 3D / table / quote breakouts, and a clean multi-column footer.
 */
export function IntroScreen({
  isLight,
  isAuthenticated = true,
  switchRef,
  onToggleClick,
  onSkipToInbox,
  onOpenAuth,
  user = null,
  onSignOut,
  onReady,
}: IntroScreenProps) {
  const messages = useMemo(() => getIntroMessages(), []);
  const [activeTabId, setActiveTabId] = useState<HomeFeatureTab['id']>('inbox');
  const [openFaqId, setOpenFaqId] = useState<string>(HOME_FAQ_ITEMS[0]!.id);
  const [activeTocId, setActiveTocId] = useState<string>(TOC_ITEMS[0]!.id);
  const [storyProgress, setStoryProgress] = useState(0);
  const [pickedRecord, setPickedRecord] = useState(-1);
  const [pageProgress, setPageProgress] = useState(0);

  const storyTrackRef = useRef<HTMLDivElement | null>(null);
  const capRef = useRef<HTMLElement | null>(null);
  const heroRef = useRef<HTMLElement | null>(null);
  const heroStageRef = useRef<HTMLDivElement | null>(null);

  const activeTab =
    HOME_FEATURE_TABS.find((tab) => tab.id === activeTabId) ?? HOME_FEATURE_TABS[0]!;

  const activeStep = Math.max(0, Math.min(STORY_END, Math.round(storyProgress)));
  const isMessageBeat =
    activeStep >= 1 && activeStep <= 10 && Boolean(messages[activeStep - 1]);
  const effectiveMsgIndex =
    pickedRecord >= 0 && activeStep === 12 ? pickedRecord : activeStep - 1;
  const activeMsg =
    (isMessageBeat || (pickedRecord >= 0 && activeStep === 12)) &&
    messages[effectiveMsgIndex]
      ? messages[effectiveMsgIndex]
      : null;

  const beatAccent = activeMsg
    ? STORY_TYPES[STORY_KIND[effectiveMsgIndex]!]![1]
    : 'var(--cyan)';

  const beatSection =
    activeStep < 1
      ? 'Overview'
      : activeStep <= 10
        ? `Message ${activeStep} of 10`
        : activeStep === 11
          ? 'Pattern view'
          : activeStep === 12
            ? pickedRecord >= 0
              ? `Record ${pickedRecord + 1} selected`
              : 'Evidence records'
            : 'Your choice';

  const beatHeading =
    pickedRecord >= 0 && activeStep === 12
      ? `Record ${pickedRecord + 1}`
      : isMessageBeat
        ? STEP_TITLES[activeStep - 1] ?? ''
        : [
            'Messages keep arriving',
            'Three accounts, one pattern',
            'Each record kept apart',
            'You decide what happens next',
          ][activeStep ? activeStep - 10 : 0] ?? '';

  const beatBody = activeMsg
    ? activeMsg.text
    : [
        'Scroll through the pinned 3D stage or choose a chapter tab to see how separate messages add up.',
        'Similar demands arrived close together across three handles. This is a lead, not proof of who sent them.',
        'Choose any record number below to inspect it. Records here are not sealed or verified yet.',
        'Your records stay on your device. Review calmly, export encrypted packs when ready, or close anytime.',
      ][activeStep ? activeStep - 10 : 0] ?? '';

  const activeChapterIndex =
    activeStep < 1 ? 0 : activeStep < 11 ? 1 : activeStep === 11 ? 2 : activeStep === 12 ? 3 : 4;

  // Subtle parallax depth lift on hero stage as user scrolls past the fold
  useEffect(() => {
    const hero = heroRef.current;
    const stage = heroStageRef.current;
    if (!hero || !stage || prefersReducedMotion()) {
      return;
    }
    const onHeroMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const rect = hero.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      stage.style.setProperty('--hx', `${(nx * 14).toFixed(2)}px`);
      stage.style.setProperty('--hy', `${(ny * 10).toFixed(2)}px`);
      stage.style.setProperty('--h-rx', `${(-ny * 5.5).toFixed(2)}deg`);
      stage.style.setProperty('--h-ry', `${(nx * 6.5).toFixed(2)}deg`);
    };
    const onHeroLeave = () => {
      stage.style.setProperty('--hx', '0px');
      stage.style.setProperty('--hy', '0px');
      stage.style.setProperty('--h-rx', '0deg');
      stage.style.setProperty('--h-ry', '0deg');
    };
    const onHeroScroll = () => {
      const y = window.scrollY;
      const ratio = Math.max(0, Math.min(1, y / Math.max(1, window.innerHeight * 0.85)));
      stage.style.setProperty('--hero-scroll-y', `${(ratio * -48).toFixed(1)}px`);
      stage.style.setProperty('--hero-scroll-opacity', (1 - ratio * 0.9).toFixed(3));
    };
    hero.addEventListener('pointermove', onHeroMove, { passive: true });
    hero.addEventListener('pointerleave', onHeroLeave);
    window.addEventListener('scroll', onHeroScroll, { passive: true });
    onHeroScroll();
    return () => {
      hero.removeEventListener('pointermove', onHeroMove);
      hero.removeEventListener('pointerleave', onHeroLeave);
      window.removeEventListener('scroll', onHeroScroll);
    };
  }, []);

  // Scroll listener for progress hairline and pinned 3D story progression
  useEffect(() => {
    const onScroll = () => {
      const maxDoc = Math.max(
        1,
        document.documentElement.scrollHeight - window.innerHeight
      );
      setPageProgress(Math.max(0, Math.min(100, (window.scrollY / maxDoc) * 100)));

      const track = storyTrackRef.current;
      if (track) {
        const rect = track.getBoundingClientRect();
        const scrollable = Math.max(1, track.offsetHeight - window.innerHeight);
        if (rect.top <= 0 && rect.bottom >= 0) {
          const ratio = Math.max(0, Math.min(1, -rect.top / scrollable));
          setStoryProgress(ratio * STORY_END);
        } else if (rect.bottom < 0) {
          setStoryProgress(STORY_END);
        }
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    onScroll();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  // Live active section tracking for sticky left Table of Contents
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveTocId(visible[0].target.id);
        }
      },
      { rootMargin: '-25% 0px -55% 0px', threshold: 0 }
    );
    TOC_ITEMS.forEach((item) => {
      const el = document.getElementById(item.id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);

  // Subtle fade-up reveal on scroll
  useEffect(() => {
    const items = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));
    if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') {
      items.forEach((el) => el.classList.add('is-revealed'));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-revealed');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -30px 0px' }
    );
    items.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  // Cursor spotlight hover on the interactive 3D story card
  useEffect(() => {
    const cap = capRef.current;
    if (!cap || prefersReducedMotion()) {
      return;
    }
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const rect = cap.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      cap.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
      cap.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
      cap.style.setProperty('--tilt-x', `${((0.5 - py) * 3.5).toFixed(2)}deg`);
      cap.style.setProperty('--tilt-y', `${((px - 0.5) * 3.5).toFixed(2)}deg`);
      cap.dataset.hovered = 'true';
    };
    const onLeave = () => {
      cap.style.setProperty('--tilt-x', '0deg');
      cap.style.setProperty('--tilt-y', '0deg');
      cap.dataset.hovered = 'false';
    };
    cap.addEventListener('pointermove', onMove);
    cap.addEventListener('pointerleave', onLeave);
    return () => {
      cap.removeEventListener('pointermove', onMove);
      cap.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  useEffect(() => {
    if (activeStep !== 12 && pickedRecord !== -1) {
      setPickedRecord(-1);
    }
  }, [activeStep, pickedRecord]);

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  };

  const jumpToStoryStep = (step: number) => {
    const clamped = Math.max(0, Math.min(STORY_END, step));
    setStoryProgress(clamped);
    const track = storyTrackRef.current;
    if (!track) return;
    const scrollable = Math.max(1, track.offsetHeight - window.innerHeight);
    const targetTop = track.offsetTop + (clamped / STORY_END) * scrollable;
    window.scrollTo({
      top: targetTop,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  return (
    <div className="astra-root">
      <HomeAmbientCanvas isLight={isLight} onReady={onReady} />
      <div id="bar" style={{ width: `${pageProgress}%` }} aria-hidden="true" />

      {/* 1. Flat 64px top bar matching OpenAI Astra */}
      <header className="astra-header">
        <div className="astra-header-left">
          <button
            type="button"
            className="astra-logo-btn"
            onClick={() =>
              window.scrollTo({
                top: 0,
                behavior: prefersReducedMotion() ? 'auto' : 'smooth',
              })
            }
            aria-label="VYRA home"
          >
            <ButterflyLogo />
          </button>

          <nav className="astra-top-nav" aria-label="Primary">
            <button type="button" onClick={() => scrollToSection('mission')}>
              Mission
            </button>
            <button type="button" onClick={() => scrollToSection('story')}>
              Story
            </button>
            <button type="button" onClick={() => scrollToSection('features')}>
              Features
            </button>
            <button type="button" onClick={() => scrollToSection('capabilities')}>
              Privacy
            </button>
            <button type="button" onClick={() => scrollToSection('help')}>
              Help
            </button>
          </nav>
        </div>

        <div className="astra-header-right">
          {!isAuthenticated && onOpenAuth && (
            <>
              <button
                type="button"
                className="astra-pill-dark"
                onClick={() => onOpenAuth('sign-in')}
              >
                Log in
              </button>
              <button
                type="button"
                className="astra-nav-link-btn"
                onClick={() => onOpenAuth('sign-up')}
              >
                Sign up
              </button>
            </>
          )}
          {onSignOut && (
            <ProfileMenu user={user} onOpenInbox={onSkipToInbox} onSignOut={onSignOut} />
          )}
          <button
            ref={switchRef}
            id="sw"
            type="button"
            role="switch"
            aria-checked={isLight}
            aria-label="Light mode"
            onClick={onToggleClick}
          />
          <button
            type="button"
            className="astra-pill-solid"
            onClick={onSkipToInbox}
          >
            Skip to inbox
          </button>
        </div>
      </header>

      {/* Mobile sticky horizontal TOC bar */}
      <div className="astra-mobile-toc" aria-label="Page sections">
        {TOC_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={activeTocId === item.id ? 'is-active' : undefined}
            onClick={() => scrollToSection(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <main className="astra-main">
        {/* 2. Full-bleed curved horizon dome hero with animated engraved emblem */}
        <section
          ref={heroRef}
          className="astra-hero"
          aria-labelledby="astra-hero-heading"
        >
          <div ref={heroStageRef} className="astra-hero-stage">
            <div className="hero-crest" aria-hidden="true">
              <span className="hero-axis-rule hero-axis-left" />
              <div className="hero-emblem-orbit">
                <svg
                  className="hero-orbit-svg"
                  viewBox="0 0 180 180"
                  fill="none"
                >
                  <circle
                    cx="90"
                    cy="90"
                    r="82"
                    className="hero-orbit-arc"
                    strokeDasharray="6 8"
                  />
                  <circle
                    cx="90"
                    cy="90"
                    r="69"
                    className="hero-orbit-inner"
                    strokeDasharray="110 324"
                  />
                </svg>
                <div className="hero-emblem-core" data-hero-logo-target="true">
                  <ButterflyMark width={132} height={102} mode="draw" />
                </div>
              </div>
              <span className="hero-axis-rule hero-axis-right" />
            </div>

            <h1 id="astra-hero-heading" className="astra-hero-h1">
              <span className="astra-hero-model">
                <span className="hero-live-dot" aria-hidden="true" />
                On your device · Offline ready
              </span>
              <span className="astra-hero-title">VYRA</span>
            </h1>

            <p className="hero-tagline">
              Calm, private records when online messages cross the line.
            </p>

            <div className="hero-cta-row">
              <button
                type="button"
                className="astra-pill-solid"
                onClick={onSkipToInbox}
              >
                Open inbox ↗
              </button>
              <button
                type="button"
                className="hero-ghost-link"
                onClick={() => scrollToSection('story')}
              >
                Walk through the 3D story ↓
              </button>
            </div>
          </div>

          <div className="hero-trust-strip" aria-label="Core privacy guarantees">
            <span>Local rule detection</span>
            <span className="hero-trust-sep" aria-hidden="true" />
            <span>AES-GCM encrypted vault</span>
            <span className="hero-trust-sep" aria-hidden="true" />
            <span>Zero image uploads</span>
            <span className="hero-trust-sep" aria-hidden="true" />
            <span>Hash-only timestamping</span>
          </div>
        </section>

        {/* Immediately below the hero canvas (Astra post-fold rhythm) */}
        <section className="astra-intro-statement">
          <h2 className="astra-statement-title">
            Calm documentation when messages cross the line.
          </h2>
          <button
            type="button"
            className="astra-pill-solid astra-statement-cta"
            onClick={onSkipToInbox}
          >
            Open inbox ↗
          </button>

          <figure className="astra-hero-media" data-reveal>
            <HeroShowcase />
            <figcaption className="astra-media-caption">
              Concept overview — switch tabs to explore how VYRA links accounts,
              holds harsh messages, and keeps tamper-evident records locally.
              Demo data is simulated.
            </figcaption>
          </figure>
        </section>

        {/* 3. Astra editorial layout: 210px sticky left TOC + centered 668px column & wider breakouts */}
        <div className="astra-article-shell">
          <aside className="astra-toc-col" aria-label="On this page">
            <nav className="astra-toc-sticky">
              {TOC_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`astra-toc-link${
                    activeTocId === item.id ? ' is-active' : ''
                  }`}
                  onClick={() => scrollToSection(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          </aside>

          <div className="astra-content-col">
            {/* Section 1: Why VYRA exists (668px prose + side-by-side Astra quote/mascot cards) */}
            <section id="mission" className="astra-section">
              <div className="astra-prose" data-reveal>
                <h2>Why VYRA exists</h2>
                <p>
                  Online harassment rarely arrives as a single obvious message.
                  It often begins politely, escalates across separate accounts,
                  and leaves you sorting through scattered screenshots while
                  feeling pressured or overwhelmed.
                </p>
                <p>
                  VYRA is a privacy-first web app designed to keep things calm,
                  clear, and under your control. It runs locally in your browser
                  so your photos, notes, and messages stay on your own device.
                </p>
              </div>

              <div className="astra-breakout-md astra-pair-grid" data-reveal>
                <div className="astra-elevated-card astra-boundary-card">
                  <div className="astra-boundary-head">
                    <span className="hs-panel-kicker">Privacy boundary</span>
                    <span className="hs-badge-ok">Local by default</span>
                  </div>
                  <div className="astra-boundary-box">
                    <span className="astra-boundary-title">Inside your device</span>
                    <ul>
                      <li>Rule-based safety checks (offline)</li>
                      <li>Private detail masking (Aadhaar, PAN, UPI, phone)</li>
                      <li>Account linking &amp; image safety checks</li>
                      <li>AES-GCM encrypted vault &amp; SHA-256 chain</li>
                      <li>Non-extractable device signing key</li>
                    </ul>
                  </div>
                  <div className="astra-boundary-gate" aria-hidden="true">
                    <span>Images &amp; raw chats never cross this line</span>
                  </div>
                  <div className="astra-boundary-box is-outside">
                    <span className="astra-boundary-title">Optional external call</span>
                    <p>Timestamping sends only the latest chain SHA-256 hash.</p>
                  </div>
                </div>

                <div className="astra-elevated-card astra-quote-card">
                  <span className="astra-quote-mark" aria-hidden="true">
                    “
                  </span>
                  <p className="astra-quote-text">
                    Automated checks are signals, not proof. You decide what
                    belongs in your case, what stays hidden, and whether to
                    report anything.
                  </p>
                  <div className="astra-principles-mini">
                    {HOME_PRINCIPLES.map((item) => (
                      <div key={item.number} className="astra-mini-row">
                        <span className="astra-mini-num">{item.number}</span>
                        <div>
                          <strong>{item.title}</strong>
                          <span>{item.body}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* Section 2: Interactive 3D story widget (984px Astra breakout with 1px border) */}
            <section id="story" className="astra-section">
              <div className="astra-prose" data-reveal>
                <h2>Interactive 3D story</h2>
                <p>
                  Walk through ten fictional messages across three accounts to
                  see how separate interactions connect into one explainable
                  pattern, separate evidence records, and the final VYRA mark.
                </p>
              </div>

              <div ref={storyTrackRef} className="astra-story-track">
                <div className="astra-story-sticky">
                  <div className="astra-breakout-lg astra-widget-frame">
                    <div className="astra-widget-top">
                      <div className="astra-seg-row" role="tablist" aria-label="Story chapters">
                        {CHAPTERS.map((chap, idx) => (
                          <button
                            key={chap.label}
                            type="button"
                            role="tab"
                            aria-selected={activeChapterIndex === idx}
                            className={`astra-seg-btn${
                              activeChapterIndex === idx ? ' is-active' : ''
                            }`}
                            onClick={() => jumpToStoryStep(chap.step)}
                          >
                            {chap.label}
                          </button>
                        ))}
                      </div>
                      <span className="astra-widget-counter">
                        {String(activeStep + 1).padStart(2, '0')} / {String(STORY_END + 1).padStart(2, '0')}
                      </span>
                    </div>

                    <div className="astra-widget-body">
                      <section
                        ref={capRef}
                        id="cap"
                        className="astra-story-card"
                        aria-live="polite"
                        style={{ ['--cap-accent' as string]: beatAccent }}
                      >
                        <span className="cap-watermark" aria-hidden="true">
                          {String(
                            pickedRecord >= 0 && activeStep === 12
                              ? pickedRecord + 1
                              : activeStep + 1
                          ).padStart(2, '0')}
                        </span>

                        <div className="cap-head">
                          <div className="cap-meta">
                            <span className="cap-section">{beatSection}</span>
                            <span className="cap-step" aria-hidden="true">
                              {String(activeStep + 1).padStart(2, '0')} /{' '}
                              {String(STORY_END + 1).padStart(2, '0')}
                            </span>
                          </div>
                          <span className="cap-badge" aria-hidden="true">
                            <ButterflyMark width={20} height={16} mode="idle" />
                          </span>
                        </div>

                        <h3 className="astra-story-heading">{beatHeading}</h3>
                        <p className="astra-story-body">{beatBody}</p>

                        {activeMsg && (
                          <p
                            className="astra-story-tag"
                            style={{
                              color: STORY_TYPES[STORY_KIND[effectiveMsgIndex]!]![1],
                            }}
                          >
                            ■ {STORY_TYPES[STORY_KIND[effectiveMsgIndex]!]![0]} ·{' '}
                            {activeMsg.who}
                          </p>
                        )}

                        {activeStep === 12 && (
                          <div
                            className="home-record-picker"
                            role="group"
                            aria-label="Select record number"
                          >
                            {messages.map((_, i) => (
                              <button
                                key={i}
                                type="button"
                                className={`home-record-chip${
                                  pickedRecord === i ? ' is-picked' : ''
                                }`}
                                style={{
                                  ['--chip-color' as string]:
                                    STORY_TYPES[STORY_KIND[i]!]![1],
                                }}
                                onClick={() =>
                                  setPickedRecord(i === pickedRecord ? -1 : i)
                                }
                              >
                                {i + 1}
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="cap-controls">
                          <div className="cap-steppers" role="group" aria-label="Story steps">
                            <button
                              type="button"
                              className="cap-btn"
                              disabled={activeStep <= 0}
                              onClick={() => jumpToStoryStep(activeStep - 1)}
                            >
                              Prev
                            </button>
                            <button
                              type="button"
                              className="cap-btn"
                              disabled={activeStep >= STORY_END}
                              onClick={() => jumpToStoryStep(activeStep + 1)}
                            >
                              Next
                            </button>
                          </div>
                          <button
                            type="button"
                            className="cap-btn cap-btn-primary"
                            onClick={onSkipToInbox}
                          >
                            Open inbox
                          </button>
                        </div>

                        <small className="astra-story-disclaimer">
                          Concept preview. Message labels are simulated, not analysed.
                        </small>
                      </section>

                      <div className="astra-widget-canvas">
                        <StoryParticleCanvas
                          messages={messages}
                          stepProgress={storyProgress}
                          isLight={isLight}
                          pickedIndex={pickedRecord}
                        />
                        <span className="astra-canvas-hint" aria-hidden="true">
                          Drag to rotate · Scroll or use chapter tabs
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Section 3: Inside the app (Astra chart-style bordered panel + tabs) */}
            <section id="features" className="astra-section">
              <div className="astra-prose" data-reveal>
                <h2>Inside the app</h2>
                <p>
                  Every view is built for readability on desktop and 360px
                  phones, with calm empty, loading, error, and undo states.
                </p>
              </div>

              <div className="astra-breakout-md" data-reveal>
                <div className="astra-seg-row astra-seg-spaced" role="tablist" aria-label="VYRA modules">
                  {HOME_FEATURE_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={activeTabId === tab.id}
                      className={`astra-seg-btn${
                        activeTabId === tab.id ? ' is-active' : ''
                      }`}
                      onClick={() => setActiveTabId(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <article
                  key={activeTab.id}
                  className="astra-bordered-panel"
                  role="tabpanel"
                >
                  <div className="astra-panel-top">
                    <span className="astra-panel-kicker">{activeTab.label}</span>
                    <button
                      type="button"
                      className="astra-pill-dark"
                      onClick={onSkipToInbox}
                    >
                      {activeTab.actionLabel} ↗
                    </button>
                  </div>
                  <h3>{activeTab.title}</h3>
                  <p>{activeTab.summary}</p>
                  <ul className="astra-panel-list">
                    {activeTab.points.map((pt) => (
                      <li key={pt}>{pt}</li>
                    ))}
                  </ul>
                  <p className="astra-panel-foot">{activeTab.note}</p>
                </article>
              </div>
            </section>

            {/* Section 4: Astra-style flat horizontal-hairline comparison table */}
            <section id="capabilities" className="astra-section">
              <div className="astra-prose" data-reveal>
                <h2>Privacy and capabilities</h2>
                <p>
                  Here is what runs directly on your device, what can optionally
                  touch a server, and what this web app intentionally cannot do.
                </p>
              </div>

              <div className="astra-breakout-md astra-table-wrap" data-reveal>
                <table className="astra-table">
                  <thead>
                    <tr>
                      <th scope="col">Capability</th>
                      <th scope="col">On your device</th>
                      <th scope="col">Optional server</th>
                      <th scope="col">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {HOME_CAPABILITY_ROWS.map((row) => (
                      <tr key={row.area}>
                        <th scope="row">{row.area}</th>
                        <td
                          className={
                            row.onDevice.startsWith('Yes')
                              ? 'is-highlight'
                              : row.onDevice === 'Not supported'
                                ? 'is-muted-cell'
                                : undefined
                          }
                        >
                          {row.onDevice}
                        </td>
                        <td>{row.optionalCloud}</td>
                        <td className="is-detail">{row.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Section 5: Preview messages (all 10 fictional entries) */}
            <section id="list-wrap" className="astra-section">
              <div className="astra-prose astra-list-head" data-reveal>
                <div>
                  <h2>Preview messages</h2>
                  <p>
                    Ten fictional messages across English, Hinglish, and Telugu.
                    Labels are simulated for demonstration.
                  </p>
                </div>
                <button
                  type="button"
                  className="astra-pill-dark"
                  onClick={onSkipToInbox}
                >
                  Open inbox ↗
                </button>
              </div>

              <ol id="list" className="astra-breakout-md astra-message-list" data-reveal>
                {messages.map((d, i) => (
                  <li
                    key={i}
                    style={{
                      borderLeftColor: STORY_TYPES[STORY_KIND[i]!]![1],
                      ['--list-accent' as string]: STORY_TYPES[STORY_KIND[i]!]![1],
                    }}
                  >
                    <small style={{ color: STORY_TYPES[STORY_KIND[i]!]![1] }}>
                      <span className="list-index" aria-hidden="true">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      {STORY_TYPES[STORY_KIND[i]!]![0]} · {d.who}
                    </small>
                    <span className="list-body">
                      {d.text}
                      {d.img ? ' (image attached)' : ''}
                    </span>
                  </li>
                ))}
              </ol>
            </section>

            {/* Section 6: Immediate help, FAQ, and bottom metadata card */}
            <section id="help" className="astra-section">
              <div className="astra-prose" data-reveal>
                <h2>Help and privacy</h2>
                <p>
                  There is no pressure to report anything before you feel ready.
                  Keep these official India contacts close whenever you need
                  support.
                </p>
              </div>

              <div className="astra-breakout-md astra-support-grid" data-reveal>
                {SUPPORT_CONTACTS.map((item) => (
                  <div key={item.value} className="astra-elevated-card astra-support-card">
                    <span className="astra-support-label">{item.label}</span>
                    <strong className="astra-support-value">{item.value}</strong>
                    <p>{item.note}</p>
                  </div>
                ))}
              </div>

              <div className="astra-breakout-md astra-faq-list" data-reveal>
                {HOME_FAQ_ITEMS.map((item) => {
                  const isOpen = openFaqId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`astra-faq-item${isOpen ? ' is-open' : ''}`}
                    >
                      <button
                        type="button"
                        className="astra-faq-trigger"
                        aria-expanded={isOpen}
                        onClick={() => setOpenFaqId(isOpen ? '' : item.id)}
                      >
                        <span>{item.question}</span>
                        <span className="astra-faq-plus" aria-hidden="true">
                          +
                        </span>
                      </button>
                      <div className="astra-faq-panel" hidden={!isOpen}>
                        <p>{item.answer}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Astra-style bottom metadata card */}
              <div className="astra-breakout-md astra-meta-card" data-reveal>
                <span className="astra-meta-tag">2026</span>
                <div className="astra-meta-info">
                  <span className="astra-meta-label">Prototype status</span>
                  <strong>VYRA — Local-first web app (simulated demo data)</strong>
                </div>
                <button
                  type="button"
                  className="astra-pill-solid"
                  onClick={onSkipToInbox}
                >
                  Open inbox ↗
                </button>
              </div>
            </section>
          </div>
        </div>
      </main>

      {/* 4. Clean multi-column footer matching Astra */}
      <footer className="astra-footer">
        <div className="astra-footer-grid">
          <div>
            <h3>Explore</h3>
            <button type="button" onClick={onSkipToInbox}>
              Inbox
            </button>
            <button type="button" onClick={() => scrollToSection('story')}>
              Interactive 3D story
            </button>
            <button type="button" onClick={() => scrollToSection('features')}>
              Inside the app
            </button>
          </div>
          <div>
            <h3>Privacy</h3>
            <button type="button" onClick={() => scrollToSection('capabilities')}>
              On-device architecture
            </button>
            <a href="#verify">Verify a case pack ↗</a>
            <button type="button" onClick={() => scrollToSection('help')}>
              Questions &amp; answers
            </button>
          </div>
          <div>
            <h3>Immediate help</h3>
            <span>Cybercrime helpline: 1930</span>
            <span>Emergency: 112</span>
            <span>cybercrime.gov.in</span>
          </div>
          <div>
            <h3>Scope notes</h3>
            <span>Fictional demo messages</span>
            <span>No WhatsApp access</span>
            <span>No analytics or telemetry</span>
          </div>
        </div>

        <div className="astra-footer-bottom">
          <ButterflyLogo />
          <span className="astra-footer-copy">
            VYRA · Local-first prototype · You stay in control of your records.
          </span>
          <button
            type="button"
            className="astra-pill-dark"
            onClick={() =>
              window.scrollTo({
                top: 0,
                behavior: prefersReducedMotion() ? 'auto' : 'smooth',
              })
            }
          >
            Back to top ↑
          </button>
        </div>
      </footer>
    </div>
  );
}
