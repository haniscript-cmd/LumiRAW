export type BackgroundJobKind =
  | 'contact-sheet'
  | 'export'
  | 'raw-convert'
  | 'preview-extract';

export type BackgroundJobStatus = 'running' | 'completed' | 'cancelled' | 'error';

export type JobTargetWorkspace = 'catalog' | 'contact-sheet' | 'export-organize';

export interface BackgroundJob {
  id: string;
  kind: BackgroundJobKind;
  title: string;
  subtitle?: string;
  status: BackgroundJobStatus;
  done: number;
  total: number;
  currentFile?: string;
  errorCount?: number;
  writtenCount?: number;
  movedCount?: number;
  savedToDisk?: boolean;
  savedPathLabel?: string;
  savedFolderPath?: string;
  exportedSubfolders?: string[];
  outputDir?: string;
  targetWorkspace?: JobTargetWorkspace;
  targetProjectId?: string;
  projectName?: string;
  exportedFilePath?: string;
  message?: string;
  startedAt: number;
  finishedAt?: number;
  cancellable: boolean;
}

export type HoverNotificationTone = 'info' | 'success' | 'warning' | 'error';

export interface HoverNotification {
  id: string;
  title: string;
  message?: string;
  tone: HoverNotificationTone;
  kind?: BackgroundJobKind | 'editor-launch';
  createdAt: number;
  durationMs: number;
  outputDir?: string;
  exportedFilePath?: string;
  targetWorkspace?: JobTargetWorkspace;
  targetProjectId?: string;
  projectName?: string;
  actionLabel?: string;
  jobId?: string;
  exiting?: boolean;
}

export interface BackgroundJobsSnapshot {
  jobs: BackgroundJob[];
  notifications: HoverNotification[];
  activeCount: number;
  runningByKind: Record<BackgroundJobKind, BackgroundJob | null>;
  latestByKind: Record<BackgroundJobKind, BackgroundJob | null>;
}

const MAX_RECENT_JOBS = 18;
const MAX_HOVER_NOTIFICATIONS = 4;

let jobSeq = 1;
let notifSeq = 1;

let jobsList: BackgroundJob[] = [];
let notificationsList: HoverNotification[] = [];
const listeners = new Set<() => void>();
const cancelHandlers = new Map<string, () => void>();
const openHandlers = new Map<string, () => void>();
const notifActionHandlers = new Map<string, () => void>();
const notifTimers = new Map<string, ReturnType<typeof setTimeout>>();
const notifExitTimers = new Map<string, ReturnType<typeof setTimeout>>();
export const HOVER_NOTIFICATION_EXIT_MS = 180;

let cachedSnapshot: BackgroundJobsSnapshot = buildSnapshot();

function buildSnapshot(): BackgroundJobsSnapshot {
  const runningByKind: Record<BackgroundJobKind, BackgroundJob | null> = {
    'contact-sheet': null,
    export: null,
    'raw-convert': null,
    'preview-extract': null,
  };
  const latestByKind: Record<BackgroundJobKind, BackgroundJob | null> = {
    'contact-sheet': null,
    export: null,
    'raw-convert': null,
    'preview-extract': null,
  };
  let activeCount = 0;

  for (const job of jobsList) {
    if (!latestByKind[job.kind]) {
      latestByKind[job.kind] = job;
    }
    if (job.status === 'running') {
      activeCount++;
      if (!runningByKind[job.kind]) {
        runningByKind[job.kind] = job;
      }
    }
  }

  return {
    jobs: jobsList,
    notifications: notificationsList,
    activeCount,
    runningByKind,
    latestByKind,
  };
}

function emit(): void {
  cachedSnapshot = buildSnapshot();
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeBackgroundJobs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getBackgroundJobsSnapshot(): BackgroundJobsSnapshot {
  return cachedSnapshot;
}

export function getLatestJobByKind(kind: BackgroundJobKind): BackgroundJob | null {
  return cachedSnapshot.latestByKind[kind];
}

export function getRunningJobByKind(kind: BackgroundJobKind): BackgroundJob | null {
  return cachedSnapshot.runningByKind[kind];
}

export interface CreateBackgroundJobInput {
  id?: string;
  kind: BackgroundJobKind;
  title: string;
  subtitle?: string;
  total: number;
  done?: number;
  currentFile?: string;
  outputDir?: string;
  exportedFilePath?: string;
  savedToDisk?: boolean;
  savedPathLabel?: string;
  savedFolderPath?: string;
  targetWorkspace?: JobTargetWorkspace;
  targetProjectId?: string;
  projectName?: string;
  cancellable?: boolean;
  onCancel?: () => void;
  onOpen?: () => void;
}

export function createBackgroundJob(input: CreateBackgroundJobInput): BackgroundJob {
  const id = input.id || `job_${input.kind}_${Date.now()}_${jobSeq++}`;
  const job: BackgroundJob = {
    id,
    kind: input.kind,
    title: input.title,
    subtitle: input.subtitle,
    status: 'running',
    done: Math.max(0, input.done ?? 0),
    total: Math.max(0, input.total),
    currentFile: input.currentFile,
    errorCount: 0,
    writtenCount: 0,
    movedCount: 0,
    savedToDisk: input.savedToDisk,
    savedPathLabel: input.savedPathLabel,
    savedFolderPath: input.savedFolderPath,
    outputDir: input.outputDir,
    exportedFilePath: input.exportedFilePath,
    targetWorkspace: input.targetWorkspace,
    targetProjectId: input.targetProjectId,
    projectName: input.projectName,
    startedAt: Date.now(),
    cancellable: Boolean(input.cancellable ?? Boolean(input.onCancel)),
  };

  if (input.onCancel) cancelHandlers.set(id, input.onCancel);
  if (input.onOpen) openHandlers.set(id, input.onOpen);

  jobsList = [job, ...jobsList.filter((j) => j.id !== id)];
  pruneJobsList();
  emit();
  return job;
}

function pruneJobsList(): void {
  if (jobsList.length <= MAX_RECENT_JOBS) return;
  const active = jobsList.filter((j) => j.status === 'running');
  const finished = jobsList.filter((j) => j.status !== 'running');
  const keepFinished = Math.max(0, MAX_RECENT_JOBS - active.length);
  const dropped = finished.slice(keepFinished);
  for (const d of dropped) {
    cancelHandlers.delete(d.id);
    openHandlers.delete(d.id);
  }
  jobsList = [...active, ...finished.slice(0, keepFinished)];
}

export function updateBackgroundJob(
  id: string,
  patch: Partial<
    Pick<
      BackgroundJob,
      | 'title'
      | 'subtitle'
      | 'done'
      | 'total'
      | 'currentFile'
      | 'errorCount'
      | 'writtenCount'
      | 'movedCount'
      | 'savedToDisk'
      | 'savedPathLabel'
      | 'savedFolderPath'
      | 'exportedSubfolders'
      | 'outputDir'
      | 'exportedFilePath'
      | 'projectName'
      | 'message'
    >
  >
): void {
  let changed = false;
  jobsList = jobsList.map((job) => {
    if (job.id !== id) return job;
    changed = true;
    return {
      ...job,
      ...patch,
      done: patch.done !== undefined ? Math.max(0, patch.done) : job.done,
      total: patch.total !== undefined ? Math.max(0, patch.total) : job.total,
    };
  });
  if (changed) emit();
}

export function completeBackgroundJob(
  id: string,
  patch?: Partial<BackgroundJob>
): BackgroundJob | null {
  let result: BackgroundJob | null = null;
  jobsList = jobsList.map((job) => {
    if (job.id !== id) return job;
    const status: BackgroundJobStatus = patch?.status || 'completed';
    result = {
      ...job,
      ...patch,
      status,
      done: patch?.done !== undefined ? patch.done : status === 'completed' ? Math.max(job.done, job.total) : job.done,
      finishedAt: Date.now(),
      cancellable: false,
      currentFile: undefined,
    };
    return result;
  });
  cancelHandlers.delete(id);
  if (result) emit();
  return result;
}

export function cancelBackgroundJob(id: string): boolean {
  const job = jobsList.find((j) => j.id === id);
  if (!job || job.status !== 'running') return false;
  const handler = cancelHandlers.get(id);
  cancelHandlers.delete(id);
  if (handler) {
    try {
      handler();
    } catch {
      // Ignore cancel handler errors
    }
  }
  jobsList = jobsList.map((j) =>
    j.id === id
      ? {
          ...j,
          status: 'cancelled',
          cancellable: false,
          finishedAt: Date.now(),
          currentFile: undefined,
          message: j.message || `Cancelled after ${j.done} / ${j.total}`,
        }
      : j
  );
  emit();
  return true;
}

export function failBackgroundJob(id: string, message: string, patch?: Partial<BackgroundJob>): void {
  completeBackgroundJob(id, {
    ...patch,
    status: 'error',
    message,
  });
}

export function openBackgroundJobTarget(id: string): BackgroundJob | null {
  const job = jobsList.find((j) => j.id === id) || null;
  const handler = openHandlers.get(id);
  if (handler) {
    try {
      handler();
    } catch {
      // Ignore navigation handler errors
    }
  }
  return job;
}

export function dismissBackgroundJob(id: string): void {
  const target = jobsList.find((j) => j.id === id);
  if (!target || target.status === 'running') return;
  cancelHandlers.delete(id);
  openHandlers.delete(id);
  jobsList = jobsList.filter((j) => j.id !== id);
  emit();
}

export function clearFinishedBackgroundJobs(): void {
  const kept: BackgroundJob[] = [];
  for (const job of jobsList) {
    if (job.status === 'running') {
      kept.push(job);
    } else {
      cancelHandlers.delete(job.id);
      openHandlers.delete(job.id);
    }
  }
  if (kept.length !== jobsList.length) {
    jobsList = kept;
    emit();
  }
}

export interface PushHoverNotificationInput {
  id?: string;
  title: string;
  message?: string;
  tone?: HoverNotificationTone;
  kind?: BackgroundJobKind | 'editor-launch';
  durationMs?: number;
  outputDir?: string;
  exportedFilePath?: string;
  targetWorkspace?: JobTargetWorkspace;
  targetProjectId?: string;
  projectName?: string;
  actionLabel?: string;
  jobId?: string;
  onAction?: () => void;
}

function clearNotifTimer(id: string): void {
  const existing = notifTimers.get(id);
  if (existing !== undefined) {
    clearTimeout(existing);
    notifTimers.delete(id);
  }
}

function clearNotifExitTimer(id: string): void {
  const existing = notifExitTimers.get(id);
  if (existing !== undefined) {
    clearTimeout(existing);
    notifExitTimers.delete(id);
  }
}

function removeHoverNotificationImmediate(id: string): void {
  clearNotifTimer(id);
  clearNotifExitTimer(id);
  notifActionHandlers.delete(id);
  const next = notificationsList.filter((n) => n.id !== id);
  if (next.length !== notificationsList.length) {
    notificationsList = next;
    emit();
  }
}

export function dismissHoverNotification(id: string, immediate = false): void {
  clearNotifTimer(id);
  if (immediate) {
    removeHoverNotificationImmediate(id);
    return;
  }
  const target = notificationsList.find((n) => n.id === id);
  if (!target) return;
  if (target.exiting) return;

  notifActionHandlers.delete(id);
  notificationsList = notificationsList.map((n) =>
    n.id === id ? { ...n, exiting: true } : n
  );
  emit();

  const exitTimer = setTimeout(() => {
    notifExitTimers.delete(id);
    const next = notificationsList.filter((n) => n.id !== id);
    if (next.length !== notificationsList.length) {
      notificationsList = next;
      emit();
    }
  }, HOVER_NOTIFICATION_EXIT_MS);
  if (typeof (exitTimer as any).unref === 'function') {
    (exitTimer as any).unref();
  }
  notifExitTimers.set(id, exitTimer);
}

export function pushHoverNotification(input: PushHoverNotificationInput): HoverNotification {
  const id = input.id || `notif_${Date.now()}_${notifSeq++}`;
  const durationMs = Math.max(1200, Math.min(20000, input.durationMs ?? 4500));
  const notif: HoverNotification = {
    id,
    title: input.title,
    message: input.message,
    tone: input.tone || 'info',
    kind: input.kind,
    createdAt: Date.now(),
    durationMs,
    outputDir: input.outputDir,
    exportedFilePath: input.exportedFilePath,
    targetWorkspace: input.targetWorkspace,
    targetProjectId: input.targetProjectId,
    projectName: input.projectName,
    actionLabel: input.actionLabel,
    jobId: input.jobId,
    exiting: false,
  };

  clearNotifTimer(id);
  clearNotifExitTimer(id);
  if (input.onAction) {
    notifActionHandlers.set(id, input.onAction);
  } else {
    notifActionHandlers.delete(id);
  }

  const deduped = notificationsList.filter((n) => n.id !== id);
  const next = [notif, ...deduped];
  if (next.length > MAX_HOVER_NOTIFICATIONS) {
    const evicted = next.slice(MAX_HOVER_NOTIFICATIONS);
    for (const e of evicted) {
      clearNotifTimer(e.id);
      clearNotifExitTimer(e.id);
      notifActionHandlers.delete(e.id);
    }
  }
  notificationsList = next.slice(0, MAX_HOVER_NOTIFICATIONS);

  const timer = setTimeout(() => {
    notifTimers.delete(id);
    dismissHoverNotification(id);
  }, durationMs);
  if (typeof (timer as any).unref === 'function') {
    (timer as any).unref();
  }
  notifTimers.set(id, timer);

  emit();
  return notif;
}

export function invokeHoverNotificationAction(id: string): void {
  const handler = notifActionHandlers.get(id);
  if (handler) {
    try {
      handler();
    } catch {
      // Ignore action errors
    }
  }
}

export function formatEditorLaunchToast(
  editorName: string,
  count: number,
  target: 'files' | 'folders' = 'files'
): string {
  const safeName = (editorName || 'External Editor').trim();
  const safeCount = Math.max(0, Math.floor(count));
  if (safeCount <= 0) {
    return `Opening ${safeName}...`;
  }
  const noun =
    target === 'folders'
      ? safeCount === 1
        ? 'folder'
        : 'folders'
      : safeCount === 1
      ? 'file'
      : 'files';
  return `Opening ${safeCount} ${noun} in ${safeName}...`;
}

/**
 * Resets all jobs and notifications (intended for unit tests).
 */
export function __resetBackgroundJobsForTest(): void {
  for (const timer of notifTimers.values()) {
    clearTimeout(timer);
  }
  for (const timer of notifExitTimers.values()) {
    clearTimeout(timer);
  }
  notifTimers.clear();
  notifExitTimers.clear();
  cancelHandlers.clear();
  openHandlers.clear();
  notifActionHandlers.clear();
  jobsList = [];
  notificationsList = [];
  emit();
}
