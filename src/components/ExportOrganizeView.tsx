import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronRight,
  Folder,
  FolderOpen,
  Minus,
  Play,
  Plus,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import type { Category, PhotoAsset, ProjectSource } from '../types/studio';
import {
  buildExportExecutionPlan,
  DEFAULT_EXPORT_ORGANIZE_CONFIG,
  EXPORT_RULE_OPTIONS,
  ExportOrganizeConfig,
  ExportOutputFormat,
  ExportPreviewTreeNode,
  ExportResizePreset,
  ExportRuleField,
  ExportSourceScope,
  loadLastExportDir,
  MovedPhotoPathUpdate,
  RENAME_TOKEN_PILLS,
  resolveRenameStem,
  resolveScopedPhotos,
  saveLastExportDir,
} from '../utils/exportOrganizeEngine';
import {
  getLumiNative,
  isElectronEnvironment,
  tryStartElectronNativeDrag,
} from '../utils/nativeBridge';
import { getSourceRootPath, normalizeRelativePath } from '../utils/pathRehydration';
import {
  getBackgroundJobsSnapshot,
  subscribeBackgroundJobs,
} from '../utils/backgroundJobs';
import {
  cancelActiveExportJob,
  getLastExportResultSummary,
  startPersistentExportJob,
} from '../utils/backgroundJobRunners';

export interface ExportedFileRecord {
  absPath: string;
  relativeFolder: string;
  relativeOutputPath: string;
  outputFilename: string;
  format: 'JPG' | 'RAW';
  size: number;
  lastModified: number;
  sourcePhoto: PhotoAsset;
  kind: 'copy_original' | 'move_original' | 'convert_jpeg';
}

export interface ExportOrganizeCompletionInfo {
  createdFolderNames: string[];
  writtenCount: number;
  movedCount: number;
  errorCount: number;
  destinationDir: string;
  insideProjectSource: ProjectSource | null;
  exportedRecords?: ExportedFileRecord[];
}

interface ExportOrganizeViewProps {
  projectId?: string;
  projectName?: string;
  photos: PhotoAsset[];
  filteredPhotos: PhotoAsset[];
  selectedPhotoIds: Set<string>;
  categories: Category[];
  projectSources: ProjectSource[];
  rememberExportDirectories: boolean;
  initialOutputFormat?: ExportOutputFormat;
  initialScope?: ExportSourceScope;
  initialFolderId?: string;
  initialScopedPhotoIds?: string[] | null;
  onClearScopedPhotoIds?: () => void;
  lastExportDirHandle?: any;
  onRememberExportDirHandle?: (handle: any) => void;
  onMovePathsUpdated?: (updates: MovedPhotoPathUpdate[]) => void;
  onCompleted?: (info: ExportOrganizeCompletionInfo) => void;
  onClose: () => void;
  notifyStatus?: (msg: string) => void;
}

const TreeNodeRow: React.FC<{
  node: ExportPreviewTreeNode;
  depth: number;
  expandedPaths: Set<string>;
  onToggle: (path: string) => void;
  onToggleExclude: (path: string) => void;
}> = ({ node, depth, expandedPaths, onToggle, onToggleExclude }) => {
  const isExpanded = expandedPaths.has(node.path);
  const hasChildren = node.children.length > 0 || node.sampleFiles.length > 0;
  const isExcluded = Boolean(node.excluded);
  return (
    <div className={isExcluded ? 'opacity-50' : ''}>
      <div
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        className="w-full flex items-center gap-1 pr-1.5 rounded-md hover:bg-[var(--st-bg-hover)] transition-colors"
      >
        <button
          type="button"
          onClick={() => hasChildren && onToggle(node.path)}
          className="flex-1 min-w-0 flex items-center gap-1.5 py-1.5 text-left cursor-pointer"
        >
          <ChevronRight
            className={`w-3.5 h-3.5 shrink-0 text-[var(--st-text-muted)] st-chevron ${hasChildren ? 'opacity-100' : 'opacity-0'}`}
            data-open={isExpanded ? 'true' : 'false'}
          />
          <Folder
            className={`w-3.5 h-3.5 shrink-0 ${
              isExcluded ? 'text-[var(--st-text-muted)]' : 'text-[var(--st-accent)]'
            }`}
          />
          <span
            className={`text-xs font-medium truncate flex-1 ${
              isExcluded ? 'text-[var(--st-text-muted)] line-through' : 'text-[var(--st-text)]'
            }`}
          >
            {node.name}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-[var(--st-text-muted)] shrink-0">
            {node.count}
          </span>
        </button>
        <button
          type="button"
          data-testid={`export-folder-toggle-${node.path || 'root'}`}
          title={isExcluded ? `Include ${node.name} in export` : `Exclude ${node.name} from export`}
          aria-label={isExcluded ? `Restore ${node.name}` : `Exclude ${node.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleExclude(node.path);
          }}
          className={`w-5 h-5 shrink-0 rounded border flex items-center justify-center transition-colors cursor-pointer ${
            isExcluded
              ? 'border-[var(--st-accent)]/50 bg-[var(--st-accent)]/15 text-[var(--st-accent)] hover:bg-[var(--st-accent)]/25'
              : 'border-[var(--st-border)] bg-[var(--st-bg-app)] text-[var(--st-text-muted)] hover:text-rose-300 hover:border-rose-500/50'
          }`}
        >
          {isExcluded ? <Plus className="w-3 h-3" /> : <Minus className="w-3 h-3" />}
        </button>
      </div>
      {isExpanded && !isExcluded && (
        <div>
          {node.children.map((child) => (
            <TreeNodeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              expandedPaths={expandedPaths}
              onToggle={onToggle}
              onToggleExclude={onToggleExclude}
            />
          ))}
          {node.sampleFiles.map((sample) => (
            <div
              key={`${node.path}/${sample}`}
              style={{ paddingLeft: `${26 + depth * 14}px` }}
              className="py-0.5 pr-2 text-[11px] font-mono text-[var(--st-text-muted)] truncate"
            >
              {sample}
            </div>
          ))}
          {node.count > node.sampleFiles.length && (
            <div
              style={{ paddingLeft: `${26 + depth * 14}px` }}
              className="py-0.5 pr-2 text-[11px] text-[var(--st-text-muted)] opacity-75"
            >
              +{node.count - node.sampleFiles.length} more file{node.count - node.sampleFiles.length === 1 ? '' : 's'}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const ExportOrganizeView: React.FC<ExportOrganizeViewProps> = ({
  projectId,
  projectName,
  photos,
  filteredPhotos,
  selectedPhotoIds,
  categories,
  projectSources,
  rememberExportDirectories,
  initialOutputFormat,
  initialScope,
  initialFolderId,
  initialScopedPhotoIds,
  onClearScopedPhotoIds,
  lastExportDirHandle,
  onRememberExportDirHandle,
  onMovePathsUpdated,
  onCompleted,
  onClose,
  notifyStatus,
}) => {
  const [config, setConfig] = useState<ExportOrganizeConfig>(() => {
    const rememberedDir = rememberExportDirectories ? loadLastExportDir() : '';
    const defaultScope: ExportSourceScope =
      initialScope ||
      (initialFolderId
        ? 'folder'
        : initialScopedPhotoIds && initialScopedPhotoIds.length > 0
        ? 'selected'
        : 'all');
    return {
      ...DEFAULT_EXPORT_ORGANIZE_CONFIG,
      sourceScope: defaultScope,
      scopeTagId: categories[0]?.id || '',
      scopeFolderId: initialFolderId || projectSources[0]?.id || '',
      destinationDir: rememberedDir,
      outputFormat: initialOutputFormat || 'originals',
    };
  });

  // Sync preset if caller switched directly from a context shortcut
  useEffect(() => {
    if (initialOutputFormat) {
      setConfig((prev) => ({ ...prev, outputFormat: initialOutputFormat }));
    }
  }, [initialOutputFormat]);

  // Sync explicit folder/scope/dragged-selection when navigated via drag or folder context menu
  useEffect(() => {
    if (initialFolderId) {
      setConfig((prev) => ({
        ...prev,
        sourceScope: 'folder',
        scopeFolderId: initialFolderId,
      }));
    } else if (initialScopedPhotoIds && initialScopedPhotoIds.length > 0) {
      setConfig((prev) => ({
        ...prev,
        sourceScope: 'selected',
      }));
    } else if (initialScope) {
      setConfig((prev) => ({
        ...prev,
        sourceScope: initialScope,
      }));
    }
  }, [initialScope, initialFolderId, initialScopedPhotoIds]);

  const projectSourceRootPath = useMemo(() => {
    for (const s of projectSources) {
      if (s.kind !== 'folder') continue;
      const root = getSourceRootPath(s, projectSources);
      if (root) return root;
    }
    return '';
  }, [projectSources]);

  const [browserDirHandle, setBrowserDirHandle] = useState<any>(lastExportDirHandle || null);
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set(['']));
  const jobsSnapshot = useSyncExternalStore(
    subscribeBackgroundJobs,
    getBackgroundJobsSnapshot,
    getBackgroundJobsSnapshot
  );
  const activeExportJob = jobsSnapshot.runningByKind.export;
  const latestExportJob = jobsSnapshot.latestByKind.export;
  const isRunning = Boolean(activeExportJob);
  const progress = activeExportJob
    ? {
        done: activeExportJob.done,
        total: activeExportJob.total,
        currentFile: activeExportJob.currentFile || '',
      }
    : null;
  const lastSummary = getLastExportResultSummary();
  const summary =
    !isRunning && latestExportJob && latestExportJob.status !== 'running'
      ? lastSummary && lastSummary.jobId === latestExportJob.id
        ? {
            written: lastSummary.written,
            moved: lastSummary.moved,
            errors: lastSummary.errors,
            cancelled: lastSummary.cancelled,
            destinationLabel: lastSummary.destinationLabel,
            message: lastSummary.message,
          }
        : {
            written: latestExportJob.writtenCount ?? latestExportJob.done,
            moved: latestExportJob.movedCount ?? 0,
            errors: latestExportJob.errorCount ?? 0,
            cancelled: latestExportJob.status === 'cancelled',
            destinationLabel: latestExportJob.outputDir || latestExportJob.savedPathLabel || 'ZIP download',
            message:
              latestExportJob.message ||
              `Exported ${latestExportJob.writtenCount ?? latestExportJob.done} file(s).`,
          }
      : null;

  const effectiveSelectedSet = useMemo(() => {
    if (initialScopedPhotoIds && initialScopedPhotoIds.length > 0) {
      return new Set(initialScopedPhotoIds);
    }
    return selectedPhotoIds;
  }, [initialScopedPhotoIds, selectedPhotoIds]);

  const scopedPhotos = useMemo(
    () =>
      resolveScopedPhotos(
        config.sourceScope,
        photos,
        effectiveSelectedSet,
        filteredPhotos,
        config.scopeTagId,
        config.scopeFolderId,
        projectSources
      ),
    [
      config.sourceScope,
      photos,
      effectiveSelectedSet,
      filteredPhotos,
      config.scopeTagId,
      config.scopeFolderId,
      projectSources,
    ]
  );

  const plan = useMemo(
    () => buildExportExecutionPlan(scopedPhotos, categories, projectSources, config),
    [scopedPhotos, categories, projectSources, config]
  );

  // Auto-expand top-level folders whenever tree structure changes
  useEffect(() => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      for (const n of plan.tree.slice(0, 6)) {
        next.add(n.path);
      }
      return next;
    });
  }, [plan.tree]);

  const showJpegSettings = config.outputFormat === 'jpeg' || config.outputFormat === 'raw_plus_jpeg';
  const showFileAction = config.outputFormat === 'originals' || config.outputFormat === 'raw_plus_jpeg';
  const hasTagRule = config.orgMode === 'rules' && config.ruleLevels.includes('tag');

  const sampleRenamePreview = useMemo(() => {
    const samplePhoto = scopedPhotos[0] || photos[0];
    if (!samplePhoto) return 'Selects_001.jpg';
    const firstCat = samplePhoto.categoryIds
      .map((id) => categories.find((c) => c.id === id))
      .find(Boolean);
    const catName = firstCat?.name || config.untaggedFolderName || 'Untagged';
    const ext = config.outputFormat === 'originals'
      ? (samplePhoto.displayFilename.split('.').pop() || 'NEF')
      : 'jpg';
    const stem = resolveRenameStem(
      config.renamePattern,
      samplePhoto,
      catName,
      config.sequenceStart || 1,
      samplePhoto.basename || 'DSC_0001'
    );
    return `${stem}.${ext}`;
  }, [scopedPhotos, photos, categories, config.outputFormat, config.renamePattern, config.sequenceStart, config.untaggedFolderName]);

  const handleToggleRuleLevel = useCallback((field: ExportRuleField) => {
    setConfig((prev) => {
      const exists = prev.ruleLevels.includes(field);
      if (exists) {
        const next = prev.ruleLevels.filter((f) => f !== field);
        return { ...prev, ruleLevels: next };
      }
      return { ...prev, ruleLevels: [...prev.ruleLevels, field] };
    });
  }, []);

  const handleBrowseDestination = useCallback(async () => {
    const native = getLumiNative();
    if (native?.fs?.pickDirectory) {
      const picked = await native.fs.pickDirectory(
        config.destinationDir || projectSourceRootPath || undefined
      );
      if (picked) {
        setConfig((prev) => ({ ...prev, destinationDir: picked }));
        if (rememberExportDirectories) saveLastExportDir(picked);
      }
      return;
    }
    const win = window as any;
    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const pickedHandle = await win.showDirectoryPicker({ mode: 'readwrite' });
        if (pickedHandle) {
          setBrowserDirHandle(pickedHandle);
          onRememberExportDirHandle?.(pickedHandle);
          setConfig((prev) => ({ ...prev, destinationDir: pickedHandle.name || 'Selected Folder' }));
        }
      } catch {
        // User cancelled
      }
      return;
    }
    notifyStatus?.('In browser mode, leaving Destination blank exports a downloadable ZIP archive.');
  }, [config.destinationDir, projectSourceRootPath, rememberExportDirectories, onRememberExportDirHandle, notifyStatus]);

  const handleToggleTreeNode = useCallback((path: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const handleToggleExcludeFolder = useCallback((folderPath: string) => {
    const clean = normalizeRelativePath(folderPath);
    setConfig((prev) => {
      const current = prev.excludedFolders || [];
      const exists = current.some((p) => p.toLowerCase() === clean.toLowerCase());
      return {
        ...prev,
        excludedFolders: exists
          ? current.filter((p) => p.toLowerCase() !== clean.toLowerCase())
          : [...current, clean],
      };
    });
  }, []);

  const handleInsertToken = useCallback((token: string) => {
    setConfig((prev) => ({
      ...prev,
      renameMode: 'pattern',
      renamePattern: prev.renamePattern ? `${prev.renamePattern}${token}` : token,
    }));
  }, []);

  const handleCancelRun = useCallback(() => {
    cancelActiveExportJob();
  }, []);

  const handleRunExport = useCallback(async () => {
    if (isRunning || plan.totalFiles === 0) return;
    const native = getLumiNative();

    let destDir = config.destinationDir.trim();
    if (native && !destDir) {
      const picked = await native.fs.pickDirectory(projectSourceRootPath || undefined);
      if (!picked) return;
      destDir = picked;
      setConfig((prev) => ({ ...prev, destinationDir: picked }));
      if (rememberExportDirectories) saveLastExportDir(picked);
    }

    startPersistentExportJob({
      projectId,
      projectName,
      plan,
      config,
      destDir,
      projectSources,
      browserDirHandle,
      rememberExportDirectories,
      onMovePathsUpdated,
      onCompleted,
      notifyStatus,
    });
  }, [
    isRunning,
    projectId,
    projectName,
    plan,
    config,
    projectSources,
    projectSourceRootPath,
    browserDirHandle,
    rememberExportDirectories,
    onMovePathsUpdated,
    onCompleted,
    notifyStatus,
  ]);

  const selectedFolderSource = useMemo(
    () => projectSources.find((s) => s.id === config.scopeFolderId) || null,
    [projectSources, config.scopeFolderId]
  );

  const selectedTagCategory = useMemo(
    () => categories.find((c) => c.id === config.scopeTagId) || null,
    [categories, config.scopeTagId]
  );

  const summaryScopeLabel = useMemo(() => {
    if (config.sourceScope === 'selected') return `Selected Photos (${scopedPhotos.length})`;
    if (config.sourceScope === 'filtered') return `Filtered View (${scopedPhotos.length})`;
    if (config.sourceScope === 'tag') return `Tag: ${selectedTagCategory?.name || 'None'} (${scopedPhotos.length})`;
    if (config.sourceScope === 'folder') {
      if (selectedFolderSource?.kind === 'virtual') {
        return `Virtual Folder: ${selectedFolderSource.name} (${scopedPhotos.length})`;
      }
      return `Folder: ${selectedFolderSource?.name || 'None'} (${scopedPhotos.length})`;
    }
    return `All Project Photos (${scopedPhotos.length})`;
  }, [config.sourceScope, scopedPhotos.length, selectedTagCategory, selectedFolderSource]);

  const summaryModeLabel = useMemo(() => {
    if (config.outputFormat === 'jpeg') return `JPEG ${config.jpegQuality}%`;
    if (config.outputFormat === 'raw_plus_jpeg') {
      return `RAW + JPEG ${config.jpegQuality}% · ${config.fileAction === 'move' ? 'Move' : 'Copy'}`;
    }
    return `Originals · ${config.fileAction === 'move' ? 'Move' : 'Copy'}`;
  }, [config.outputFormat, config.jpegQuality, config.fileAction]);

  const summaryStructureLabel = useMemo(() => {
    if (config.orgMode === 'flat') return 'Flat (Single Folder)';
    if (config.orgMode === 'mirror') return 'Mirror Project Folders';
    if (config.ruleLevels.length === 0) return 'Flat (No Rules)';
    return `By ${config.ruleLevels
      .map((lvl) => EXPORT_RULE_OPTIONS.find((r) => r.id === lvl)?.shortLabel || lvl)
      .join(' / ')}`;
  }, [config.orgMode, config.ruleLevels]);

  const isElectron = Boolean(getLumiNative());

  const summaryDestinationLabel = useMemo(() => {
    const clean = config.destinationDir.trim();
    if (clean) return clean;
    if (browserDirHandle?.name) return browserDirHandle.name;
    return isElectron ? 'Prompt on export' : 'ZIP download';
  }, [config.destinationDir, browserDirHandle, isElectron]);

  const scopeOptions: Array<{ id: ExportSourceScope; label: string; count?: number }> = [
    { id: 'all', label: 'All Project Photos', count: photos.length },
    { id: 'selected', label: 'Selected Photos', count: effectiveSelectedSet.size },
    { id: 'filtered', label: 'Current Filtered View', count: filteredPhotos.length },
    { id: 'tag', label: 'Specific Tag / Person' },
    {
      id: 'folder',
      label:
        config.sourceScope === 'folder' && selectedFolderSource?.kind === 'virtual'
          ? 'Virtual Folder'
          : 'Specific Folder',
    },
  ];

  return (
    <div
      data-testid="export-organize-workspace"
      className="flex-1 min-h-0 flex flex-col bg-[var(--st-bg-app)] text-[var(--st-text)] overflow-hidden"
    >
      {/* Clean in-view header */}
      <div className="shrink-0 h-12 px-5 border-b border-[var(--st-border)] bg-[var(--st-bg-panel)] flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="h-7 px-2.5 rounded-md border border-[var(--st-border)] bg-[var(--st-bg-elevated)] hover:bg-[var(--st-bg-hover)] text-xs font-medium text-[var(--st-text-muted)] hover:text-[var(--st-text)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Catalog
          </button>
          <div className="h-4 w-px bg-[var(--st-border)] shrink-0" />
          <h1 className="text-sm font-semibold tracking-tight text-[var(--st-text)] whitespace-nowrap">
            Export &amp; Organize
          </h1>
          <span className="text-xs text-[var(--st-text-muted)] tabular-nums truncate">
            {scopedPhotos.length} photo{scopedPhotos.length === 1 ? '' : 's'} · {plan.totalFiles} output file{plan.totalFiles === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      {/* Main centered two-column split with balanced desktop proportions */}
      <div className="flex-1 min-h-0 flex justify-center overflow-hidden">
        <div className="w-full max-w-[1280px] mx-auto min-h-0 flex-1 grid grid-cols-1 lg:grid-cols-[minmax(0,720px)_minmax(320px,1fr)] overflow-hidden">
        {/* LEFT COLUMN: Scrollable Configuration Cards */}
        <div className="min-h-0 w-full max-w-[720px] justify-self-end overflow-y-auto px-5 py-4 space-y-3">
          {/* Card 1: Source & Destination */}
          <section className="rounded-xl border border-[var(--st-border)] bg-[var(--st-bg-panel)] p-4 space-y-3">
            <header className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--st-text-muted)]">
                Source &amp; Destination
              </h2>
              {initialScopedPhotoIds && initialScopedPhotoIds.length > 0 && (
                <div
                  data-testid="export-dragged-scope-badge"
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-[11px] font-medium text-emerald-200"
                >
                  <span>Dragged Selection ({initialScopedPhotoIds.length})</span>
                  {onClearScopedPhotoIds && (
                    <button
                      type="button"
                      data-testid="export-clear-dragged-scope-btn"
                      onClick={() => {
                        onClearScopedPhotoIds();
                        setConfig((prev) => ({ ...prev, sourceScope: 'all' }));
                      }}
                      className="text-emerald-300 hover:text-white inline-flex items-center cursor-pointer"
                      title="Clear dragged selection and return to All Project Photos"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}
            </header>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[var(--st-text)]">Source Scope</span>
                <select
                  value={config.sourceScope}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      sourceScope: e.target.value as ExportSourceScope,
                    }))
                  }
                  className="w-full h-9 px-3 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-app)] text-xs text-[var(--st-text)] focus:outline-none focus:border-[var(--st-accent)]"
                >
                  {scopeOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.count !== undefined ? `${opt.label} (${opt.count})` : opt.label}
                    </option>
                  ))}
                </select>
              </label>

              {config.sourceScope === 'tag' && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-[var(--st-text)]">Tag / Person</span>
                  <select
                    value={config.scopeTagId}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, scopeTagId: e.target.value }))
                    }
                    className="w-full h-9 px-3 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-app)] text-xs text-[var(--st-text)] focus:outline-none focus:border-[var(--st-accent)]"
                  >
                    <option value="">Choose a tag…</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {config.sourceScope === 'folder' && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-[var(--st-text)]">Folder</span>
                  <select
                    value={config.scopeFolderId}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, scopeFolderId: e.target.value }))
                    }
                    className="w-full h-9 px-3 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-app)] text-xs text-[var(--st-text)] focus:outline-none focus:border-[var(--st-accent)]"
                  >
                    <option value="">Choose a folder…</option>
                    {projectSources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.kind === 'virtual'
                          ? `Virtual Folder: ${s.relativePath || s.name}`
                          : s.relativePath || s.name}{' '}
                        ({s.photoCount})
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--st-text)] block">
                Destination Folder
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={config.destinationDir}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, destinationDir: e.target.value }))
                  }
                  placeholder={isElectron ? 'Choose output directory on disk…' : 'Pick a folder or leave blank for ZIP'}
                  className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-app)] text-xs font-mono text-[var(--st-text)] placeholder:text-[var(--st-text-muted)] focus:outline-none focus:border-[var(--st-accent)]"
                />
                <button
                  type="button"
                  onClick={handleBrowseDestination}
                  className="h-9 px-3.5 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-elevated)] hover:bg-[var(--st-bg-hover)] text-xs font-medium text-[var(--st-text)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Browse
                </button>
              </div>
            </div>
          </section>

          {/* Card 2: Output Format & File Action */}
          <section className="rounded-xl border border-[var(--st-border)] bg-[var(--st-bg-panel)] p-4 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--st-text-muted)]">
              Output Format &amp; File Action
            </h2>

            <div
              role="radiogroup"
              aria-label="Output format"
              className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--st-bg-app)] border border-[var(--st-border)]"
            >
              {(
                [
                  { id: 'originals', label: 'Originals Only' },
                  { id: 'jpeg', label: 'Convert to JPEG' },
                  { id: 'raw_plus_jpeg', label: 'RAW + JPEG' },
                ] as const
              ).map((opt) => {
                const active = config.outputFormat === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`output-format-${opt.id}`}
                    onClick={() => setConfig((prev) => ({ ...prev, outputFormat: opt.id }))}
                    className={`h-8 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[var(--st-bg-elevated)] text-[var(--st-text)] border border-[var(--st-border)] shadow-sm'
                        : 'text-[var(--st-text-muted)] hover:text-[var(--st-text)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {showFileAction && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs font-medium text-[var(--st-text)]">Original Files</span>
                  <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[var(--st-bg-app)] border border-[var(--st-border)]">
                    {(['copy', 'move'] as const).map((action) => (
                      <button
                        key={action}
                        type="button"
                        onClick={() => setConfig((prev) => ({ ...prev, fileAction: action }))}
                        className={`h-7 px-3 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer ${
                          config.fileAction === action
                            ? action === 'move'
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                              : 'bg-[var(--st-bg-elevated)] text-[var(--st-text)] border border-[var(--st-border)]'
                            : 'text-[var(--st-text-muted)] hover:text-[var(--st-text)]'
                        }`}
                      >
                        {action}
                      </button>
                    ))}
                  </div>
                </div>

                {config.fileAction === 'move' && (
                  <div className="flex items-start gap-2 px-3 py-2 rounded-lg border border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-200/90">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                    <span>
                      Move relocates original files on disk and immediately updates their catalog paths. Extra copies for multi-tag folders are always safely copied.
                    </span>
                  </div>
                )}
              </div>
            )}

            {config.outputFormat === 'raw_plus_jpeg' && (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <span className="text-xs font-medium text-[var(--st-text)]">JPEG Placement</span>
                <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[var(--st-bg-app)] border border-[var(--st-border)]">
                  <button
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, jpegPlacement: 'alongside' }))}
                    className={`h-7 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      config.jpegPlacement === 'alongside'
                        ? 'bg-[var(--st-bg-elevated)] text-[var(--st-text)] border border-[var(--st-border)]'
                        : 'text-[var(--st-text-muted)] hover:text-[var(--st-text)]'
                    }`}
                  >
                    Alongside originals
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, jpegPlacement: 'subfolder' }))}
                    className={`h-7 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      config.jpegPlacement === 'subfolder'
                        ? 'bg-[var(--st-bg-elevated)] text-[var(--st-text)] border border-[var(--st-border)]'
                        : 'text-[var(--st-text-muted)] hover:text-[var(--st-text)]'
                    }`}
                  >
                    In /JPEG subfolder
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Card 3: Folder Organization */}
          <section className="rounded-xl border border-[var(--st-border)] bg-[var(--st-bg-panel)] p-4 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--st-text-muted)]">
              Folder Organization
            </h2>

            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--st-bg-app)] border border-[var(--st-border)]">
              {(
                [
                  { id: 'flat', label: 'Flat (Single Folder)' },
                  { id: 'rules', label: 'By Category / Rules' },
                  { id: 'mirror', label: 'Mirror Project Folders' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setConfig((prev) => ({ ...prev, orgMode: opt.id }))}
                  className={`h-8 px-2 rounded-md text-xs font-medium transition-colors cursor-pointer truncate ${
                    config.orgMode === opt.id
                      ? 'bg-[var(--st-bg-elevated)] text-[var(--st-text)] border border-[var(--st-border)] shadow-sm'
                      : 'text-[var(--st-text-muted)] hover:text-[var(--st-text)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {config.orgMode === 'rules' && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <span className="text-xs text-[var(--st-text-muted)]">
                    Click rules in order to build nested subfolders
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {EXPORT_RULE_OPTIONS.map((rule) => {
                      const idx = config.ruleLevels.indexOf(rule.id);
                      const active = idx >= 0;
                      return (
                        <button
                          key={rule.id}
                          type="button"
                          onClick={() => handleToggleRuleLevel(rule.id)}
                          className={`h-7 px-2.5 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                            active
                              ? 'border-[var(--st-accent)] bg-[var(--st-accent)]/15 text-[var(--st-text)]'
                              : 'border-[var(--st-border)] bg-[var(--st-bg-app)] text-[var(--st-text-muted)] hover:text-[var(--st-text)]'
                          }`}
                        >
                          {active && (
                            <span className="font-mono text-[10px] text-[var(--st-accent)]">
                              {idx + 1}
                            </span>
                          )}
                          <span>{rule.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {config.ruleLevels.length > 0 && (
                  <div className="px-3 py-2 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-app)] text-[11px] font-mono text-[var(--st-text-muted)]">
                    Path pattern:{' '}
                    <span className="text-[var(--st-text)]">
                      {config.ruleLevels
                        .map((lvl) => {
                          const found = EXPORT_RULE_OPTIONS.find((r) => r.id === lvl);
                          return `{${found?.shortLabel || lvl}}`;
                        })
                        .join('/')}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                  {hasTagRule && (
                    <div className="space-y-1.5">
                      <div className="h-5 flex items-center">
                        <label
                          htmlFor="export-multi-tag-mode"
                          className="text-xs font-medium text-[var(--st-text)]"
                        >
                          Multi-Tag Handling
                        </label>
                      </div>
                      <select
                        id="export-multi-tag-mode"
                        value={config.multiTagMode}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            multiTagMode: e.target.value as 'primary' | 'each',
                          }))
                        }
                        className="w-full h-9 px-3 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-app)] text-xs text-[var(--st-text)] focus:outline-none focus:border-[var(--st-accent)]"
                      >
                        <option value="primary">Use Primary / First Tag</option>
                        <option value="each">Copy into Each Matching Tag Folder</option>
                      </select>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="h-5 flex items-center justify-between gap-2">
                      <label
                        htmlFor="export-untagged-folder-name"
                        className="text-xs font-medium text-[var(--st-text)]"
                      >
                        Untagged Photos
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-[11px] leading-none text-[var(--st-text-muted)] cursor-pointer select-none whitespace-nowrap">
                        <input
                          type="checkbox"
                          data-testid="export-include-untagged-toggle"
                          checked={config.includeUntagged}
                          onChange={(e) =>
                            setConfig((prev) => ({ ...prev, includeUntagged: e.target.checked }))
                          }
                          className="w-3.5 h-3.5 m-0 accent-[var(--st-accent)] rounded cursor-pointer shrink-0"
                        />
                        <span>Include</span>
                      </label>
                    </div>

                    {config.includeUntagged && !config.untaggedInRoot ? (
                      <input
                        id="export-untagged-folder-name"
                        type="text"
                        value={config.untaggedFolderName}
                        onChange={(e) =>
                          setConfig((prev) => ({ ...prev, untaggedFolderName: e.target.value }))
                        }
                        placeholder="Untagged"
                        className="w-full h-9 px-3 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-app)] text-xs text-[var(--st-text)] focus:outline-none focus:border-[var(--st-accent)]"
                      />
                    ) : (
                      <div
                        className="w-full h-9 px-3 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-app)]/60 flex items-center text-xs text-[var(--st-text-muted)] select-none"
                      >
                        {!config.includeUntagged
                          ? 'Skipped during export'
                          : 'Saved in project root (no subfolder)'}
                      </div>
                    )}

                    {config.includeUntagged && (
                      <div className="h-5 flex items-center justify-end">
                        <label className="inline-flex items-center gap-1.5 text-[11px] leading-none text-[var(--st-text-muted)] cursor-pointer select-none whitespace-nowrap">
                          <input
                            type="checkbox"
                            data-testid="export-untagged-root-toggle"
                            checked={config.untaggedInRoot}
                            onChange={(e) =>
                              setConfig((prev) => ({ ...prev, untaggedInRoot: e.target.checked }))
                            }
                            className="w-3.5 h-3.5 m-0 accent-[var(--st-accent)] rounded cursor-pointer shrink-0"
                          />
                          <span>Save in Project Root</span>
                        </label>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Card 4: File Renaming */}
          <section className="rounded-xl border border-[var(--st-border)] bg-[var(--st-bg-panel)] p-4 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--st-text-muted)]">
              File Renaming
            </h2>

            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--st-bg-app)] border border-[var(--st-border)]">
              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, renameMode: 'keep' }))}
                className={`h-7 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  config.renameMode === 'keep'
                    ? 'bg-[var(--st-bg-elevated)] text-[var(--st-text)] border border-[var(--st-border)]'
                    : 'text-[var(--st-text-muted)] hover:text-[var(--st-text)]'
                }`}
              >
                Keep Original Filename
              </button>
              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, renameMode: 'pattern' }))}
                className={`h-7 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  config.renameMode === 'pattern'
                    ? 'bg-[var(--st-bg-elevated)] text-[var(--st-text)] border border-[var(--st-border)]'
                    : 'text-[var(--st-text-muted)] hover:text-[var(--st-text)]'
                }`}
              >
                Rename by Category / Pattern
              </button>
            </div>

            {config.renameMode === 'pattern' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_110px] gap-3">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[var(--st-text)]">Filename Pattern</span>
                    <input
                      type="text"
                      value={config.renamePattern}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, renamePattern: e.target.value }))
                      }
                      placeholder="{Category}_{Seq:001}"
                      className="w-full h-9 px-3 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-app)] text-xs font-mono text-[var(--st-text)] focus:outline-none focus:border-[var(--st-accent)]"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[var(--st-text)]">Start Seq</span>
                    <input
                      type="number"
                      min={1}
                      value={config.sequenceStart}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          sequenceStart: Math.max(1, parseInt(e.target.value || '1', 10) || 1),
                        }))
                      }
                      className="w-full h-9 px-3 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-app)] text-xs font-mono tabular-nums text-[var(--st-text)] focus:outline-none focus:border-[var(--st-accent)]"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {RENAME_TOKEN_PILLS.map((t) => (
                    <button
                      key={t.token}
                      type="button"
                      onClick={() => handleInsertToken(t.token)}
                      className="h-6 px-2 rounded border border-[var(--st-border)] bg-[var(--st-bg-app)] hover:border-[var(--st-accent)] font-mono text-[11px] text-[var(--st-text-muted)] hover:text-[var(--st-text)] transition-colors cursor-pointer"
                    >
                      {t.token}
                    </button>
                  ))}
                </div>

                <div className="text-[11px] text-[var(--st-text-muted)]">
                  Sample output:{' '}
                  <span className="font-mono text-[var(--st-text)]">{sampleRenamePreview}</span>
                </div>
              </div>
            )}
          </section>

          {/* Card 5: JPEG Encoding Settings (Progressive Disclosure — hidden when Originals Only) */}
          <div
            className={`st-collapse ${showJpegSettings ? '' : 'invisible'}`}
            data-open={showJpegSettings ? 'true' : 'false'}
            aria-hidden={!showJpegSettings}
            data-testid="jpeg-encoding-card"
          >
            <div className="st-collapse-inner">
              <section className="rounded-xl border border-[var(--st-border)] bg-[var(--st-bg-panel)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--st-text-muted)] inline-flex items-center gap-1.5">
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    JPEG Encoding Settings
                  </h2>
                  <span className="font-mono text-xs tabular-nums text-[var(--st-accent)]">
                    {config.jpegQuality}%
                  </span>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--st-text)]">Quality</span>
                    <span className="text-[11px] text-[var(--st-text-muted)] tabular-nums">
                      60% – 100%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={60}
                    max={100}
                    step={1}
                    value={config.jpegQuality}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        jpegQuality: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-[var(--st-accent)] cursor-pointer"
                  />
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-medium text-[var(--st-text)] block">Resize</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'original', label: 'Original Resolution' },
                        { id: '2048', label: '2048px' },
                        { id: '3000', label: '3000px' },
                        { id: '4000', label: '4000px' },
                        { id: 'custom', label: 'Custom' },
                      ] as Array<{ id: ExportResizePreset; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setConfig((prev) => ({ ...prev, resizePreset: opt.id }))}
                        className={`h-7 px-2.5 rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          config.resizePreset === opt.id
                            ? 'border-[var(--st-accent)] bg-[var(--st-accent)]/15 text-[var(--st-text)]'
                            : 'border-[var(--st-border)] bg-[var(--st-bg-app)] text-[var(--st-text-muted)] hover:text-[var(--st-text)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {config.resizePreset === 'custom' && (
                    <label className="flex items-center gap-2 text-xs text-[var(--st-text-muted)] pt-1">
                      <span>Max Long Edge (px)</span>
                      <input
                        type="number"
                        min={200}
                        max={12000}
                        step={100}
                        value={config.customMaxLongEdge}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            customMaxLongEdge: Math.max(200, Math.min(12000, Number(e.target.value) || 3000)),
                          }))
                        }
                        className="w-28 h-8 px-2.5 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-app)] text-xs font-mono tabular-nums text-[var(--st-text)]"
                      />
                    </label>
                  )}
                </div>

                <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
                  <div>
                    <div className="text-xs font-medium text-[var(--st-text)]">Preserve EXIF &amp; Date</div>
                    <div className="text-[11px] text-[var(--st-text-muted)]">
                      Keep camera metadata and original capture timestamps where supported
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.preserveExifAndDate}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        preserveExifAndDate: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 accent-[var(--st-accent)] rounded cursor-pointer"
                  />
                </label>
              </section>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Fixed Live Destination Tree Preview & Execution */}
        <aside className="min-h-0 border-t lg:border-t-0 lg:border-l border-[var(--st-border)] bg-[var(--st-bg-panel)] flex flex-col overflow-hidden">
          <div className="shrink-0 px-4 py-3 border-b border-[var(--st-border)] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--st-text-muted)]">
                Live Output Preview
              </h2>
              <p className="text-[11px] text-[var(--st-text-muted)] tabular-nums mt-0.5">
                {plan.createdFolders.length} folder{plan.createdFolders.length === 1 ? '' : 's'} · {plan.originalOpsCount} original{plan.originalOpsCount === 1 ? '' : 's'} · {plan.convertOpsCount} JPEG{plan.convertOpsCount === 1 ? '' : 's'}
              </p>
            </div>
            <Sparkles className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0 opacity-80" />
          </div>

          <div
            data-testid="export-preview-tree"
            className="flex-1 min-h-0 overflow-y-auto px-2 py-2"
          >
            {plan.tree.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10 text-xs text-[var(--st-text-muted)]">
                <Folder className="w-7 h-7 opacity-40 mb-2" />
                <div>No photos match the current source scope.</div>
                <div className="text-[11px] opacity-75 mt-1">
                  Select photos in the Catalog or switch Source Scope to All Project Photos.
                </div>
              </div>
            ) : (
              plan.tree.map((node) => (
                <TreeNodeRow
                  key={node.path || 'root'}
                  node={node}
                  depth={0}
                  expandedPaths={expandedPaths}
                  onToggle={handleToggleTreeNode}
                  onToggleExclude={handleToggleExcludeFolder}
                />
              ))
            )}
          </div>

          {/* Compact Export Summary Card + Sticky Action Footer */}
          <div className="shrink-0 sticky bottom-0 p-4 border-t border-[var(--st-border)] bg-[var(--st-bg-app)]/85 backdrop-blur-sm space-y-3">
            <div
              data-testid="export-summary-card"
              className="rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-panel)] p-3 space-y-1.5 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--st-text-muted)] shrink-0">Scope</span>
                <span className="font-medium text-[var(--st-text)] truncate text-right">{summaryScopeLabel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--st-text-muted)] shrink-0">Mode</span>
                <span className="font-medium text-[var(--st-text)] truncate text-right">{summaryModeLabel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--st-text-muted)] shrink-0">Structure</span>
                <span className="font-medium text-[var(--st-text)] truncate text-right">{summaryStructureLabel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--st-text-muted)] shrink-0">Destination</span>
                <span className="font-mono text-[var(--st-text)] truncate text-right max-w-[70%]">
                  {summaryDestinationLabel}
                </span>
              </div>
            </div>

            {progress && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-mono text-[var(--st-text)] truncate max-w-[70%]">
                    {progress.currentFile}
                  </span>
                  <span className="font-mono tabular-nums text-[var(--st-text-muted)]">
                    {progress.done} / {progress.total}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--st-border)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--st-accent)] transition-all duration-150"
                    style={{
                      width: `${progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {summary && !progress && (
              <div
                data-testid="export-completion-card"
                className="p-3 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-panel)] text-xs text-[var(--st-text)] space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <Check className="w-4 h-4 shrink-0 text-[var(--st-accent)] mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{summary.message}</div>
                    <div className="text-[11px] font-mono text-[var(--st-text-muted)] truncate mt-0.5">
                      {summary.destinationLabel}
                    </div>
                  </div>
                </div>
                {Boolean(summary.destinationLabel && summary.destinationLabel !== 'ZIP download') && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="export-open-folder-btn"
                      onClick={() => {
                        const native = getLumiNative();
                        const opener = native?.openFolderInExplorer || native?.fs?.openFolderInExplorer;
                        if (opener && summary.destinationLabel) {
                          void opener(summary.destinationLabel);
                        }
                      }}
                      className="h-7 px-2.5 rounded-md border border-[var(--st-border)] bg-[var(--st-bg-elevated)] hover:bg-[var(--st-bg-hover)] text-[11px] font-medium text-[var(--st-text)] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-[var(--st-accent)]" />
                      <span>Open Folder</span>
                    </button>
                    <div
                      data-testid="export-draggable-output-chip"
                      draggable={isElectronEnvironment()}
                      title={
                        isElectronEnvironment()
                          ? 'Drag output folder directly into Telegram, Explorer, or another app'
                          : 'Native drag-out is available in the desktop app'
                      }
                      onDragStart={(e) => {
                        if (summary.destinationLabel && tryStartElectronNativeDrag([summary.destinationLabel])) {
                          e.preventDefault();
                          e.stopPropagation();
                        }
                      }}
                      className="h-7 px-2.5 rounded-md border border-dashed border-[var(--st-accent)]/60 bg-[var(--st-accent)]/10 hover:bg-[var(--st-accent)]/18 text-[11px] font-medium text-[var(--st-text)] inline-flex items-center gap-1.5 cursor-grab active:cursor-grabbing select-none"
                    >
                      <Folder className="w-3 h-3 text-[var(--st-accent)]" />
                      <span className="truncate max-w-[140px]">
                        {summary.destinationLabel.replace(/\\/g, '/').split('/').filter(Boolean).pop() || 'Output'}
                      </span>
                      <span className="font-mono text-[10px] px-1 rounded bg-black/30 text-[var(--st-accent)] tabular-nums">
                        {summary.written}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRunExport}
                disabled={isRunning || plan.totalFiles === 0}
                data-testid="export-organize-run-btn"
                className="flex-1 h-10 px-4 rounded-lg bg-[var(--st-accent)] text-[var(--st-accent-contrast,#0b0c0e)] hover:brightness-105 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                {isRunning
                  ? 'Running…'
                  : config.fileAction === 'move' && showFileAction
                  ? `Move & Export (${plan.totalFiles})`
                  : `Start Export (${plan.totalFiles})`}
              </button>
              {isRunning && (
                <button
                  type="button"
                  onClick={handleCancelRun}
                  className="h-10 px-3.5 rounded-lg border border-[var(--st-border)] bg-[var(--st-bg-elevated)] hover:bg-[var(--st-bg-hover)] text-xs font-medium text-[var(--st-text)] inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Cancel
                </button>
              )}
            </div>
          </div>
        </aside>
        </div>
      </div>
    </div>
  );
};
