import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle, X } from 'lucide-react';
import type { HelpLanguage, WorkspaceId } from '../types/studio';
import { loadStudioSettings, saveStudioSettings } from '../utils/settingsStore';
import {
  HELP_TABS,
  HELP_UI_CHROME,
  HelpSegment,
  TAB_HELP_CONTENT,
} from '../utils/tabHelpContent';

interface TabHelpPopoverProps {
  /** Active application workspace; auto-selected each time the popover opens */
  activeWorkspace: WorkspaceId;
  /** Controlled open state (wired to top-bar Help button and ? / F1 shortcuts) */
  open: boolean;
  /** Called to open or close the popover */
  onOpenChange: (next: boolean) => void;
  /** Controlled language from App studioSettings */
  language?: HelpLanguage;
  /** Callback to persist shared language change in studioSettings */
  onChangeLanguage?: (lang: HelpLanguage) => void;
  /** Optional extra className for the top-bar trigger button */
  className?: string;
}

const POPOVER_MAX_WIDTH = 448;
const POPOVER_MARGIN = 12;

function renderSegment(seg: HelpSegment, idx: number): React.ReactNode {
  if (typeof seg === 'string') {
    return <React.Fragment key={idx}>{seg}</React.Fragment>;
  }
  if (seg.kind === 'bold') {
    return (
      <strong key={idx} className="font-semibold text-[var(--st-text-primary)]">
        {seg.label}
      </strong>
    );
  }
  if (seg.kind === 'key') {
    return (
      <kbd
        key={idx}
        dir="ltr"
        style={{ unicodeBidi: 'isolate' }}
        className="inline-flex items-center px-1.5 py-[1px] mx-[1px] rounded bg-[var(--st-bg-elevated)] border border-[var(--st-border-strong,var(--st-border))] font-mono text-[10px] font-medium leading-[1.35] text-[var(--st-text-primary)] whitespace-nowrap align-baseline"
      >
        {seg.label}
      </kbd>
    );
  }
  return (
    <code
      key={idx}
      dir="ltr"
      style={{ unicodeBidi: 'isolate' }}
      className="inline-flex items-center px-1 py-[1px] mx-[1px] rounded bg-[var(--st-bg-input,var(--st-bg-elevated))] border border-[var(--st-border)] font-mono text-[10px] font-medium leading-[1.35] text-[var(--st-accent-soft,var(--st-accent))] whitespace-nowrap align-baseline"
    >
      {seg.label}
    </code>
  );
}

/**
 * Unified top-header Help (`?`) button and anchored bilingual quick-help popover.
 * Auto-selects the guide matching the active workspace on open while letting the user
 * browse all three guides inside the popover. Strictly avoids backdrop-blur and global dir changes.
 */
export const TabHelpPopover: React.FC<TabHelpPopoverProps> = ({
  activeWorkspace,
  open,
  onOpenChange,
  language,
  onChangeLanguage,
  className = '',
}) => {
  const [rendered, setRendered] = useState(open);
  const [selectedTab, setSelectedTab] = useState<WorkspaceId>(activeWorkspace);
  const [localLang, setLocalLang] = useState<HelpLanguage>(
    () => loadStudioSettings().helpLanguage || 'en'
  );
  const [coords, setCoords] = useState<{ top: number; left: number; maxHeight: number }>({
    top: 44,
    left: 16,
    maxHeight: 600,
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const exitTimerRef = useRef<number | null>(null);
  const prevOpenRef = useRef<boolean>(false);

  const activeLang: HelpLanguage = language ?? localLang;
  const isRtl = activeLang === 'fa';
  const chrome = HELP_UI_CHROME[activeLang];
  const entry = TAB_HELP_CONTENT[selectedTab][activeLang];

  // Auto-select current workspace guide whenever the popover transitions closed -> open
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setSelectedTab(activeWorkspace);
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      setRendered(true);
    } else if (!open && prevOpenRef.current) {
      const reduced =
        typeof document !== 'undefined' &&
        (document.documentElement.classList.contains('reduce-motion') ||
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      if (reduced) {
        setRendered(false);
      } else {
        exitTimerRef.current = window.setTimeout(() => {
          exitTimerRef.current = null;
          setRendered(false);
        }, 150);
      }
    }
    prevOpenRef.current = open;
  }, [open, activeWorkspace]);

  // Reset scroll to top when switching guide tab inside the popover
  useEffect(() => {
    if (rendered && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [selectedTab, rendered]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  const closePopover = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  const handleSelectLanguage = useCallback(
    (next: HelpLanguage) => {
      if (next === activeLang) return;
      if (onChangeLanguage) {
        onChangeLanguage(next);
      } else {
        setLocalLang(next);
        const current = loadStudioSettings();
        saveStudioSettings({ ...current, helpLanguage: next });
      }
    },
    [activeLang, onChangeLanguage]
  );

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(POPOVER_MAX_WIDTH, vw - POPOVER_MARGIN * 2);

    // Anchor right edge to the top-bar help icon, clamped cleanly inside viewport
    let left = rect.right - width;
    if (left < POPOVER_MARGIN) {
      left = Math.max(POPOVER_MARGIN, rect.left);
    }
    if (left + width > vw - POPOVER_MARGIN) {
      left = Math.max(POPOVER_MARGIN, vw - width - POPOVER_MARGIN);
    }

    const spaceBelow = vh - rect.bottom - POPOVER_MARGIN - 8;
    const maxHeight = Math.max(240, Math.min(680, spaceBelow));
    const top = Math.max(POPOVER_MARGIN, rect.bottom + 8);

    setCoords({
      top: Math.round(top),
      left: Math.round(left),
      maxHeight: Math.round(maxHeight),
    });
  }, []);

  useLayoutEffect(() => {
    if (!rendered) return;
    updatePosition();
  }, [rendered, open, activeLang, selectedTab, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      closePopover();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePopover();
        triggerRef.current?.focus();
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, updatePosition, closePopover]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="open-shortcuts-btn"
        aria-label={chrome.triggerAriaLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={chrome.triggerTitle}
        onClick={(e) => {
          e.stopPropagation();
          onOpenChange(!open);
        }}
        className={`h-7 w-7 rounded-md border inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
          open
            ? 'bg-[var(--st-bg-elevated)] border-[var(--st-accent)] text-[var(--st-accent)]'
            : 'bg-neutral-900/70 hover:bg-neutral-800 border-neutral-800 text-neutral-400 hover:text-white'
        } ${className}`}
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>

      {rendered &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={entry.tabLabel}
            data-testid="unified-help-popover"
            data-active-guide={selectedTab}
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: `min(${POPOVER_MAX_WIDTH}px, calc(100vw - ${POPOVER_MARGIN * 2}px))`,
              maxHeight: `${coords.maxHeight}px`,
            }}
            className={`fixed z-[120] rounded-xl bg-[var(--st-bg-panel)] border border-[var(--st-border-strong,var(--st-border))] shadow-2xl flex flex-col overflow-hidden ${
              open ? 'st-jobs-drawer-enter' : 'st-jobs-drawer-exit'
            }`}
          >
            {/* Header chrome: 3-tab guide switcher + EN | فارسی toggle + close */}
            <div
              dir="ltr"
              className="px-3 py-2.5 bg-[var(--st-bg-deep,var(--st-bg-panel))] border-b border-[var(--st-border)] flex items-center justify-between gap-2 shrink-0"
            >
              <div
                role="tablist"
                aria-label={chrome.tabsAriaLabel}
                dir={isRtl ? 'rtl' : 'ltr'}
                className="inline-flex items-center p-0.5 rounded-lg bg-[var(--st-bg-app)] border border-[var(--st-border)] min-w-0"
              >
                {HELP_TABS.map((tabId) => {
                  const isActive = selectedTab === tabId;
                  const label = TAB_HELP_CONTENT[tabId][activeLang].tabLabel;
                  return (
                    <button
                      key={tabId}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      data-testid={`help-tab-${tabId}`}
                      onClick={() => setSelectedTab(tabId)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium leading-none whitespace-nowrap st-seg-btn cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[var(--st-accent)] text-[var(--st-accent-contrast)] font-semibold'
                          : 'text-[var(--st-text-secondary)] hover:text-[var(--st-text-primary)] hover:bg-[var(--st-bg-hover)]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <div
                  role="group"
                  aria-label={chrome.langAriaLabel}
                  className="inline-flex items-center p-0.5 rounded-md bg-[var(--st-bg-app)] border border-[var(--st-border)]"
                >
                  <button
                    type="button"
                    data-testid="tab-help-lang-en"
                    aria-pressed={activeLang === 'en'}
                    onClick={() => handleSelectLanguage('en')}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none st-seg-btn cursor-pointer ${
                      activeLang === 'en'
                        ? 'bg-[var(--st-accent)] text-[var(--st-accent-contrast)]'
                        : 'text-[var(--st-text-muted)] hover:text-[var(--st-text-primary)]'
                    }`}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    data-testid="tab-help-lang-fa"
                    aria-pressed={activeLang === 'fa'}
                    onClick={() => handleSelectLanguage('fa')}
                    className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold leading-none st-seg-btn cursor-pointer ${
                      activeLang === 'fa'
                        ? 'bg-[var(--st-accent)] text-[var(--st-accent-contrast)]'
                        : 'text-[var(--st-text-muted)] hover:text-[var(--st-text-primary)]'
                    }`}
                  >
                    فارسی
                  </button>
                </div>

                <button
                  type="button"
                  data-testid="tab-help-close-btn"
                  aria-label={chrome.closeAriaLabel}
                  onClick={closePopover}
                  className="w-6 h-6 rounded-md inline-flex items-center justify-center text-[var(--st-text-muted)] hover:text-[var(--st-text-primary)] hover:bg-[var(--st-bg-hover)] transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Strictly isolated RTL/LTR content container */}
            <div
              ref={scrollContainerRef}
              dir={isRtl ? 'rtl' : 'ltr'}
              data-testid="tab-help-content"
              className={`px-4 py-3 overflow-y-auto space-y-3.5 bg-[var(--st-bg-panel)] ${
                isRtl ? 'text-right' : 'text-left'
              }`}
            >
              <p className="text-[11.5px] text-[var(--st-text-muted)] leading-relaxed">
                {entry.subtitle}
              </p>

              {entry.sections.map((section) => (
                <section key={section.id} className="space-y-2">
                  <h3 className="text-[11.5px] font-semibold text-[var(--st-accent-soft,var(--st-accent))] border-b border-[var(--st-border)] pb-1">
                    {section.title}
                  </h3>
                  <ul className="space-y-2">
                    {section.items.map((item, itemIdx) => (
                      <li key={itemIdx} className="space-y-1.5">
                        <div className="flex items-start gap-2 text-[11.5px] leading-[1.72] text-[var(--st-text-secondary)]">
                          <span
                            aria-hidden="true"
                            className="w-1 h-1 rounded-full bg-[var(--st-accent)] shrink-0 mt-[9px] opacity-85"
                          />
                          <span className="min-w-0 flex-1">
                            {item.segments.map((seg, segIdx) => renderSegment(seg, segIdx))}
                          </span>
                        </div>
                        {item.subItems && item.subItems.length > 0 && (
                          <ul
                            className={`space-y-1 ${isRtl ? 'pr-4' : 'pl-4'}`}
                          >
                            {item.subItems.map((subSegs, subIdx) => (
                              <li
                                key={subIdx}
                                className="flex items-start gap-2 text-[11px] leading-[1.68] text-[var(--st-text-secondary)]"
                              >
                                <span
                                  aria-hidden="true"
                                  className="w-1 h-1 rounded-full border border-[var(--st-accent)] shrink-0 mt-[8px] opacity-75"
                                />
                                <span className="min-w-0 flex-1">
                                  {subSegs.map((seg, segIdx) => renderSegment(seg, segIdx))}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            {/* Subtle footer hint */}
            <div
              dir={isRtl ? 'rtl' : 'ltr'}
              className={`px-4 py-1.5 bg-[var(--st-bg-deep,var(--st-bg-panel))] border-t border-[var(--st-border)] text-[10px] text-[var(--st-text-muted)] shrink-0 flex items-center justify-between ${
                isRtl ? 'text-right' : 'text-left'
              }`}
            >
              <span>{chrome.shortcutHint}</span>
              <span dir="ltr" style={{ unicodeBidi: 'isolate' }} className="font-mono opacity-80">
                Esc
              </span>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
