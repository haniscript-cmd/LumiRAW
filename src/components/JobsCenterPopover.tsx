import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Cpu,
  ExternalLink,
  FileImage,
  FolderOpen,
  FolderOutput,
  LayoutGrid,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BackgroundJob,
  BackgroundJobKind,
  HoverNotification,
  cancelBackgroundJob,
  clearFinishedBackgroundJobs,
  dismissHoverNotification,
  getBackgroundJobsSnapshot,
  invokeHoverNotificationAction,
  openBackgroundJobTarget,
  subscribeBackgroundJobs,
} from '../utils/backgroundJobs';
import { tryOpenNativeFolderInExe } from '../utils/folderOpener';
import { getLumiNative } from '../utils/nativeBridge';

async function tryRevealFileInExplorer(filePath: string, fallbackDir?: string): Promise<void> {
  const native = getLumiNative();
  if (native?.revealInExplorer) {
    try {
      await native.revealInExplorer(filePath);
      return;
    } catch {
      // Fallback to opening containing folder
    }
  }
  if (fallbackDir) {
    await tryOpenNativeFolderInExe(fallbackDir);
  }
}

interface JobsCenterPopoverProps {
  onNavigateToJob?: (job: BackgroundJob) => void;
  onNavigateToWorkspace?: (
    workspace: 'catalog' | 'contact-sheet' | 'export-organize',
    projectId?: string
  ) => void;
}

function getJobKindIcon(kind: BackgroundJobKind | 'editor-launch' | undefined) {
  switch (kind) {
    case 'contact-sheet':
      return <LayoutGrid className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />;
    case 'export':
      return <FolderOutput className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />;
    case 'raw-convert':
      return <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
    case 'preview-extract':
      return <Cpu className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
    case 'editor-launch':
      return <ExternalLink className="w-3.5 h-3.5 text-sky-300 shrink-0" />;
    default:
      return <Activity className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />;
  }
}

function getStatusBadge(job: BackgroundJob) {
  if (job.status === 'running') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--st-accent)]/15 text-[var(--st-accent)]">
        Running
      </span>
    );
  }
  if (job.status === 'completed') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/15 text-emerald-300">
        Done
      </span>
    );
  }
  if (job.status === 'cancelled') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-neutral-700/60 text-neutral-300">
        Cancelled
      </span>
    );
  }
  return (
    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-rose-500/15 text-rose-300">
      Error
    </span>
  );
}

function getToneAccentClass(tone: HoverNotification['tone']) {
  if (tone === 'success') return 'border-l-emerald-400';
  if (tone === 'warning') return 'border-l-amber-400';
  if (tone === 'error') return 'border-l-rose-400';
  return 'border-l-[var(--st-accent)]';
}

export const JobsCenterPopover: React.FC<JobsCenterPopoverProps> = ({
  onNavigateToJob,
  onNavigateToWorkspace,
}) => {
  const snapshot = useSyncExternalStore(
    subscribeBackgroundJobs,
    getBackgroundJobsSnapshot,
    getBackgroundJobsSnapshot
  );
  const [open, setOpen] = useState(false);
  const [drawerMounted, setDrawerMounted] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setDrawerMounted(true);
      return;
    }
    if (!drawerMounted) return;
    const reduce =
      typeof document !== 'undefined' &&
      (document.documentElement.classList.contains('reduce-motion') ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const delay = reduce ? 0 : 155;
    const timer = window.setTimeout(() => setDrawerMounted(false), delay);
    return () => window.clearTimeout(timer);
  }, [open, drawerMounted]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const hasActive = snapshot.activeCount > 0;
  const hasFinished = snapshot.jobs.some((j) => j.status !== 'running');

  const handleClickJob = (job: BackgroundJob) => {
    const target = openBackgroundJobTarget(job.id) || job;
    onNavigateToJob?.(target);
    if (!onNavigateToJob && target.targetWorkspace) {
      onNavigateToWorkspace?.(target.targetWorkspace, target.targetProjectId);
    }
    setOpen(false);
  };

  const handleClickNotification = (notif: HoverNotification) => {
    invokeHoverNotificationAction(notif.id);
    if (notif.jobId) {
      const target = openBackgroundJobTarget(notif.jobId);
      if (target) onNavigateToJob?.(target);
    } else if (notif.targetWorkspace) {
      onNavigateToWorkspace?.(notif.targetWorkspace, notif.targetProjectId);
    }
    dismissHoverNotification(notif.id);
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        data-testid="open-jobs-center-btn"
        aria-label={hasActive ? `Activity & Jobs (${snapshot.activeCount} running)` : 'Activity & Jobs'}
        title={hasActive ? `Activity & Jobs (${snapshot.activeCount} active)` : 'Activity & Jobs'}
        onClick={() => setOpen((v) => !v)}
        className={`relative h-7 w-7 rounded-md border inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
          open
            ? 'bg-neutral-800 border-[var(--st-accent)]/60 text-white'
            : 'bg-neutral-900/70 hover:bg-neutral-800 border-neutral-800 text-neutral-400 hover:text-white'
        }`}
      >
        <Activity className={`w-3.5 h-3.5 ${hasActive ? 'text-[var(--st-accent)]' : ''}`} />
        {hasActive && (
          <span
            data-testid="jobs-active-indicator"
            className="absolute -top-0.5 -right-0.5 flex h-2 w-2"
          >
            <span className="jobs-indicator-ping absolute inline-flex h-full w-full rounded-full bg-[var(--st-accent)] opacity-70 motion-safe:animate-ping" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-[var(--st-accent)] ring-1 ring-neutral-950" />
          </span>
        )}
      </button>

      {/* Activity & Jobs Dropdown Popover */}
      {drawerMounted && (
        <div
          role="dialog"
          aria-label="Activity and Background Jobs"
          data-testid="jobs-center-popover"
          data-state={open ? 'open' : 'closed'}
          className={`absolute right-0 top-9 z-50 w-80 max-w-[90vw] rounded-xl bg-[var(--st-bg-panel,#141518)] border border-[var(--st-border,#2a2d34)] shadow-2xl overflow-hidden ${
            open ? 'st-jobs-drawer-enter' : 'st-jobs-drawer-exit'
          }`}
        >
          <div className="px-3 py-2 border-b border-[var(--st-border,#2a2d34)] flex items-center justify-between gap-2 bg-[var(--st-bg-bar,#101114)]">
            <div className="flex items-center gap-2 min-w-0">
              <Activity className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />
              <span className="text-xs font-semibold text-[var(--st-text-primary,#f5f5f5)] truncate">
                Activity &amp; Jobs
              </span>
              {hasActive && (
                <span className="px-1.5 py-0.5 rounded bg-[var(--st-accent)]/15 text-[var(--st-accent)] text-[10px] font-mono tabular-nums">
                  {snapshot.activeCount}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {hasFinished && (
                <button
                  type="button"
                  data-testid="jobs-clear-finished-btn"
                  onClick={() => clearFinishedBackgroundJobs()}
                  title="Clear finished jobs"
                  className="h-6 px-1.5 rounded text-[10.5px] text-[var(--st-text-muted,#a3a3a3)] hover:text-white hover:bg-neutral-800 inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              )}
              <button
                type="button"
                aria-label="Close jobs popover"
                onClick={() => setOpen(false)}
                className="h-6 w-6 rounded text-neutral-400 hover:text-white hover:bg-neutral-800 inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-[var(--st-border,#2a2d34)]/60">
            {snapshot.jobs.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <CheckCircle2 className="w-5 h-5 mx-auto text-neutral-600 mb-1.5" />
                <p className="text-xs font-medium text-[var(--st-text-secondary,#d4d4d4)]">
                  No active jobs
                </p>
                <p className="text-[11px] text-[var(--st-text-muted,#8a8f98)] mt-0.5">
                  Exports, contact sheets, and RAW conversions stay running here when you switch tabs.
                </p>
              </div>
            ) : (
              snapshot.jobs.map((job) => {
                const pct =
                  job.total > 0
                    ? Math.max(0, Math.min(100, Math.round((job.done / job.total) * 100)))
                    : job.status === 'completed'
                    ? 100
                    : 0;
                const isRunning = job.status === 'running';
                return (
                  <div
                    key={job.id}
                    data-testid={`job-item-${job.kind}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleClickJob(job)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleClickJob(job);
                      }
                    }}
                    className="px-3 py-2.5 hover:bg-[var(--st-bg-hover,#1d2026)] transition-colors cursor-pointer outline-none focus-visible:bg-[var(--st-bg-hover,#1d2026)]"
                  >
                    <div className="flex items-start gap-2.5">
                      <div className="mt-0.5">{getJobKindIcon(job.kind)}</div>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex items-center gap-1.5">
                            <span className="text-xs font-medium text-[var(--st-text-primary,#f5f5f5)] truncate">
                              {job.title}
                            </span>
                            {job.projectName && (
                              <span
                                data-testid={`job-project-badge-${job.id}`}
                                title={job.projectName}
                                className="px-1.5 py-0.5 rounded text-[9.5px] font-medium bg-neutral-800/90 border border-[var(--st-border,#2a2d34)] text-[var(--st-text-secondary,#d4d4d4)] truncate max-w-[96px] shrink-0"
                              >
                                {job.projectName}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {getStatusBadge(job)}
                            {isRunning && job.cancellable && (
                              <button
                                type="button"
                                data-testid={`job-cancel-${job.id}`}
                                title="Cancel job"
                                aria-label={`Cancel ${job.title}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  cancelBackgroundJob(job.id);
                                }}
                                className="h-5 w-5 rounded hover:bg-rose-500/20 text-neutral-400 hover:text-rose-300 inline-flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="h-1.5 w-full rounded-full bg-neutral-800 overflow-hidden">
                          <div
                            style={{ width: `${pct}%` }}
                            className={`h-full transition-[width] duration-150 ${
                              job.status === 'error'
                                ? 'bg-rose-400'
                                : job.status === 'cancelled'
                                ? 'bg-neutral-500'
                                : job.status === 'completed'
                                ? 'bg-emerald-400'
                                : 'bg-[var(--st-accent)]'
                            }`}
                          />
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--st-text-muted,#9ca3af)]">
                          <span className="truncate">
                            {job.currentFile || job.message || job.subtitle || ''}
                          </span>
                          <span className="font-mono tabular-nums shrink-0">
                            {job.done} / {job.total}
                            {job.errorCount && job.errorCount > 0 ? ` · ${job.errorCount} err` : ''}
                          </span>
                        </div>

                        {(job.exportedFilePath || job.outputDir || job.savedFolderPath) && (
                          <div className="flex items-center gap-1.5 pt-0.5">
                            {job.exportedFilePath && (
                              <button
                                type="button"
                                data-testid={`job-show-file-${job.id}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void tryRevealFileInExplorer(
                                    job.exportedFilePath!,
                                    job.outputDir || job.savedFolderPath
                                  );
                                }}
                                className="h-5 px-1.5 rounded bg-[var(--st-bg-elevated,#22252b)] hover:bg-neutral-700 border border-[var(--st-border,#2f333c)] text-[10px] font-medium text-[var(--st-text-primary,#f5f5f5)] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <FileImage className="w-2.5 h-2.5 text-[var(--st-accent)]" />
                                <span>Show File</span>
                              </button>
                            )}
                            {(job.outputDir || job.savedFolderPath) && (
                              <button
                                type="button"
                                data-testid={`job-open-folder-${job.id}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void tryOpenNativeFolderInExe(
                                    (job.outputDir || job.savedFolderPath)!
                                  );
                                }}
                                className="h-5 px-1.5 rounded bg-[var(--st-bg-elevated,#22252b)] hover:bg-neutral-700 border border-[var(--st-border,#2f333c)] text-[10px] font-medium text-[var(--st-text-primary,#f5f5f5)] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <FolderOpen className="w-2.5 h-2.5 text-[var(--st-accent)]" />
                                <span>Open Folder</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Transient Hover Notifications Anchored Directly Below Jobs Icon */}
      {!open && snapshot.notifications.length > 0 && (
        <div
          aria-live="polite"
          data-testid="hover-notification-stack"
          className="pointer-events-none absolute right-0 top-9 z-50 w-76 max-w-[85vw] flex flex-col gap-2"
        >
          {snapshot.notifications.map((notif) => (
            <div
              key={notif.id}
              data-testid="hover-notification-card"
              data-exiting={notif.exiting ? 'true' : 'false'}
              role="status"
              onClick={() => handleClickNotification(notif)}
              className={`pointer-events-auto rounded-lg bg-[var(--st-bg-panel,#16181c)] border border-[var(--st-border,#2a2d34)] border-l-2 ${getToneAccentClass(
                notif.tone
              )} shadow-xl px-3 py-2.5 flex items-start gap-2.5 cursor-pointer hover:bg-[var(--st-bg-elevated,#1d2026)] transition-colors ${
                notif.exiting ? 'st-toast-exit' : 'st-toast-enter'
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {notif.tone === 'error' ? (
                  <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
                ) : notif.tone === 'success' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  getJobKindIcon(notif.kind)
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className="text-[11.5px] font-semibold text-[var(--st-text-primary,#f5f5f5)] leading-snug truncate">
                    {notif.title}
                  </div>
                  {notif.projectName && (
                    <span
                      data-testid="hover-notification-project-badge"
                      title={notif.projectName}
                      className="px-1.5 py-0.5 rounded text-[9.5px] font-medium bg-neutral-800/90 border border-[var(--st-border,#2a2d34)] text-[var(--st-text-secondary,#d4d4d4)] truncate max-w-[96px] shrink-0"
                    >
                      {notif.projectName}
                    </span>
                  )}
                </div>
                {notif.message && (
                  <div className="text-[10.5px] text-[var(--st-text-muted,#a3a3a3)] leading-snug break-words">
                    {notif.message}
                  </div>
                )}
                {(notif.exportedFilePath || notif.outputDir || notif.actionLabel) && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {notif.exportedFilePath && (
                      <button
                        type="button"
                        data-testid="hover-notification-show-file-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          void tryRevealFileInExplorer(notif.exportedFilePath!, notif.outputDir);
                        }}
                        className="h-5 px-1.5 rounded bg-[var(--st-bg-elevated,#22252b)] hover:bg-neutral-700 border border-[var(--st-border,#2f333c)] text-[10px] font-medium text-[var(--st-text-primary,#f5f5f5)] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <FileImage className="w-2.5 h-2.5 text-[var(--st-accent)]" />
                        <span>Show File</span>
                      </button>
                    )}
                    {notif.outputDir && (
                      <button
                        type="button"
                        data-testid="hover-notification-open-folder-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          void tryOpenNativeFolderInExe(notif.outputDir!);
                        }}
                        className="h-5 px-1.5 rounded bg-[var(--st-bg-elevated,#22252b)] hover:bg-neutral-700 border border-[var(--st-border,#2f333c)] text-[10px] font-medium text-[var(--st-text-primary,#f5f5f5)] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <FolderOpen className="w-2.5 h-2.5 text-[var(--st-accent)]" />
                        <span>Open Folder</span>
                      </button>
                    )}
                    {notif.actionLabel && (
                      <span className="text-[10px] font-medium text-[var(--st-accent)]">
                        {notif.actionLabel}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={(e) => {
                  e.stopPropagation();
                  dismissHoverNotification(notif.id);
                }}
                className="h-5 w-5 rounded text-neutral-500 hover:text-white hover:bg-neutral-800 inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
