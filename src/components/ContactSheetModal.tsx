import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowLeftRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileImage,
  Folder,
  FolderOpen,
  Grid,
  Loader2,
  Move,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  AspectRatioPreset,
  AspectRatioPresetId,
  Category,
  ContactSheetBorderConfig,
  ContactSheetCellCrop,
  ContactSheetLayoutMode,
  ContactSheetPage,
  ContactSheetSlideOverride,
  ContactSheetWatermarkConfig,
  FilenameOverlayStyle,
  FitMode,
  GridPreset,
  GridPresetId,
  PhotoAsset,
  ProjectSource,
  WatermarkPosition,
} from '../types/studio';
import {
  ASPECT_RATIO_PRESETS,
  applyGridPresetToSlideOverride,
  applyJustifiedGlobal,
  applyJustifiedSingleSlide,
  applySmartGridGlobal,
  applySmartGridSingleSlide,
  buildContactSheetPages,
  buildCustomAspectRatioPreset,
  buildCustomGridPreset,
  DEFAULT_EXPORT_RESOLUTION_INDEX,
  EXPORT_RESOLUTION_STEPS,
  extractSelectedCellsToSmartSlide,
  GRID_PRESETS,
  listDirectoryFilenames,
  normalizeShortcutKey,
  removeMultiplePhotosFromSlideOverride,
  removePhotoFromSlideOverride,
  resolveNonCollidingFilename,
  scalePresetToResolution,
  swapPhotosBetweenSlides,
  toggleSlideExportSelection,
} from '../utils/cullingLogic';
import {
  buildSlideCompositeThumbKey,
  canvasToJpegBlob,
  computeContactSheetPreviewRenderSize,
  computeJustifiedSheetCellRects,
  computePhotoAspectList,
  computeSheetCellRects,
  computeTightJustifiedAspectFromAspects,
  DEFAULT_CONTACT_SHEET_BORDER,
  ensurePhotosBaseDimensionsLoaded,
  getCachedFullResTile,
  getCachedPreviewHiResTile,
  getCachedSlideCompositeThumb,
  getContactSheetCellCropKey,
  loadSheetCellFullResTile,
  preloadContactSheetPageTiles,
  renderContactSheetToCanvas,
  renderSlideCompositeThumb,
  resolveBorderCornerRadiusPx,
  resolveBorderGapPx,
  SheetCellRect,
} from '../utils/contactSheetRenderer';
import {
  pickDirectorySafe,
  pickSaveFileSafe,
  tryOpenNativeFolderInExe,
} from '../utils/folderOpener';
import {
  buildLumiMediaUrl,
  getLumiNative,
  isElectronEnvironment,
  tryStartElectronNativeDrag,
} from '../utils/nativeBridge';
import {
  isDestinationInsideProjectSources,
  sanitizeSegment,
} from '../utils/exportOrganizeEngine';
import type { ExportOrganizeCompletionInfo } from './ExportOrganizeView';
import { resolveSourceDiskPath } from '../utils/projectSources';
import {
  clearActiveDraggedPhotoIds,
  decodeDraggedPhotoIds,
  hasPhotoDragPayload,
  isInternalDragActive,
} from '../utils/gridSelectionAndDrag';
import { ContextMenuItem } from './ContextMenu';
import { CURATED_FALLBACK_FONTS, normalizeSystemFontList } from '../utils/fontSystem';
import { listUploadedFonts } from '../utils/fontStorage';
import {
  getBackgroundJobsSnapshot,
  subscribeBackgroundJobs,
} from '../utils/backgroundJobs';
import { startPersistentContactSheetJob } from '../utils/backgroundJobRunners';
import { SlidingIndicator } from './SlidingIndicator';
import {
  MarqueeSelectionBox,
  useContainerMarqueeSelection,
} from './MarqueeSelectionBox';

const WATERMARK_STORAGE_KEY = 'lumiraw_contact_sheet_watermark_v1';
const BORDER_STORAGE_KEY = 'lumiraw_contact_sheet_border_v1';
const BORDER_APPLY_GLOBALLY_STORAGE_KEY = 'lumiraw_contact_sheet_border_global_v1';

const DEFAULT_WATERMARK_CONFIG: ContactSheetWatermarkConfig = {
  enabled: false,
  text: '© LumiRaw Studio',
  outline: true,
  fontFamily: 'Plus Jakarta Sans',
  opacity: 40,
  position: 'tiled',
  sizeScale: 1.0,
};

function loadInitialBorderConfig(): ContactSheetBorderConfig {
  try {
    const raw = localStorage.getItem(BORDER_STORAGE_KEY);
    if (!raw) return DEFAULT_CONTACT_SHEET_BORDER;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return DEFAULT_CONTACT_SHEET_BORDER;
    const thickness = Number(parsed.thickness);
    const cornerRadius = Number(parsed.cornerRadius);
    const color =
      typeof parsed.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(parsed.color.trim())
        ? parsed.color.trim()
        : DEFAULT_CONTACT_SHEET_BORDER.color;
    return {
      enabled: parsed.enabled !== false,
      thickness: Number.isFinite(thickness)
        ? Math.max(1, Math.min(48, Math.round(thickness)))
        : DEFAULT_CONTACT_SHEET_BORDER.thickness,
      color,
      scope: parsed.scope === 'all' ? 'all' : 'cells',
      cornerRadius: Number.isFinite(cornerRadius)
        ? Math.max(0, Math.min(64, Math.round(cornerRadius)))
        : 0,
    };
  } catch {
    return DEFAULT_CONTACT_SHEET_BORDER;
  }
}

function loadInitialApplyBorderGlobally(): boolean {
  try {
    const raw = localStorage.getItem(BORDER_APPLY_GLOBALLY_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

function loadInitialWatermarkConfig(): ContactSheetWatermarkConfig {
  try {
    const raw = localStorage.getItem(WATERMARK_STORAGE_KEY);
    if (!raw) return DEFAULT_WATERMARK_CONFIG;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return DEFAULT_WATERMARK_CONFIG;
    const validPositions: WatermarkPosition[] = [
      'tiled',
      'per-cell-center',
      'center',
      'bottom-right',
    ];
    const rawPos = parsed.position === 'bottom-left' ? 'tiled' : parsed.position;
    return {
      enabled: Boolean(parsed.enabled),
      text: typeof parsed.text === 'string' ? parsed.text : DEFAULT_WATERMARK_CONFIG.text,
      outline: parsed.outline !== false,
      fontFamily:
        typeof parsed.fontFamily === 'string' && parsed.fontFamily.trim()
          ? parsed.fontFamily.trim()
          : DEFAULT_WATERMARK_CONFIG.fontFamily,
      opacity: Math.max(5, Math.min(100, Number(parsed.opacity) || 40)),
      position: validPositions.includes(rawPos) ? rawPos : 'tiled',
      sizeScale: Math.max(0.5, Math.min(2.0, Number(parsed.sizeScale) || 1.0)),
    };
  } catch {
    return DEFAULT_WATERMARK_CONFIG;
  }
}

const WATERMARK_POSITION_OPTIONS: Array<{ id: WatermarkPosition; label: string }> = [
  { id: 'tiled', label: 'Tiled' },
  { id: 'per-cell-center', label: 'Per-Cell Center' },
  { id: 'center', label: 'Center' },
  { id: 'bottom-right', label: 'Bottom-Right' },
];

interface ContactSheetModalProps {
  open: boolean;
  onClose: () => void;
  photos: PhotoAsset[];
  categories: Category[];
  sources?: ProjectSource[];
  selectedCategoryIds: string[];
  dirHandle: any | null;
  cellCrops: Record<string, ContactSheetCellCrop>;
  slideOverrides?: Record<string, ContactSheetSlideOverride>;
  onUpdateSlideOverrides?: React.Dispatch<
    React.SetStateAction<Record<string, ContactSheetSlideOverride>>
  >;
  onUpdateCellCrop: (cropKey: string, crop: ContactSheetCellCrop) => void;
  onResetCellCrops?: (photoIds: string[]) => void;
  onReplaceAllCellCrops?: React.Dispatch<
    React.SetStateAction<Record<string, ContactSheetCellCrop>>
  >;
  onRotatePhoto: (photoId: string, deltaDegrees: 90 | -90) => void;
  leftPanelPercent?: number;
  onResizeLeftPanel?: (deltaPx: number, containerWidth: number) => void;
  onResetLeftPanel?: () => void;
  lastExportDirHandle?: any | null;
  onRememberExportDirHandle?: (handle: any) => void;
  onOpenContextMenu?: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  scopedPhotoIds?: string[] | null;
  onClearScopedPhotoIds?: () => void;
  onDropPhotosToScope?: (photoIds: string[]) => void;
  onSheetsExportedToDisk?: (info: ExportOrganizeCompletionInfo) => void;
  embedded?: boolean;
  projectId?: string;
  projectName?: string;
}

interface ShiftDragSwapState {
  photo: PhotoAsset;
  sourcePage: ContactSheetPage;
  sourcePageIndex: number;
  sourceCellIdx: number;
  clientX: number;
  clientY: number;
  dropTargetCellIdx: number | null;
  hoveredSlideKey?: string | null;
}

interface ContactSheetHistorySnapshot {
  slideOverrides: Record<string, ContactSheetSlideOverride>;
  cellCrops: Record<string, ContactSheetCellCrop>;
  globalAspectId: AspectRatioPresetId;
  globalGridId: GridPresetId;
  globalFitMode: FitMode;
  applyAspectGlobally: boolean;
  applyGridGlobally: boolean;
  customAspectW: number;
  customAspectH: number;
  customGridCols: number;
  customGridRows: number;
  filenameStyle: FilenameOverlayStyle;
  exportResolutionIdx: number;
  rotatedPhotoId?: string;
  reverseRotationDelta?: 90 | -90;
}

const ASPECT_SHORT_LABELS: Record<string, string> = {
  '4:5': '4:5 Portrait',
  '5:4': '5:4 Landscape',
  '1:1': '1:1 Square',
  '16:9': '16:9 Landscape',
  '9:16': '9:16 Vertical',
  'a4': 'A4 Print',
  'A4': 'A4 Print',
};

const AspectWireframeIcon: React.FC<{ width: number; height: number; active?: boolean }> = ({
  width,
  height,
  active,
}) => {
  const ratio = width / Math.max(1, height);
  let w = 14;
  let h = 14;
  if (ratio > 1) {
    w = 15;
    h = Math.max(8, Math.round(15 / ratio));
  } else if (ratio < 1) {
    h = 15;
    w = Math.max(8, Math.round(15 * ratio));
  }
  return (
    <span
      aria-hidden="true"
      className="w-4 h-4 flex items-center justify-center shrink-0"
    >
      <span
        style={{ width: `${w}px`, height: `${h}px` }}
        className={`block rounded-[2px] border transition-colors ${
          active ? 'border-amber-400 bg-amber-500/15' : 'border-neutral-500/80'
        }`}
      />
    </span>
  );
};

const PillSwitch: React.FC<{
  checked: boolean;
  onChange: () => void;
  ariaLabel: string;
  testId?: string;
}> = ({ checked, onChange, ariaLabel, testId }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    data-testid={testId}
    onClick={onChange}
    className={`relative inline-block shrink-0 w-8 h-4 rounded-full border transition-colors cursor-pointer focus:outline-none ${
      checked
        ? 'bg-amber-500 border-amber-500'
        : 'bg-[#0F1012] border-neutral-700 hover:border-neutral-500'
    }`}
  >
    <span
      className={`block absolute left-0 top-[2px] w-2.5 h-2.5 rounded-full transition-transform duration-150 ${
        checked ? 'translate-x-[17px] bg-white shadow-xs' : 'translate-x-[2px] bg-neutral-400'
      }`}
    />
  </button>
);

const SLIDE_ROW_HEIGHT = 60;
const SLIDE_ROW_GAP = 6;
const SLIDE_ROW_STRIDE = SLIDE_ROW_HEIGHT + SLIDE_ROW_GAP;
const SLIDE_LIST_OVERSCAN = 4;

const SlideMiniPreview: React.FC<{
  page: ContactSheetPage;
  fallbackGrid: GridPreset;
}> = React.memo(({ page, fallbackGrid }) => {
  const grid = page.gridPreset || fallbackGrid;
  const cacheKey = useMemo(() => buildSlideCompositeThumbKey(page, grid), [page, grid]);
  const [thumbUrl, setThumbUrl] = useState<string | null>(() =>
    getCachedSlideCompositeThumb(cacheKey)
  );

  useEffect(() => {
    const cached = getCachedSlideCompositeThumb(cacheKey);
    if (cached) {
      setThumbUrl(cached);
      return;
    }
    let cancelled = false;
    renderSlideCompositeThumb(page, grid, cacheKey).then((url) => {
      if (!cancelled && url) {
        setThumbUrl(url);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, page, grid]);

  return (
    <div className="w-11 h-11 rounded-[4px] overflow-hidden bg-black border border-neutral-800/80 shrink-0 flex items-center justify-center">
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt=""
          decoding="async"
          draggable={false}
          className="w-full h-full object-cover block"
        />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${Math.max(1, Math.min(4, grid.cols))}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${Math.max(1, Math.min(4, grid.rows))}, minmax(0, 1fr))`,
          }}
          className="w-full h-full gap-[1px] bg-black"
        >
          {Array.from({
            length:
              Math.max(1, Math.min(4, grid.cols)) * Math.max(1, Math.min(4, grid.rows)),
          }).map((_, i) => (
            <span key={i} className={page.photos[i] ? 'bg-white/15' : 'bg-white/5'} />
          ))}
        </div>
      )}
    </div>
  );
});
SlideMiniPreview.displayName = 'SlideMiniPreview';

const ContactSheetModalImpl: React.FC<ContactSheetModalProps> = ({
  open,
  onClose,
  photos,
  categories,
  sources = [],
  selectedCategoryIds,
  dirHandle,
  cellCrops,
  slideOverrides: externalSlideOverrides,
  onUpdateSlideOverrides,
  onUpdateCellCrop,
  onResetCellCrops,
  onReplaceAllCellCrops,
  onRotatePhoto,
  lastExportDirHandle: rememberedExportDirHandle,
  onRememberExportDirHandle,
  onOpenContextMenu,
  scopedPhotoIds,
  onClearScopedPhotoIds,
  onDropPhotosToScope,
  onSheetsExportedToDisk,
  embedded = false,
  projectId,
  projectName,
}) => {
  const modalBodyRef = useRef<HTMLDivElement>(null);
  const [nativeOpenNotice, setNativeOpenNotice] = useState<string | null>(null);
  const renderSeqRef = useRef(0);

  const [globalAspectId, setGlobalAspectId] = useState<AspectRatioPresetId>('4:5');
  const [customAspectW, setCustomAspectW] = useState<number>(5);
  const [customAspectH, setCustomAspectH] = useState<number>(7);

  const [globalGridId, setGlobalGridId] = useState<GridPresetId>('3x3');
  const [customGridCols, setCustomGridCols] = useState<number>(2);
  const [customGridRows, setCustomGridRows] = useState<number>(4);

  const [globalFitMode, setGlobalFitMode] = useState<FitMode>('cover');
  const [tileAspectVersion, setTileAspectVersion] = useState<number>(0);
  const [renderedOverlayState, setRenderedOverlayState] = useState<{
    slideKey: string;
    canvasW: number;
    canvasH: number;
    rects: SheetCellRect[];
  } | null>(null);
  const renderedOverlayStateRef = useRef<{
    slideKey: string;
    canvasW: number;
    canvasH: number;
    rects: SheetCellRect[];
  } | null>(null);
  renderedOverlayStateRef.current = renderedOverlayState;
  const pendingCropRafRef = useRef<number | null>(null);
  const pendingCropUpdateRef = useRef<{
    cropKey: string;
    crop: ContactSheetCellCrop;
  } | null>(null);
  const scheduleCellCropUpdate = useCallback(
    (cropKey: string, crop: ContactSheetCellCrop) => {
      pendingCropUpdateRef.current = { cropKey, crop };
      if (pendingCropRafRef.current !== null) return;
      pendingCropRafRef.current = window.requestAnimationFrame(() => {
        pendingCropRafRef.current = null;
        const pending = pendingCropUpdateRef.current;
        pendingCropUpdateRef.current = null;
        if (pending) {
          onUpdateCellCrop(pending.cropKey, pending.crop);
        }
      });
    },
    [onUpdateCellCrop]
  );
  useEffect(() => {
    return () => {
      if (pendingCropRafRef.current !== null) {
        window.cancelAnimationFrame(pendingCropRafRef.current);
        pendingCropRafRef.current = null;
      }
    };
  }, []);

  // Independent global-apply toggles for Aspect Ratio & Grid Matrix (default OFF per Phase 5)
  const [applyAspectGlobally, setApplyAspectGlobally] = useState<boolean>(false);
  const [applyGridGlobally, setApplyGridGlobally] = useState<boolean>(false);
  const [localSlideOverrides, setLocalSlideOverrides] = useState<
    Record<string, ContactSheetSlideOverride>
  >({});

  const slideOverrides = externalSlideOverrides || localSlideOverrides;
  const updateSlideOverrides = onUpdateSlideOverrides || setLocalSlideOverrides;

  // Undo / Redo history stacks
  const [undoStack, setUndoStack] = useState<ContactSheetHistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<ContactSheetHistorySnapshot[]>([]);
  const lastWheelSnapshotTimeRef = useRef<number>(0);

  const [showFilenameOnSheet, setShowFilenameOnSheet] = useState(true);
  const [filenameStyle, setFilenameStyle] = useState<FilenameOverlayStyle>('blur');
  const [borderConfig, setBorderConfig] = useState<ContactSheetBorderConfig>(loadInitialBorderConfig);
  const [applyBorderGlobally, setApplyBorderGlobally] = useState<boolean>(
    loadInitialApplyBorderGlobally
  );
  const [watermark, setWatermark] = useState<ContactSheetWatermarkConfig>(loadInitialWatermarkConfig);
  const [watermarkFonts, setWatermarkFonts] = useState<string[]>(() =>
    normalizeSystemFontList([
      'Playfair Display',
      'Plus Jakarta Sans',
      'Georgia',
      'Inter',
      'DM Sans',
      'Outfit',
      'Segoe UI',
      'JetBrains Mono',
      'Arial',
      ...CURATED_FALLBACK_FONTS.slice(0, 12),
    ])
  );
  const [exportResolutionIdx, setExportResolutionIdx] = useState<number>(
    DEFAULT_EXPORT_RESOLUTION_INDEX
  );

  // Load user-uploaded fonts into the Watermark font selector & persist watermark settings
  useEffect(() => {
    if (!open) return;
    let active = true;
    void listUploadedFonts().then((rows) => {
      if (!active || !rows.length) return;
      setWatermarkFonts((prev) =>
        normalizeSystemFontList([...rows.map((r) => r.familyName), ...prev])
      );
    });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    try {
      localStorage.setItem(WATERMARK_STORAGE_KEY, JSON.stringify(watermark));
    } catch {
      // Ignore storage quota errors
    }
  }, [watermark]);

  useEffect(() => {
    try {
      localStorage.setItem(BORDER_STORAGE_KEY, JSON.stringify(borderConfig));
    } catch {
      // Ignore storage quota errors
    }
  }, [borderConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(BORDER_APPLY_GLOBALLY_STORAGE_KEY, String(applyBorderGlobally));
    } catch {
      // Ignore storage quota errors
    }
  }, [applyBorderGlobally]);
  const stampExactExtension = true;
  const [layoutModeTab, setLayoutModeTab] = useState<ContactSheetLayoutMode>('matrix');
  const [smartGridMaxPerSlide, setSmartGridMaxPerSlide] = useState<number>(6);
  const [justifiedMinPerSlide, setJustifiedMinPerSlide] = useState<number>(2);
  const [justifiedMaxPerSlide, setJustifiedMaxPerSlide] = useState<number>(6);
  const [localCategoryFilter, setLocalCategoryFilter] = useState<string[]>([]);
  const [localCameraFilter, setLocalCameraFilter] = useState<string[]>([]);
  const [localRatingFilter, setLocalRatingFilter] = useState<number[]>([]);
  const [scopeMode, setScopeMode] = useState<'selected' | 'rules' | 'folder' | 'all'>('rules');
  const [ruleDimension, setRuleDimension] = useState<'tags' | 'camera' | 'rating'>('tags');
  const [localFolderFilter, setLocalFolderFilter] = useState<string[]>([]);
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(() => new Set());
  const [includeAllCatalogSheet, setIncludeAllCatalogSheet] = useState(false);
  const [saveInSubfolders, setSaveInSubfolders] = useState(true);
  const [nativeOutputDir, setNativeOutputDir] = useState<string>('');
  const [isWorkspaceDropActive, setIsWorkspaceDropActive] = useState(false);
  const [sheetZoom, setSheetZoom] = useState<number>(1);
  const [sheetPan, setSheetPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanningSheet, setIsPanningSheet] = useState(false);
  const sheetPanStartRef = useRef<{
    startX: number;
    startY: number;
    initialPanX: number;
    initialPanY: number;
    didPan: boolean;
    downClientX: number;
    downClientY: number;
  } | null>(null);
  const scopePaintRef = useRef<{
    active: boolean;
    dimension: 'tags' | 'camera' | 'rating' | 'folder';
    targetSelected: boolean;
  } | null>(null);
  const slideSweepRef = useRef<{
    active: boolean;
    targetChecked: boolean;
  } | null>(null);
  const prevScopedKeyRef = useRef<string>('');
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [selectedCellIndex, setSelectedCellIndex] = useState<number | null>(0);
  const [selectedCellIndices, setSelectedCellIndices] = useState<Set<number>>(
    () => new Set()
  );
  const [isDraggingCell, setIsDraggingCell] = useState(false);
  const [shiftDragState, setShiftDragState] = useState<ShiftDragSwapState | null>(null);
  const [, setSlideTransitionDir] = useState<'next' | 'prev' | null>(null);
  const jobsSnapshot = useSyncExternalStore(
    subscribeBackgroundJobs,
    getBackgroundJobsSnapshot,
    getBackgroundJobsSnapshot
  );
  const activeContactSheetJob = jobsSnapshot.runningByKind['contact-sheet'];
  const latestContactSheetJob = jobsSnapshot.latestByKind['contact-sheet'];
  const isExporting = Boolean(activeContactSheetJob);
  const [customDirHandle, setCustomDirHandle] = useState<any | null>(null);
  const [outputDirNotice, setOutputDirNotice] = useState<string | null>(null);
  const [usingDownloadsFallback, setUsingDownloadsFallback] = useState(false);
  const relevantSheetJob = activeContactSheetJob || latestContactSheetJob;
  const exportProgress =
    relevantSheetJob
      ? {
          completed: relevantSheetJob.done,
          total: relevantSheetJob.total,
          savedToDisk: Boolean(relevantSheetJob.savedToDisk),
          savedPathLabel:
            relevantSheetJob.savedPathLabel ||
            relevantSheetJob.outputDir ||
            'Contact Sheets',
          savedFolderPath: relevantSheetJob.savedFolderPath || relevantSheetJob.outputDir,
          exportedSubfolders: relevantSheetJob.exportedSubfolders || [],
          done: relevantSheetJob.status !== 'running',
        }
      : null;

  // Slide Selection for Export
  const [selectedSlideKeys, setSelectedSlideKeys] = useState<Set<string>>(() => new Set());
  const [slideSelectAnchorIdx, setSlideSelectAnchorIdx] = useState<number | null>(null);
  const knownSlideKeysRef = useRef<Set<string>>(new Set());
  const prevOpenRef = useRef<boolean>(false);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageViewportRef = useRef<HTMLDivElement>(null);
  const slideStripRef = useRef<HTMLDivElement>(null);
  const slideMarqueeBaseRef = useRef<Set<string>>(new Set());
  const {
    marqueeBox: slideMarqueeBox,
    onContainerMouseDown: onSlideStripMouseDown,
  } = useContainerMarqueeSelection({
    containerRef: slideStripRef,
    itemSelector: '[data-slide-key]',
    getItemId: (el) => el.getAttribute('data-slide-key'),
    allowOnRows: true,
    ignoreClosestSelector: '[role="checkbox"], input, textarea, select',
    onApplySelection: (hits, additive) => {
      if (additive) {
        const next = new Set(slideMarqueeBaseRef.current);
        for (const id of hits) next.add(id);
        setSelectedSlideKeys(next);
      } else {
        setSelectedSlideKeys(new Set(hits));
      }
    },
  });
  const [slideStripScrollTop, setSlideStripScrollTop] = useState(0);
  const [slideStripHeight, setSlideStripHeight] = useState(640);
  const lastHoverSlideKeyRef = useRef<string | null>(null);
  const lastRenderedSlideKeyRef = useRef<string | null>(null);
  const [fittedStageSize, setFittedStageSize] = useState<{ width: number; height: number }>({
    width: 340,
    height: 425,
  });
  const dragStateRef = useRef<{
    cellIdx: number;
    cropKey: string;
    startX: number;
    startY: number;
    initialPanX: number;
    initialPanY: number;
    initialZoom: number;
    cellWidthPx: number;
    cellHeightPx: number;
  } | null>(null);

  const captureCurrentSnapshot = useCallback(
    (extra?: { rotatedPhotoId?: string; reverseRotationDelta?: 90 | -90 }): ContactSheetHistorySnapshot => {
      const clonedOverrides: Record<string, ContactSheetSlideOverride> = {};
      for (const [k, v] of Object.entries(slideOverrides)) {
        if (v) {
          clonedOverrides[k] = {
            ...v,
            photoIds: v.photoIds ? [...v.photoIds] : undefined,
          };
        }
      }
      const clonedCrops: Record<string, ContactSheetCellCrop> = {};
      for (const [k, v] of Object.entries(cellCrops)) {
        if (v) {
          clonedCrops[k] = { ...v };
        }
      }
      return {
        slideOverrides: clonedOverrides,
        cellCrops: clonedCrops,
        globalAspectId,
        globalGridId,
        globalFitMode,
        applyAspectGlobally,
        applyGridGlobally,
        customAspectW,
        customAspectH,
        customGridCols,
        customGridRows,
        filenameStyle,
        exportResolutionIdx,
        ...extra,
      };
    },
    [
      slideOverrides,
      cellCrops,
      globalAspectId,
      globalGridId,
      globalFitMode,
      applyAspectGlobally,
      applyGridGlobally,
      customAspectW,
      customAspectH,
      customGridCols,
      customGridRows,
      filenameStyle,
      exportResolutionIdx,
    ]
  );

  const applySnapshot = useCallback(
    (snap: ContactSheetHistorySnapshot) => {
      updateSlideOverrides(snap.slideOverrides);
      if (onReplaceAllCellCrops) {
        onReplaceAllCellCrops(snap.cellCrops);
      }
      setGlobalAspectId(snap.globalAspectId);
      setGlobalGridId(snap.globalGridId);
      setGlobalFitMode(snap.globalFitMode);
      setApplyAspectGlobally(snap.applyAspectGlobally);
      setApplyGridGlobally(snap.applyGridGlobally);
      setCustomAspectW(snap.customAspectW);
      setCustomAspectH(snap.customAspectH);
      setCustomGridCols(snap.customGridCols);
      setCustomGridRows(snap.customGridRows);
      setFilenameStyle(snap.filenameStyle);
      setExportResolutionIdx(snap.exportResolutionIdx);
      if (snap.rotatedPhotoId && snap.reverseRotationDelta) {
        onRotatePhoto(snap.rotatedPhotoId, snap.reverseRotationDelta);
      }
    },
    [updateSlideOverrides, onReplaceAllCellCrops, onRotatePhoto]
  );

  const pushUndoSnapshot = useCallback(
    (extra?: { rotatedPhotoId?: string; reverseRotationDelta?: 90 | -90 }) => {
      const snap = captureCurrentSnapshot(extra);
      setUndoStack((prev) => [...prev.slice(-39), snap]);
      setRedoStack([]);
    },
    [captureCurrentSnapshot]
  );

  const handleUndoContactSheetChange = useCallback(() => {
    if (undoStack.length === 0) return;
    const target = undoStack[undoStack.length - 1];
    const currentSnap = captureCurrentSnapshot(
      target.rotatedPhotoId && target.reverseRotationDelta
        ? {
            rotatedPhotoId: target.rotatedPhotoId,
            reverseRotationDelta: target.reverseRotationDelta === 90 ? -90 : 90,
          }
        : undefined
    );
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-39), currentSnap]);
    applySnapshot(target);
  }, [undoStack, captureCurrentSnapshot, applySnapshot]);

  const handleRedoContactSheetChange = useCallback(() => {
    if (redoStack.length === 0) return;
    const target = redoStack[redoStack.length - 1];
    const currentSnap = captureCurrentSnapshot(
      target.rotatedPhotoId && target.reverseRotationDelta
        ? {
            rotatedPhotoId: target.rotatedPhotoId,
            reverseRotationDelta: target.reverseRotationDelta === 90 ? -90 : 90,
          }
        : undefined
    );
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-39), currentSnap]);
    applySnapshot(target);
  }, [redoStack, captureCurrentSnapshot, applySnapshot]);

  const handleResetToDefault = useCallback(() => {
    pushUndoSnapshot();
    updateSlideOverrides({});
    if (onReplaceAllCellCrops) {
      onReplaceAllCellCrops({});
    } else if (onResetCellCrops) {
      onResetCellCrops(photos.map((p) => p.id));
    }
    setGlobalAspectId('4:5');
    setGlobalGridId('3x3');
    setGlobalFitMode('cover');
    setApplyAspectGlobally(false);
    setApplyGridGlobally(false);
    setCustomAspectW(5);
    setCustomAspectH(7);
    setCustomGridCols(2);
    setCustomGridRows(4);
    setShowFilenameOnSheet(true);
    setFilenameStyle('blur');
    setExportResolutionIdx(DEFAULT_EXPORT_RESOLUTION_INDEX);
    setLayoutModeTab('matrix');
    setSmartGridMaxPerSlide(6);
    setJustifiedMinPerSlide(2);
    setJustifiedMaxPerSlide(6);
    setSheetZoom(1);
    setSheetPan({ x: 0, y: 0 });
    setSelectedCellIndex(0);
    setSelectedCellIndices(new Set());
  }, [
    pushUndoSnapshot,
    updateSlideOverrides,
    onReplaceAllCellCrops,
    onResetCellCrops,
    photos,
  ]);

  const handleRotateCellPhotoWithUndo = useCallback(
    (photoId: string, delta: 90 | -90) => {
      pushUndoSnapshot({
        rotatedPhotoId: photoId,
        reverseRotationDelta: delta === 90 ? -90 : 90,
      });
      onRotatePhoto(photoId, delta);
    },
    [pushUndoSnapshot, onRotatePhoto]
  );

  // Initialize workspace strictly on closed -> open transition so photo edits (e.g. rotation) never reset selection or slide index
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (justOpened) {
      setLocalCategoryFilter(selectedCategoryIds);
      const anyTagged = photos.some((p) => !p.rejected && p.categoryIds.length > 0);
      setIncludeAllCatalogSheet(!anyTagged);
      if (scopedPhotoIds && scopedPhotoIds.length > 0) {
        setScopeMode('selected');
        prevScopedKeyRef.current = scopedPhotoIds.join('|');
      } else {
        setScopeMode('rules');
        setRuleDimension('tags');
        prevScopedKeyRef.current = '';
      }
      setExpandedFolderIds(
        new Set(sources.filter((s) => s.kind === 'folder').map((s) => s.id))
      );
      setSheetZoom(1);
      setSheetPan({ x: 0, y: 0 });
      setActivePageIndex(0);
      setSelectedCellIndex(0);
      setSelectedCellIndices(new Set());
      setShiftDragState(null);
      knownSlideKeysRef.current = new Set();
      setSlideSelectAnchorIdx(null);
      setSlideStripScrollTop(0);
      if (slideStripRef.current) {
        slideStripRef.current.scrollTop = 0;
      }
    }
  }, [open, selectedCategoryIds, photos, scopedPhotoIds, sources]);

  // Activate Selected tab automatically whenever a new dragged selection arrives while open
  useEffect(() => {
    if (!open) return;
    const key = scopedPhotoIds && scopedPhotoIds.length > 0 ? scopedPhotoIds.join('|') : '';
    if (key && key !== prevScopedKeyRef.current) {
      setScopeMode('selected');
      setActivePageIndex(0);
    } else if (!key && scopeMode === 'selected') {
      setScopeMode('rules');
      setActivePageIndex(0);
    }
    prevScopedKeyRef.current = key;
  }, [open, scopedPhotoIds, scopeMode]);

  // End drag-paint / slide sweep cleanly on window pointerup
  useEffect(() => {
    const endSweeps = () => {
      scopePaintRef.current = null;
      slideSweepRef.current = null;
    };
    window.addEventListener('pointerup', endSweeps);
    window.addEventListener('pointercancel', endSweeps);
    return () => {
      window.removeEventListener('pointerup', endSweeps);
      window.removeEventListener('pointercancel', endSweeps);
    };
  }, []);

  const globalAspectPreset: AspectRatioPreset = useMemo(() => {
    if (globalAspectId === 'custom') {
      return buildCustomAspectRatioPreset(customAspectW, customAspectH);
    }
    return (
      ASPECT_RATIO_PRESETS.find((a) => a.id === globalAspectId) || ASPECT_RATIO_PRESETS[0]
    );
  }, [globalAspectId, customAspectW, customAspectH]);

  const globalGridPreset: GridPreset = useMemo(() => {
    if (globalGridId === 'custom') {
      return buildCustomGridPreset(customGridCols, customGridRows);
    }
    return GRID_PRESETS.find((g) => g.id === globalGridId) || GRID_PRESETS[5];
  }, [globalGridId, customGridCols, customGridRows]);

  const isScopedSelection = Boolean(scopedPhotoIds && scopedPhotoIds.length > 0);
  const scopedCount = scopedPhotoIds?.length ?? 0;

  // Resolve active project's primary disk root path so OS pickers default directly to it
  const projectSourceRootPath = useMemo(() => {
    for (const s of sources) {
      if (s.kind !== 'folder') continue;
      const p = resolveSourceDiskPath(s, sources);
      if (p) return p;
    }
    return '';
  }, [sources]);

  // Distinct camera models present in non-rejected project photos
  const availableCameras = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of photos) {
      if (p.rejected) continue;
      const cam = (p.exif?.camera || '').trim();
      const key = cam && cam !== '—' ? cam : 'Unknown Camera';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [photos]);

  // Star rating buckets present in non-rejected project photos
  const availableRatings = useMemo(() => {
    const counts = new Map<number, number>();
    for (const p of photos) {
      if (p.rejected) continue;
      const r = Math.max(0, Math.min(5, Math.round(p.rating || 0)));
      counts.set(r, (counts.get(r) || 0) + 1);
    }
    return [5, 4, 3, 2, 1, 0]
      .map((rating) => ({
        rating,
        label: rating === 0 ? 'Unrated' : `${'★'.repeat(rating)} (${rating})`,
        count: counts.get(rating) || 0,
      }))
      .filter((item) => item.count > 0);
  }, [photos]);

  // Hierarchical folder tree containing ONLY non-empty folders (or ancestors of non-empty folders)
  interface FolderScopeNode {
    source: ProjectSource;
    directCount: number;
    totalCount: number;
    children: FolderScopeNode[];
  }
  const folderScopeTree = useMemo<FolderScopeNode[]>(() => {
    const folderSources = sources.filter((s) => s.kind === 'folder');
    if (folderSources.length === 0) return [];
    const directMap = new Map<string, number>();
    for (const p of photos) {
      if (p.rejected || !p.sourceId) continue;
      directMap.set(p.sourceId, (directMap.get(p.sourceId) || 0) + 1);
    }
    const childrenByParent = new Map<string, ProjectSource[]>();
    const roots: ProjectSource[] = [];
    const idSet = new Set(folderSources.map((s) => s.id));
    for (const s of folderSources) {
      if (s.parentSourceId && idSet.has(s.parentSourceId)) {
        const list = childrenByParent.get(s.parentSourceId) || [];
        list.push(s);
        childrenByParent.set(s.parentSourceId, list);
      } else {
        roots.push(s);
      }
    }
    const buildNode = (src: ProjectSource): FolderScopeNode | null => {
      const childNodes = (childrenByParent.get(src.id) || [])
        .map(buildNode)
        .filter((n): n is FolderScopeNode => n !== null)
        .sort((a, b) => a.source.name.localeCompare(b.source.name, undefined, { numeric: true }));
      const directCount = directMap.get(src.id) || 0;
      const totalCount =
        directCount + childNodes.reduce((sum, ch) => sum + ch.totalCount, 0);
      if (totalCount === 0) return null;
      return { source: src, directCount, totalCount, children: childNodes };
    };
    return roots
      .map(buildNode)
      .filter((n): n is FolderScopeNode => n !== null)
      .sort((a, b) => a.source.name.localeCompare(b.source.name, undefined, { numeric: true }));
  }, [sources, photos]);

  const flatVisibleFolderIds = useMemo(() => {
    const out: string[] = [];
    const walk = (nodes: FolderScopeNode[]) => {
      for (const n of nodes) {
        out.push(n.source.id);
        if (n.children.length > 0 && expandedFolderIds.has(n.source.id)) {
          walk(n.children);
        }
      }
    };
    walk(folderScopeTree);
    return out;
  }, [folderScopeTree, expandedFolderIds]);

  const pages: ContactSheetPage[] = useMemo(() => {
    if (!open) return [];
    const opts = {
      applyLayoutGlobally: applyAspectGlobally && applyGridGlobally,
      applyAspectGlobally,
      applyGridGlobally,
      slideOverrides,
      defaultAspectPreset: globalAspectPreset,
      defaultFitMode: globalFitMode,
    };

    const buildPagesForSingleBucket = (
      bucketPhotos: PhotoAsset[],
      catId: string,
      catName: string,
      catColor: string,
      filenamePrefix: string,
      overrideSource: Record<string, ContactSheetSlideOverride> = slideOverrides
    ): ContactSheetPage[] => {
      if (bucketPhotos.length === 0) return [];
      const syntheticCat: Category = { id: catId, name: catName, color: catColor, createdAt: 0 };
      const taggedPhotos = bucketPhotos.map((p) =>
        p.categoryIds.includes(catId) ? p : { ...p, categoryIds: [catId] }
      );
      const built = buildContactSheetPages(
        taggedPhotos,
        [syntheticCat],
        [catId],
        globalGridPreset,
        false,
        { ...opts, slideOverrides: overrideSource }
      );
      const origById = new Map(bucketPhotos.map((p) => [p.id, p]));
      return built.map((pg, i) => ({
        ...pg,
        photos: pg.photos.map((p) => origById.get(p.id) || p),
        outputFilename: `${filenamePrefix}_Sheet_${String(i + 1).padStart(2, '0')}.jpg`,
      }));
    };

    // 1. Selected (dragged photos)
    if (scopeMode === 'selected' && scopedPhotoIds && scopedPhotoIds.length > 0) {
      const scopedSet = new Set(scopedPhotoIds);
      const scopedPhotos = photos
        .filter((p) => scopedSet.has(p.id))
        .map((p) => (p.rejected ? { ...p, rejected: false } : p));
      if (scopedPhotos.length > 0) {
        return buildPagesForSingleBucket(
          scopedPhotos,
          'dropped_selection',
          `Selected (${scopedPhotos.length})`,
          '#94BA46',
          'Selected'
        );
      }
    }

    // 2. All non-rejected photos in project
    if (scopeMode === 'all') {
      const allNonRejected = photos.filter((p) => !p.rejected);
      return buildPagesForSingleBucket(
        allNonRejected,
        'all_photos',
        'All Photos',
        '#94BA46',
        'All_Photos'
      );
    }

    // 3. Folder scope (hierarchical non-empty folders)
    if (scopeMode === 'folder') {
      const folderSources = sources.filter((s) => s.kind === 'folder');
      const targetSources =
        localFolderFilter.length > 0
          ? folderSources.filter((s) => localFolderFilter.includes(s.id))
          : folderSources;
      const folderPages: ContactSheetPage[] = [];
      for (const src of targetSources) {
        const folderPhotos = photos.filter((p) => !p.rejected && p.sourceId === src.id);
        if (folderPhotos.length === 0) continue;
        const safeName = sanitizeSegment(src.name, 'Folder');
        folderPages.push(
          ...buildPagesForSingleBucket(
            folderPhotos,
            `folder:${src.id}`,
            src.name,
            '#94BA46',
            safeName
          )
        );
      }
      if (folderPages.length > 0) return folderPages;
    }

    // 4. Rules scope: Camera dimension
    if (scopeMode === 'rules' && ruleDimension === 'camera') {
      const targetCameras =
        localCameraFilter.length > 0
          ? localCameraFilter
          : availableCameras.map((c) => c.name);
      const camPages: ContactSheetPage[] = [];
      for (const camName of targetCameras) {
        const camPhotos = photos.filter((p) => {
          if (p.rejected) return false;
          const raw = (p.exif?.camera || '').trim();
          const key = raw && raw !== '—' ? raw : 'Unknown Camera';
          return key === camName;
        });
        if (camPhotos.length === 0) continue;
        const safeName = sanitizeSegment(camName, 'Camera');
        camPages.push(
          ...buildPagesForSingleBucket(
            camPhotos,
            `camera:${camName}`,
            camName,
            '#38BDF8',
            safeName
          )
        );
      }
      return camPages;
    }

    // 5. Rules scope: Rating dimension
    if (scopeMode === 'rules' && ruleDimension === 'rating') {
      const targetRatings =
        localRatingFilter.length > 0
          ? localRatingFilter
          : availableRatings.map((r) => r.rating);
      const ratingPages: ContactSheetPage[] = [];
      for (const r of targetRatings) {
        const label = r === 0 ? 'Unrated' : `${r} Stars`;
        const rPhotos = photos.filter(
          (p) => !p.rejected && Math.max(0, Math.min(5, Math.round(p.rating || 0))) === r
        );
        if (rPhotos.length === 0) continue;
        const safeName = sanitizeSegment(label, 'Rating');
        ratingPages.push(
          ...buildPagesForSingleBucket(rPhotos, `rating:${r}`, label, '#FBBF24', safeName)
        );
      }
      return ratingPages;
    }

    // 6. Rules scope: Tags dimension (default)
    const built = buildContactSheetPages(
      photos,
      categories,
      localCategoryFilter,
      globalGridPreset,
      includeAllCatalogSheet,
      opts
    );
    if (built.length === 0 && photos.some((p) => !p.rejected)) {
      return buildContactSheetPages(photos, categories, [], globalGridPreset, true, opts);
    }
    return built;
  }, [
    open,
    photos,
    categories,
    sources,
    scopeMode,
    ruleDimension,
    localFolderFilter,
    localCategoryFilter,
    localCameraFilter,
    localRatingFilter,
    availableCameras,
    availableRatings,
    globalGridPreset,
    globalAspectPreset,
    globalFitMode,
    includeAllCatalogSheet,
    applyAspectGlobally,
    applyGridGlobally,
    slideOverrides,
    scopedPhotoIds,
  ]);

  useEffect(() => {
    if (!open) return;
    if (activePageIndex >= pages.length) {
      setActivePageIndex(Math.max(0, pages.length - 1));
    }
  }, [open, pages.length, activePageIndex]);

  useEffect(() => {
    if (!open) return;
    const currentKeys = pages.map((p) => p.slideKey);
    setSelectedSlideKeys((prev) => {
      const next = new Set<string>();
      for (const k of currentKeys) {
        if (prev.has(k) || !knownSlideKeysRef.current.has(k)) {
          next.add(k);
        }
      }
      knownSlideKeysRef.current = new Set(currentKeys);
      return next;
    });
  }, [open, pages]);

  const allSlideKeys = useMemo(() => pages.map((p) => p.slideKey), [pages]);
  const selectedPagesForExport = useMemo(
    () => pages.filter((p) => selectedSlideKeys.has(p.slideKey)),
    [pages, selectedSlideKeys]
  );

  const handleToggleSlideExport = useCallback(
    (slideIndex: number, shiftKey: boolean, e?: React.MouseEvent) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      const { nextSelectedKeys, nextAnchorIndex } = toggleSlideExportSelection(
        allSlideKeys,
        selectedSlideKeys,
        slideIndex,
        slideSelectAnchorIdx,
        shiftKey
      );
      setSelectedSlideKeys(nextSelectedKeys);
      setSlideSelectAnchorIdx(nextAnchorIndex);
    },
    [allSlideKeys, selectedSlideKeys, slideSelectAnchorIdx]
  );

  const handleSelectAllSlides = useCallback(() => {
    setSelectedSlideKeys(new Set(allSlideKeys));
  }, [allSlideKeys]);

  const handleDeselectAllSlides = useCallback(() => {
    setSelectedSlideKeys(new Set());
  }, []);

  const currentPage = pages[activePageIndex] || pages[0] || null;
  const activeAspectPreset = useMemo(() => {
    if (
      currentPage?.layoutMode === 'justified' &&
      !currentPage.customAspect &&
      currentPage.photos.length > 0
    ) {
      const aspects = computePhotoAspectList(currentPage.photos);
      return computeTightJustifiedAspectFromAspects(aspects);
    }
    return currentPage?.aspectPreset || globalAspectPreset;
  }, [currentPage, globalAspectPreset, tileAspectVersion]);
  const activeBorderConfig = useMemo<ContactSheetBorderConfig>(
    () =>
      applyBorderGlobally
        ? borderConfig
        : currentPage?.borderConfig || borderConfig,
    [applyBorderGlobally, borderConfig, currentPage?.borderConfig]
  );
  const updateBorderConfig = useCallback(
    (updater: (prev: ContactSheetBorderConfig) => ContactSheetBorderConfig) => {
      if (applyBorderGlobally || !currentPage) {
        setBorderConfig((prev) => updater(prev));
        if (applyBorderGlobally) {
          updateSlideOverrides((prev) => {
            let changed = false;
            const next: Record<string, ContactSheetSlideOverride> = {};
            for (const [k, ov] of Object.entries(prev)) {
              if (ov && ov.borderConfig !== undefined) {
                changed = true;
                const copy = { ...ov };
                delete copy.borderConfig;
                next[k] = copy;
              } else if (ov) {
                next[k] = ov;
              }
            }
            return changed ? next : prev;
          });
        }
      } else {
        const slideKey = currentPage.slideKey;
        const baseBorder = currentPage.borderConfig || borderConfig;
        updateSlideOverrides((prev) => ({
          ...prev,
          [slideKey]: {
            ...prev[slideKey],
            borderConfig: updater(prev[slideKey]?.borderConfig || baseBorder),
          },
        }));
      }
    },
    [applyBorderGlobally, borderConfig, currentPage, updateSlideOverrides]
  );
  const activeGridPreset = currentPage?.gridPreset || globalGridPreset;
  const activeFitMode = currentPage?.fitMode || globalFitMode;

  const activeResolutionStep =
    EXPORT_RESOLUTION_STEPS[
      Math.max(0, Math.min(EXPORT_RESOLUTION_STEPS.length - 1, exportResolutionIdx))
    ];
  const activeScaledDims = useMemo(
    () =>
      scalePresetToResolution(
        activeAspectPreset.width,
        activeAspectPreset.height,
        exportResolutionIdx
      ),
    [activeAspectPreset.width, activeAspectPreset.height, exportResolutionIdx]
  );
  const customScaledDims = useMemo(() => {
    const rawCustom = buildCustomAspectRatioPreset(customAspectW, customAspectH);
    return scalePresetToResolution(rawCustom.width, rawCustom.height, exportResolutionIdx);
  }, [customAspectW, customAspectH, exportResolutionIdx]);

  useEffect(() => {
    if (selectedCellIndex !== null && selectedCellIndex >= activeGridPreset.perSheet) {
      setSelectedCellIndex(null);
    }
  }, [activeGridPreset.perSheet, selectedCellIndex]);

  const activeCellPhoto =
    selectedCellIndex !== null ? currentPage?.photos[selectedCellIndex] || null : null;

  const navigateToSlide = useCallback(
    (nextIndex: number, _dir?: 'next' | 'prev') => {
      if (pages.length === 0) return;
      const clamped = Math.max(0, Math.min(pages.length - 1, nextIndex));
      if (clamped === activePageIndex) return;
      setSlideTransitionDir(null);
      setActivePageIndex(clamped);
      setSelectedCellIndices(new Set());
    },
    [pages.length, activePageIndex]
  );

  // Measure virtualized slide strip container height
  useEffect(() => {
    const stripEl = slideStripRef.current;
    if (!open || !stripEl) return;
    const measure = () => {
      const h = stripEl.clientHeight;
      if (h > 0) setSlideStripHeight(h);
    };
    measure();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      ro.observe(stripEl);
    }
    return () => {
      if (ro) ro.disconnect();
    };
  }, [open]);

  // Smoothly keep active slide visible inside the virtualized vertical right sidebar
  useEffect(() => {
    const stripEl = slideStripRef.current;
    if (!open || !stripEl) return;
    const itemTop = activePageIndex * SLIDE_ROW_STRIDE;
    const itemBottom = itemTop + SLIDE_ROW_HEIGHT;
    const viewTop = stripEl.scrollTop;
    const viewBottom = viewTop + stripEl.clientHeight;
    if (itemTop < viewTop) {
      stripEl.scrollTop = Math.max(0, itemTop - 8);
    } else if (itemBottom > viewBottom) {
      stripEl.scrollTop = Math.max(0, itemBottom - stripEl.clientHeight + 8);
    }
  }, [open, activePageIndex]);

  // Synchronously measure center stage viewport and fit collage canvas box so slides of
  // differing aspect ratios switch cleanly with zero 1-frame size jump
  useLayoutEffect(() => {
    const viewportEl = stageViewportRef.current;
    if (!open || !viewportEl) return;

    const updateFittedSize = () => {
      const rect = viewportEl.getBoundingClientRect();
      const availW = Math.max(120, rect.width - 88);
      const availH = Math.max(120, rect.height - 16);
      const ratio = activeAspectPreset.width / Math.max(1, activeAspectPreset.height);

      let w = availH * ratio;
      let h = availH;
      if (w > availW) {
        w = availW;
        h = w / ratio;
      }

      const nextW = Math.max(100, Math.floor(w));
      const nextH = Math.max(100, Math.floor(h));
      setFittedStageSize((prev) =>
        prev.width === nextW && prev.height === nextH
          ? prev
          : { width: nextW, height: nextH }
      );
    };

    updateFittedSize();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateFittedSize);
      ro.observe(viewportEl);
    }
    window.addEventListener('resize', updateFittedSize);

    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', updateFittedSize);
    };
  }, [
    open,
    activeAspectPreset.width,
    activeAspectPreset.height,
    activePageIndex,
  ]);

  // Idle preload of adjacent slides so Next/Prev and Alt+Drag sidebar hovers render instantaneously
  useEffect(() => {
    if (!open || pages.length <= 1) return;
    const neighbors = [pages[activePageIndex + 1], pages[activePageIndex - 1]].filter(
      (pg): pg is ContactSheetPage => Boolean(pg)
    );
    if (neighbors.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      for (const pg of neighbors) {
        void preloadContactSheetPageTiles(pg, false, false);
      }
    }, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, activePageIndex, pages]);

  const resolveCellIndexFromCoords = useCallback(
    (
      clientX: number,
      clientY: number
    ): {
      cellIdx: number;
      cellWidthPx: number;
      cellHeightPx: number;
      insideCanvas: boolean;
    } | null => {
      const canvas = previewCanvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;

      const insideCanvas =
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom;

      const relX = Math.max(0, Math.min(rect.width - 0.01, clientX - rect.left));
      const relY = Math.max(0, Math.min(rect.height - 0.01, clientY - rect.top));

      const latestOverlay = renderedOverlayStateRef.current;
      let cellRects: SheetCellRect[];
      if (
        currentPage &&
        latestOverlay &&
        latestOverlay.slideKey === currentPage.slideKey &&
        latestOverlay.canvasW > 0 &&
        latestOverlay.canvasH > 0
      ) {
        const sx = rect.width / latestOverlay.canvasW;
        const sy = rect.height / latestOverlay.canvasH;
        cellRects = latestOverlay.rects.map((cr) => ({
          ...cr,
          cx: cr.cx * sx,
          cy: cr.cy * sy,
          cellW: cr.cellW * sx,
          cellH: cr.cellH * sy,
        }));
      } else {
        const fbGap = resolveBorderGapPx(rect.width, rect.height, activeBorderConfig);
        const fbOuter = fbGap > 0 && activeBorderConfig.scope === 'all' ? fbGap : 0;
        cellRects =
          currentPage?.layoutMode === 'justified'
            ? computeJustifiedSheetCellRects(
                Math.max(1, rect.width - fbOuter * 2),
                Math.max(1, rect.height - fbOuter * 2),
                currentPage.photos,
                fbGap,
                computePhotoAspectList(currentPage.photos)
              ).map((r) => (fbOuter > 0 ? { ...r, cx: r.cx + fbOuter, cy: r.cy + fbOuter } : r))
            : computeSheetCellRects(
                rect.width,
                rect.height,
                activeGridPreset,
                Boolean(currentPage?.autoPackRows),
                fbGap,
                fbOuter > 0
              );
      }

      for (const cr of cellRects) {
        if (
          relX >= cr.cx &&
          relX < cr.cx + cr.cellW &&
          relY >= cr.cy &&
          relY < cr.cy + cr.cellH
        ) {
          return {
            cellIdx: cr.idx,
            cellWidthPx: cr.cellW,
            cellHeightPx: cr.cellH,
            insideCanvas,
          };
        }
      }

      // Edge-inclusive fallback in case relX/relY lands exactly on outer right/bottom boundary
      for (const cr of cellRects) {
        if (
          relX >= cr.cx &&
          relX <= cr.cx + cr.cellW &&
          relY >= cr.cy &&
          relY <= cr.cy + cr.cellH
        ) {
          return {
            cellIdx: cr.idx,
            cellWidthPx: cr.cellW,
            cellHeightPx: cr.cellH,
            insideCanvas,
          };
        }
      }

      if (activeBorderConfig.enabled && activeBorderConfig.thickness > 0) {
        return null;
      }

      const fallback = cellRects[0] || {
        idx: 0,
        cellW: rect.width / Math.max(1, activeGridPreset.cols),
        cellH: rect.height / Math.max(1, activeGridPreset.rows),
      };
      return {
        cellIdx: fallback.idx,
        cellWidthPx: fallback.cellW,
        cellHeightPx: fallback.cellH,
        insideCanvas,
      };
    },
    [
      activeGridPreset,
      activeBorderConfig,
      currentPage?.autoPackRows,
      currentPage?.layoutMode,
      currentPage?.photos,
      currentPage?.slideKey,
      renderedOverlayState,
    ]
  );

  // Global mousemove / mouseup during Alt+Drag cell swap (hover right-sidebar slides to jump sheets)
  useEffect(() => {
    if (!shiftDragState) return;

    const handleWindowMouseMove = (e: MouseEvent) => {
      const elUnderCursor = document.elementFromPoint(e.clientX, e.clientY);
      const slideEl = elUnderCursor?.closest?.('[data-slide-key]') as HTMLElement | null;
      const hoveredKey = slideEl ? slideEl.getAttribute('data-slide-key') : null;

      if (hoveredKey) {
        if (hoveredKey !== lastHoverSlideKeyRef.current) {
          lastHoverSlideKeyRef.current = hoveredKey;
          const targetIdx = pages.findIndex((p) => p.slideKey === hoveredKey);
          if (targetIdx !== -1 && targetIdx !== activePageIndex) {
            navigateToSlide(targetIdx);
          }
        }
      } else {
        lastHoverSlideKeyRef.current = null;
      }

      const hit = resolveCellIndexFromCoords(e.clientX, e.clientY);
      setShiftDragState((prev) =>
        prev
          ? {
              ...prev,
              clientX: e.clientX,
              clientY: e.clientY,
              dropTargetCellIdx: hit && hit.insideCanvas ? hit.cellIdx : null,
              hoveredSlideKey: hoveredKey,
            }
          : null
      );
    };

    const handleWindowMouseUp = (e: MouseEvent) => {
      const hit = resolveCellIndexFromCoords(e.clientX, e.clientY);
      const targetCellIdx = hit && hit.insideCanvas ? hit.cellIdx : null;

      if (currentPage && targetCellIdx !== null && targetCellIdx >= 0) {
        const isSameCell =
          currentPage.slideKey === shiftDragState.sourcePage.slideKey &&
          targetCellIdx === shiftDragState.sourceCellIdx;

        if (!isSameCell) {
          pushUndoSnapshot();
          updateSlideOverrides((prev) =>
            swapPhotosBetweenSlides(
              shiftDragState.sourcePage,
              shiftDragState.sourceCellIdx,
              currentPage,
              targetCellIdx,
              pages,
              prev
            )
          );
          setSelectedCellIndex(targetCellIdx);
        }
      }

      lastHoverSlideKeyRef.current = null;
      setShiftDragState(null);
    };

    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        lastHoverSlideKeyRef.current = null;
        setShiftDragState(null);
      }
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);
    window.addEventListener('keydown', handleWindowKeyDown);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
      window.removeEventListener('keydown', handleWindowKeyDown);
    };
  }, [
    shiftDragState,
    activePageIndex,
    pages,
    currentPage,
    navigateToSlide,
    resolveCellIndexFromCoords,
    updateSlideOverrides,
    pushUndoSnapshot,
  ]);

  const handleDeleteSelectedCells = useCallback(() => {
    if (!currentPage || currentPage.photos.length === 0) return;
    const indicesToDelete =
      selectedCellIndices.size > 0
        ? Array.from(selectedCellIndices)
        : selectedCellIndex !== null && currentPage.photos[selectedCellIndex]
        ? [selectedCellIndex]
        : [];
    if (indicesToDelete.length === 0) return;

    pushUndoSnapshot();
    const isLandscape = activeAspectPreset.width > activeAspectPreset.height;
    updateSlideOverrides((prev) =>
      removeMultiplePhotosFromSlideOverride(
        currentPage,
        indicesToDelete,
        pages,
        prev,
        activeGridPreset,
        isLandscape
      )
    );
    setSelectedCellIndices(new Set());
    setSelectedCellIndex(null);
  }, [
    currentPage,
    selectedCellIndices,
    selectedCellIndex,
    pushUndoSnapshot,
    activeAspectPreset.width,
    activeAspectPreset.height,
    updateSlideOverrides,
    pages,
    activeGridPreset,
  ]);

  // Keyboard shortcuts: Ctrl+Z (Undo), Ctrl+Shift+Z / Ctrl+Y (Redo), Delete/Backspace, Q/E rotate, Left/Right slide nav
  useEffect(() => {
    if (!open) return;

    const handleModalKeyDown = (e: KeyboardEvent) => {
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const { letter } = normalizeShortcutKey(e);

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && letter === 'Z') {
        e.preventDefault();
        e.stopPropagation();
        handleUndoContactSheetChange();
        return;
      }

      if (
        ((e.ctrlKey || e.metaKey) && e.shiftKey && letter === 'Z') ||
        ((e.ctrlKey || e.metaKey) && !e.shiftKey && letter === 'Y')
      ) {
        e.preventDefault();
        e.stopPropagation();
        handleRedoContactSheetChange();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (
        e.key === 'Delete' ||
        e.code === 'Delete' ||
        e.key === 'Backspace' ||
        e.code === 'Backspace'
      ) {
        e.preventDefault();
        e.stopPropagation();
        handleDeleteSelectedCells();
        return;
      }

      if (letter === 'Q' && activeCellPhoto) {
        e.preventDefault();
        e.stopPropagation();
        handleRotateCellPhotoWithUndo(activeCellPhoto.id, -90);
        return;
      }
      if (letter === 'E' && activeCellPhoto) {
        e.preventDefault();
        e.stopPropagation();
        handleRotateCellPhotoWithUndo(activeCellPhoto.id, 90);
        return;
      }
      if (e.key === 'ArrowRight' || e.code === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        navigateToSlide(Math.min(pages.length - 1, activePageIndex + 1), 'next');
        return;
      }
      if (e.key === 'ArrowLeft' || e.code === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        navigateToSlide(Math.max(0, activePageIndex - 1), 'prev');
        return;
      }
    };

    window.addEventListener('keydown', handleModalKeyDown);
    return () => {
      window.removeEventListener('keydown', handleModalKeyDown);
    };
  }, [
    open,
    activeCellPhoto,
    activePageIndex,
    pages.length,
    navigateToSlide,
    handleUndoContactSheetChange,
    handleRedoContactSheetChange,
    handleDeleteSelectedCells,
    handleRotateCellPhotoWithUndo,
  ]);

  // Render live interactive WYSIWYG canvas preview reflecting TRUE resolution quality across 480p..8K.
  // Selection / multi-select / drop highlights live strictly in the CSS overlay (var(--st-accent))
  // so clicking cells, Ctrl-selecting, and Shift-dragging trigger ZERO canvas redraws.
  useEffect(() => {
    if (!open || !currentPage || !previewCanvasRef.current) return;
    const seq = ++renderSeqRef.current;
    const slideKey = currentPage.slideKey;
    const previewAspect: AspectRatioPreset = {
      ...activeAspectPreset,
      width: activeScaledDims.width,
      height: activeScaledDims.height,
    };
    const previewDims = computeContactSheetPreviewRenderSize(
      activeScaledDims.width,
      activeScaledDims.height,
      exportResolutionIdx
    );
    const isInteractive = isDraggingCell || isPanningSheet;

    const runRender = () => {
      if (!previewCanvasRef.current || seq !== renderSeqRef.current) return;
      void renderContactSheetToCanvas(
        previewCanvasRef.current,
        currentPage,
        previewAspect,
        activeGridPreset,
        activeFitMode,
        previewDims.scale,
        stampExactExtension,
        cellCrops,
        null,
        null,
        showFilenameOnSheet,
        undefined,
        filenameStyle,
        () => seq !== renderSeqRef.current,
        watermark,
        (rects, canvasW, canvasH) => {
          if (seq !== renderSeqRef.current) return;
          const nextState = { slideKey, canvasW, canvasH, rects };
          renderedOverlayStateRef.current = nextState;
          setRenderedOverlayState((prev) => {
            if (
              prev &&
              prev.slideKey === slideKey &&
              prev.canvasW === canvasW &&
              prev.canvasH === canvasH &&
              prev.rects.length === rects.length &&
              prev.rects.every(
                (r, i) =>
                  r.idx === rects[i].idx &&
                  r.cx === rects[i].cx &&
                  r.cy === rects[i].cy &&
                  r.cellW === rects[i].cellW &&
                  r.cellH === rects[i].cellH
              )
            ) {
              return prev;
            }
            return nextState;
          });
        },
        true,
        isInteractive,
        activeBorderConfig
      );
    };

    const isSlideSwitch = lastRenderedSlideKeyRef.current !== slideKey;
    lastRenderedSlideKeyRef.current = slideKey;

    if (!isInteractive && !isSlideSwitch && exportResolutionIdx >= 4) {
      const timer = window.setTimeout(runRender, 40);
      return () => window.clearTimeout(timer);
    }
    runRender();
  }, [
    open,
    currentPage,
    activeAspectPreset,
    activeScaledDims.width,
    activeScaledDims.height,
    exportResolutionIdx,
    activeGridPreset,
    activeFitMode,
    showFilenameOnSheet,
    filenameStyle,
    stampExactExtension,
    cellCrops,
    isDraggingCell,
    isPanningSheet,
    watermark,
    activeBorderConfig,
    tileAspectVersion,
  ]);

  // Background crisp upgrade for the active slide (1400px crisp tiles by default;
  // 3200px full-res tiles automatically when preview resolution is 2K / 4K / 6K / 8K or zoomed)
  useEffect(() => {
    if (!open || !currentPage || !previewCanvasRef.current) return;
    const needsFullResForResolution = exportResolutionIdx >= 3;
    const needsUpgrade = currentPage.photos.some((p) => {
      if (needsFullResForResolution) return !getCachedFullResTile(p);
      return !getCachedFullResTile(p) && !getCachedPreviewHiResTile(p);
    });
    if (!needsUpgrade) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      const task = needsFullResForResolution
        ? Promise.all(currentPage.photos.map((p) => loadSheetCellFullResTile(p))).then(
            (res) => res.some(Boolean)
          )
        : preloadContactSheetPageTiles(currentPage, false, true).then(() => true);

      void task.then((updated) => {
        if (cancelled || !updated) return;
        setTileAspectVersion((v) => v + 1);
      });
    }, 55);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, currentPage, exportResolutionIdx]);

  // Upgrade zoomed Contact Sheet cells (per-cell zoom > 1.05 OR whole-sheet zoom > 1.05) to full-resolution cached tiles after wheel/drag settles
  const isSheetZoomed = sheetZoom > 1.05;
  useEffect(() => {
    if (!open || !currentPage || !previewCanvasRef.current) return;
    const zoomedPhotos = currentPage.photos.filter((photo) => {
      if (getCachedFullResTile(photo)) return false;
      if (isSheetZoomed) return true;
      const key = getContactSheetCellCropKey(currentPage.categoryId, photo.id);
      const crop = cellCrops[key] || cellCrops[photo.id];
      const z = crop?.zoom || 1;
      return z > 1.05;
    });
    if (zoomedPhotos.length === 0) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void Promise.all(zoomedPhotos.map((p) => loadSheetCellFullResTile(p))).then((results) => {
        if (cancelled || !previewCanvasRef.current) return;
        const loadedAny = results.some(Boolean);
        if (!loadedAny) return;
        setTileAspectVersion((v) => v + 1);
      });
    }, 95);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, currentPage, cellCrops, isSheetZoomed]);

  // Debounced next-slide prefetch strictly decoupled from clicks, crops, and selection updates
  useEffect(() => {
    if (!open) return;
    const nextPage = pages[activePageIndex + 1];
    if (!nextPage) return;
    const timer = window.setTimeout(() => {
      void preloadContactSheetPageTiles(nextPage, false);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [open, activePageIndex, pages]);

  // Interactive Mouse Wheel Zoom on canvas via native { passive: false } listener
  const handleCanvasWheelRef = useRef<(e: WheelEvent) => void>(() => {});
  useEffect(() => {
    if (!open) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const listener = (e: WheelEvent) => handleCanvasWheelRef.current(e);
    canvas.addEventListener('wheel', listener, { passive: false });
    return () => canvas.removeEventListener('wheel', listener);
  }, [open, currentPage?.slideKey]);

  if (!open) return null;

  const applyAspectChoice = (preset: AspectRatioPreset) => {
    pushUndoSnapshot();
    if (applyAspectGlobally || !currentPage) {
      setGlobalAspectId(preset.id);
      updateSlideOverrides((prev) => {
        const next: Record<string, ContactSheetSlideOverride> = {};
        for (const [k, ov] of Object.entries(prev)) {
          if (ov) {
            next[k] = {
              ...ov,
              aspectPreset: undefined,
              customAspect: true,
            };
          }
        }
        return next;
      });
    } else {
      updateSlideOverrides((prev) => ({
        ...prev,
        [currentPage.slideKey]: {
          ...prev[currentPage.slideKey],
          aspectPreset: preset,
          customAspect: true,
        },
      }));
    }
  };

  const handleApplySmartGridCurrentSlide = async () => {
    if (!currentPage) return;
    pushUndoSnapshot();
    const allSlidePhotos = pages.flatMap((pg) => pg.photos);
    await ensurePhotosBaseDimensionsLoaded(allSlidePhotos);

    const safeMax = Math.max(1, Math.min(25, Math.round(smartGridMaxPerSlide) || 6));
    const { nextOverrides } = applySmartGridSingleSlide(
      currentPage,
      pages,
      slideOverrides,
      true,
      safeMax
    );
    updateSlideOverrides(nextOverrides);
    setLayoutModeTab('smart');
    setSelectedCellIndices(new Set());
  };

  const handleApplySmartGridAllSlides = async () => {
    if (pages.length === 0) return;
    pushUndoSnapshot();
    const allSlidePhotos = pages.flatMap((pg) => pg.photos);
    await ensurePhotosBaseDimensionsLoaded(allSlidePhotos);

    const safeMax = Math.max(1, Math.min(25, Math.round(smartGridMaxPerSlide) || 6));
    const { nextOverrides, firstOptimalAspect, firstOptimalGrid } = applySmartGridGlobal(
      pages,
      safeMax
    );
    updateSlideOverrides(nextOverrides);
    const activeKey = currentPage?.slideKey;
    const activeOv = (activeKey && nextOverrides[activeKey]) || undefined;
    const chosenAspect = activeOv?.aspectPreset || firstOptimalAspect;
    const chosenGrid = activeOv?.gridPreset || firstOptimalGrid;

    if (chosenAspect && applyAspectGlobally) {
      setGlobalAspectId(chosenAspect.id);
    }
    if (chosenGrid) {
      setGlobalGridId(chosenGrid.id);
      if (chosenGrid.id === 'custom') {
        setCustomGridCols(chosenGrid.cols);
        setCustomGridRows(chosenGrid.rows);
      }
    }
    setLayoutModeTab('smart');
    setSelectedCellIndices(new Set());
  };

  const handleApplyJustifiedCurrentSlide = async () => {
    if (!currentPage) return;
    pushUndoSnapshot();
    await ensurePhotosBaseDimensionsLoaded(pages.flatMap((pg) => pg.photos));
    const safeMin = Math.max(1, Math.min(25, Math.round(justifiedMinPerSlide) || 1));
    const safeMax = Math.max(safeMin, Math.min(25, Math.round(justifiedMaxPerSlide) || 6));
    const nextOverrides = applyJustifiedSingleSlide(
      currentPage,
      pages,
      slideOverrides,
      safeMin,
      safeMax
    );
    updateSlideOverrides(nextOverrides);
    setLayoutModeTab('justified');
    setSelectedCellIndices(new Set());
  };

  const handleApplyJustifiedAllSlides = async () => {
    if (pages.length === 0) return;
    pushUndoSnapshot();
    await ensurePhotosBaseDimensionsLoaded(pages.flatMap((pg) => pg.photos));
    const safeMin = Math.max(1, Math.min(25, Math.round(justifiedMinPerSlide) || 1));
    const safeMax = Math.max(safeMin, Math.min(25, Math.round(justifiedMaxPerSlide) || 6));
    const nextOverrides = applyJustifiedGlobal(pages, safeMin, safeMax);
    updateSlideOverrides(nextOverrides);
    setLayoutModeTab('justified');
    setSelectedCellIndices(new Set());
  };

  const handleApplySmartGridToSelectedCells = async () => {
    if (!currentPage || selectedCellIndices.size === 0) return;
    pushUndoSnapshot();
    await ensurePhotosBaseDimensionsLoaded(currentPage.photos);
    const { nextOverrides, newSlideIndexInAllPages, optimalGrid } =
      extractSelectedCellsToSmartSlide(
        currentPage,
        selectedCellIndices,
        pages,
        slideOverrides
      );
    updateSlideOverrides(nextOverrides);
    if (optimalGrid.id === 'custom') {
      setCustomGridCols(optimalGrid.cols);
      setCustomGridRows(optimalGrid.rows);
    }
    setLayoutModeTab('smart');
    setSelectedCellIndices(new Set());
    setSelectedCellIndex(0);
    setActivePageIndex(newSlideIndexInAllPages);
  };

  const applyGridChoice = (preset: GridPreset) => {
    pushUndoSnapshot();
    setLayoutModeTab('matrix');
    if (applyGridGlobally || !currentPage) {
      setGlobalGridId(preset.id);
      updateSlideOverrides((prev) => {
        const updated = applyGridPresetToSlideOverride(
          currentPage || undefined,
          preset,
          pages,
          prev,
          preset,
          true
        );
        const cleared: Record<string, ContactSheetSlideOverride> = {};
        for (const [k, ov] of Object.entries(updated)) {
          cleared[k] = { ...ov, layoutMode: 'matrix' };
        }
        return cleared;
      });
    } else {
      updateSlideOverrides((prev) => {
        const updated = applyGridPresetToSlideOverride(
          currentPage,
          preset,
          pages,
          prev,
          globalGridPreset,
          false
        );
        return {
          ...updated,
          [currentPage.slideKey]: {
            ...updated[currentPage.slideKey],
            layoutMode: 'matrix',
          },
        };
      });
    }
  };

  const applyFitChoice = (nextFit: FitMode) => {
    pushUndoSnapshot();
    if (applyAspectGlobally || !currentPage) {
      setGlobalFitMode(nextFit);
    } else {
      updateSlideOverrides((prev) => ({
        ...prev,
        [currentPage.slideKey]: {
          ...prev[currentPage.slideKey],
          fitMode: nextFit,
        },
      }));
    }
  };

  const handleRemovePhotoFromCell = (cellIdx: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!currentPage) return;

    pushUndoSnapshot();
    const isLandscape = activeAspectPreset.width > activeAspectPreset.height;
    updateSlideOverrides((prev) =>
      removePhotoFromSlideOverride(
        currentPage,
        cellIdx,
        pages,
        prev,
        activeGridPreset,
        isLandscape
      )
    );
  };

  handleCanvasWheelRef.current = (e: WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!currentPage) return;

    // Shift + Mouse Wheel: preserve per-cell zoom inside hovered cell
    if (e.shiftKey) {
      const hit = resolveCellIndexFromCoords(e.clientX, e.clientY);
      if (!hit) return;

      const targetPhoto = currentPage.photos[hit.cellIdx];
      if (!targetPhoto) return;

      const now = Date.now();
      if (now - lastWheelSnapshotTimeRef.current > 600) {
        pushUndoSnapshot();
      }
      lastWheelSnapshotTimeRef.current = now;

      setSelectedCellIndex(hit.cellIdx);
      const cropKey = getContactSheetCellCropKey(currentPage.categoryId, targetPhoto.id);
      const existing = cellCrops[cropKey] || { zoom: 1, panX: 0, panY: 0 };

      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      const nextZoom = Math.max(0.6, Math.min(5, Number((existing.zoom * factor).toFixed(3))));

      scheduleCellCropUpdate(cropKey, {
        zoom: nextZoom,
        panX: nextZoom <= 1 ? 0 : existing.panX,
        panY: nextZoom <= 1 ? 0 : existing.panY,
      });
      return;
    }

    // Normal Mouse Wheel: smoothly zoom entire contact sheet slide
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setSheetZoom((prev) => {
      const raw = prev * factor;
      const clamped = Math.max(1, Math.min(5, Number(raw.toFixed(3))));
      if (clamped <= 1.01) {
        setSheetPan({ x: 0, y: 0 });
        return 1;
      }
      return clamped;
    });
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || !currentPage) return;
    e.stopPropagation();

    // Alt + Drag: drag & swap/move cell across cells or hover right-sidebar slides
    if (e.altKey && !e.shiftKey) {
      const hit = resolveCellIndexFromCoords(e.clientX, e.clientY);
      const targetPhoto = hit ? currentPage.photos[hit.cellIdx] : null;
      if (!hit || !targetPhoto) return;
      e.preventDefault();
      setSelectedCellIndex(hit.cellIdx);
      if (selectedCellIndices.size > 0) {
        setSelectedCellIndices(new Set());
      }
      lastHoverSlideKeyRef.current = null;
      setShiftDragState({
        photo: targetPhoto,
        sourcePage: currentPage,
        sourcePageIndex: activePageIndex,
        sourceCellIdx: hit.cellIdx,
        clientX: e.clientX,
        clientY: e.clientY,
        dropTargetCellIdx: hit.cellIdx,
        hoveredSlideKey: null,
      });
      return;
    }

    // Shift + Drag: reposition/pan photo inside its own cell
    if (e.shiftKey && !e.altKey) {
      const hit = resolveCellIndexFromCoords(e.clientX, e.clientY);
      const targetPhoto = hit ? currentPage.photos[hit.cellIdx] : null;
      if (!hit || !targetPhoto) return;
      e.preventDefault();
      setSelectedCellIndex(hit.cellIdx);
      if (selectedCellIndices.size > 0) {
        setSelectedCellIndices(new Set());
      }
      pushUndoSnapshot();
      const cropKey = getContactSheetCellCropKey(currentPage.categoryId, targetPhoto.id);
      const existing = cellCrops[cropKey] || { zoom: 1, panX: 0, panY: 0 };

      setIsDraggingCell(true);
      dragStateRef.current = {
        cellIdx: hit.cellIdx,
        cropKey,
        startX: e.clientX,
        startY: e.clientY,
        initialPanX: existing.panX,
        initialPanY: existing.panY,
        initialZoom: existing.zoom,
        cellWidthPx: hit.cellWidthPx,
        cellHeightPx: hit.cellHeightPx,
      };
      return;
    }

    // Ctrl/Cmd + Click: multi-select cells
    if (e.ctrlKey || e.metaKey) {
      const hit = resolveCellIndexFromCoords(e.clientX, e.clientY);
      if (!hit || !currentPage.photos[hit.cellIdx]) {
        setSelectedCellIndex(null);
        setSelectedCellIndices(new Set());
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setSelectedCellIndex(hit.cellIdx);
      setSelectedCellIndices((prev) => {
        const next = new Set(prev);
        if (next.has(hit.cellIdx)) {
          next.delete(hit.cellIdx);
        } else {
          next.add(hit.cellIdx);
        }
        return next;
      });
      return;
    }

    // Normal Click + Drag: click selects cell (4px threshold); drag pans sheet when zoomed
    if (sheetZoom > 1) {
      e.preventDefault();
      sheetPanStartRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        initialPanX: sheetPan.x,
        initialPanY: sheetPan.y,
        didPan: false,
        downClientX: e.clientX,
        downClientY: e.clientY,
      };
      return;
    }

    const hit = resolveCellIndexFromCoords(e.clientX, e.clientY);
    if (!hit || !currentPage.photos[hit.cellIdx]) {
      setSelectedCellIndex(null);
      setSelectedCellIndices(new Set());
      return;
    }
    setSelectedCellIndex(hit.cellIdx);
    if (selectedCellIndices.size > 0) {
      setSelectedCellIndices(new Set());
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (shiftDragState) return;
    if (sheetPanStartRef.current) {
      const st = sheetPanStartRef.current;
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      if (!st.didPan && Math.hypot(dx, dy) <= 4) {
        return;
      }
      if (!st.didPan) {
        st.didPan = true;
        setIsPanningSheet(true);
      }
      setSheetPan({
        x: Math.round(st.initialPanX + dx),
        y: Math.round(st.initialPanY + dy),
      });
      return;
    }
    if (!isDraggingCell || !dragStateRef.current) return;
    const st = dragStateRef.current;
    const dx = (e.clientX - st.startX) / Math.max(40, st.cellWidthPx);
    const dy = (e.clientY - st.startY) / Math.max(40, st.cellHeightPx);

    const nextPanX = Math.max(-1.2, Math.min(1.2, Number((st.initialPanX + dx).toFixed(4))));
    const nextPanY = Math.max(-1.2, Math.min(1.2, Number((st.initialPanY + dy).toFixed(4))));

    scheduleCellCropUpdate(st.cropKey, {
      zoom: st.initialZoom,
      panX: nextPanX,
      panY: nextPanY,
    });
  };

  const handleCanvasMouseUp = (isLeave = false) => {
    const panStart = sheetPanStartRef.current;
    sheetPanStartRef.current = null;
    setIsPanningSheet(false);
    setIsDraggingCell(false);
    dragStateRef.current = null;

    if (!isLeave && panStart && !panStart.didPan && currentPage) {
      const hit = resolveCellIndexFromCoords(panStart.downClientX, panStart.downClientY);
      if (!hit || !currentPage.photos[hit.cellIdx]) {
        setSelectedCellIndex(null);
        setSelectedCellIndices(new Set());
      } else {
        setSelectedCellIndex(hit.cellIdx);
        if (selectedCellIndices.size > 0) {
          setSelectedCellIndices(new Set());
        }
      }
    }
  };

  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!currentPage) return;
    if (sheetZoom > 1) {
      setSheetZoom(1);
      setSheetPan({ x: 0, y: 0 });
      return;
    }
    const hit = resolveCellIndexFromCoords(e.clientX, e.clientY);
    if (!hit) return;
    const targetPhoto = currentPage.photos[hit.cellIdx];
    if (!targetPhoto) return;
    pushUndoSnapshot();
    const cropKey = getContactSheetCellCropKey(currentPage.categoryId, targetPhoto.id);
    onUpdateCellCrop(cropKey, { zoom: 1, panX: 0, panY: 0 });
  };

  const activeCellCropKey =
    currentPage && activeCellPhoto
      ? getContactSheetCellCropKey(currentPage.categoryId, activeCellPhoto.id)
      : '';
  const activeCellCrop = activeCellCropKey
    ? cellCrops[activeCellCropKey] || { zoom: 1, panX: 0, panY: 0 }
    : { zoom: 1, panX: 0, panY: 0 };

  const activeDir = customDirHandle || rememberedExportDirHandle || dirHandle;

  const handleChooseOutputFolder = async (): Promise<any | null> => {
    setOutputDirNotice(null);
    const native = getLumiNative();
    if (native?.fs?.pickDirectory) {
      const defaultStart = nativeOutputDir || projectSourceRootPath || undefined;
      const pickedPath = await native.fs.pickDirectory(defaultStart);
      if (pickedPath) {
        setNativeOutputDir(pickedPath);
        setUsingDownloadsFallback(false);
        setOutputDirNotice(null);
        return pickedPath;
      }
      return null;
    }
    const pickRes = await pickDirectorySafe(
      rememberedExportDirHandle || activeDir,
      'luminance-contact-sheet-export'
    );
    if (pickRes.status === 'picked' && pickRes.handle) {
      setCustomDirHandle(pickRes.handle);
      setUsingDownloadsFallback(false);
      setOutputDirNotice(null);
      onRememberExportDirHandle?.(pickRes.handle);
      return pickRes.handle;
    }
    if (pickRes.status === 'cancelled') {
      return null;
    }
    if (pickRes.status === 'blocked_iframe') {
      setUsingDownloadsFallback(true);
      setOutputDirNotice(
        'Folder picker is blocked in embedded previews. Exports save directly to your Downloads folder.'
      );
      return null;
    }
    if (pickRes.status === 'unavailable') {
      setUsingDownloadsFallback(true);
      setOutputDirNotice(
        'This browser does not support folder picking. Exports save directly to your Downloads folder.'
      );
      return null;
    }
    setOutputDirNotice('Could not open folder picker. Please try again.');
    return null;
  };

  const handleDownloadCurrentSheet = async () => {
    if (!currentPage || isExporting) return;
    const native = getLumiNative();
    let saveFileHandle: any = null;
    let targetDirHandle: any = activeDir;
    let targetNativeDir = nativeOutputDir;

    if (native?.fs?.writeFile) {
      if (!targetNativeDir && native.fs.pickDirectory) {
        const picked = await native.fs.pickDirectory(projectSourceRootPath || undefined);
        if (!picked) return;
        targetNativeDir = picked;
        setNativeOutputDir(picked);
      }
    } else if (!targetDirHandle && typeof (window as any).showSaveFilePicker === 'function') {
      const pickRes = await pickSaveFileSafe(
        currentPage.outputFilename,
        rememberedExportDirHandle || targetDirHandle,
        'luminance-contact-sheet-export'
      );
      if (pickRes.status === 'cancelled') return;
      if (pickRes.status === 'picked' && pickRes.handle) {
        saveFileHandle = pickRes.handle;
      }
    } else if (!targetDirHandle && typeof (window as any).showDirectoryPicker === 'function') {
      const pickRes = await pickDirectorySafe(
        rememberedExportDirHandle || targetDirHandle,
        'luminance-contact-sheet-export'
      );
      if (pickRes.status === 'cancelled') return;
      if (pickRes.status === 'picked' && pickRes.handle) {
        targetDirHandle = pickRes.handle;
        setCustomDirHandle(pickRes.handle);
        onRememberExportDirHandle?.(pickRes.handle);
      }
    }

    startPersistentContactSheetJob({
      projectId,
      projectName,
      pages: [currentPage],
      globalAspectPreset,
      globalGridPreset,
      globalFitMode,
      exportResolutionIdx,
      stampExactExtension,
      cellCrops,
      showFilenameOnSheet,
      filenameStyle,
      watermark,
      borderConfig,
      saveInSubfolders,
      targetNativeDir,
      targetDirHandle,
      saveFileHandle,
      sources,
      onSheetsExportedToDisk,
    });
  };

  const handleBatchExportAll = async () => {
    if (selectedPagesForExport.length === 0 || isExporting) return;
    const targetPages = selectedPagesForExport;
    const native = getLumiNative();

    let targetDirHandle = activeDir;
    let targetNativeDir = nativeOutputDir;

    if (native?.fs?.writeFile) {
      if (!targetNativeDir && native.fs.pickDirectory) {
        const picked = await native.fs.pickDirectory(projectSourceRootPath || undefined);
        if (!picked) return;
        targetNativeDir = picked;
        setNativeOutputDir(picked);
      }
    } else if (!targetDirHandle && typeof (window as any).showDirectoryPicker === 'function') {
      const pickRes = await pickDirectorySafe(
        rememberedExportDirHandle || targetDirHandle,
        'luminance-contact-sheet-export'
      );
      if (pickRes.status === 'cancelled') {
        return;
      }
      if (pickRes.status === 'picked' && pickRes.handle) {
        targetDirHandle = pickRes.handle;
        setCustomDirHandle(pickRes.handle);
        onRememberExportDirHandle?.(pickRes.handle);
      }
    }

    startPersistentContactSheetJob({
      projectId,
      projectName,
      pages: targetPages,
      globalAspectPreset,
      globalGridPreset,
      globalFitMode,
      exportResolutionIdx,
      stampExactExtension,
      cellCrops,
      showFilenameOnSheet,
      filenameStyle,
      watermark,
      borderConfig,
      saveInSubfolders,
      targetNativeDir,
      targetDirHandle,
      sources,
      onSheetsExportedToDisk,
    });
  };

  const handleOpenContactSheetOutputFolder = async () => {
    const label = nativeOutputDir || exportProgress?.savedFolderPath || exportProgress?.savedPathLabel || activeDir?.name || 'Contact_Sheets';
    const openedNative = await tryOpenNativeFolderInExe(label);
    if (!openedNative) {
      const isElectron = Boolean(typeof window !== 'undefined' && window.lumiNative?.isElectron);
      setNativeOpenNotice(
        isElectron
          ? `Could not locate "${label}" on disk. Choose a folder via Export → Folder first.`
          : `Saved to ${label}. Direct folder opening works inside the desktop .EXE app.`
      );
      window.setTimeout(() => setNativeOpenNotice(null), 4500);
    }
  };

  const handleCanvasContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onOpenContextMenu || !currentPage) return;
    e.preventDefault();
    e.stopPropagation();

    const hit = resolveCellIndexFromCoords(e.clientX, e.clientY);
    const cellPhoto = hit ? currentPage.photos[hit.cellIdx] : null;
    if (hit && cellPhoto) {
      setSelectedCellIndex(hit.cellIdx);
    }
    const multiCount = selectedCellIndices.size;

    const items: ContextMenuItem[] = [];
    if (hit && cellPhoto) {
      items.push({
        id: 'hdr-cell',
        type: 'header',
        label: multiCount > 1 ? `${multiCount} Selected Cells` : cellPhoto.displayFilename,
      });
      items.push({
        id: 'cs-rotate-ccw',
        label: 'Rotate Left 90°',
        icon: <RotateCcw className="w-3.5 h-3.5" />,
        onSelect: () => handleRotateCellPhotoWithUndo(cellPhoto.id, -90),
      });
      items.push({
        id: 'cs-rotate-cw',
        label: 'Rotate Right 90°',
        icon: <RotateCw className="w-3.5 h-3.5" />,
        onSelect: () => handleRotateCellPhotoWithUndo(cellPhoto.id, 90),
      });
      items.push({
        id: 'cs-reset-crop',
        label: 'Reset Cell Zoom & Pan',
        icon: <Move className="w-3.5 h-3.5" />,
        onSelect: () => {
          pushUndoSnapshot();
          const cropKey = getContactSheetCellCropKey(currentPage.categoryId, cellPhoto.id);
          onUpdateCellCrop(cropKey, { zoom: 1, panX: 0, panY: 0 });
        },
      });
      items.push({ id: 'sep-cs1', type: 'separator' });
    }

    items.push({
      id: 'cs-smart-grid-slide',
      label: 'Smart Grid This Slide',
      icon: <Sparkles className="w-3.5 h-3.5 text-amber-400" />,
      onSelect: handleApplySmartGridCurrentSlide,
    });

    if (multiCount > 0) {
      items.push({
        id: 'cs-smart-extract',
        label: `Extract ${multiCount} Selected to Smart Slide`,
        icon: <Sparkles className="w-3.5 h-3.5 text-sky-400" />,
        onSelect: handleApplySmartGridToSelectedCells,
      });
    }

    if (hit && cellPhoto) {
      items.push({ id: 'sep-cs2', type: 'separator' });
      items.push({
        id: 'cs-remove-cell',
        label:
          multiCount > 1
            ? `Remove ${multiCount} Selected Cells`
            : 'Remove Photo from Slide',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        onSelect: () => {
          if (multiCount > 1) {
            handleDeleteSelectedCells();
          } else {
            handleRemovePhotoFromCell(hit.cellIdx, e);
          }
        },
      });
    }

    onOpenContextMenu(e, items);
  };

  const handleSlideContextMenu = (e: React.MouseEvent, pg: ContactSheetPage, idx: number) => {
    if (!onOpenContextMenu) return;
    e.preventDefault();
    e.stopPropagation();
    const isSel = selectedSlideKeys.has(pg.slideKey);
    onOpenContextMenu(e, [
      { id: 'hdr-slide', type: 'header', label: `Slide #${idx + 1} · ${pg.categoryName}` },
      {
        id: 'cs-slide-jump',
        label: 'Jump to Slide',
        icon: <Grid className="w-3.5 h-3.5" />,
        onSelect: () => navigateToSlide(idx),
      },
      {
        id: 'cs-slide-toggle-export',
        label: isSel ? 'Exclude from Export' : 'Include in Export',
        checked: isSel,
        onSelect: () => handleToggleSlideExport(idx, false, e),
      },
      { id: 'sep-sl', type: 'separator' },
      {
        id: 'cs-slide-select-all',
        label: 'Select All Slides',
        onSelect: handleSelectAllSlides,
      },
      {
        id: 'cs-slide-deselect-all',
        label: 'Deselect All Slides',
        onSelect: handleDeselectAllSlides,
      },
    ]);
  };

  const saveAllLabel =
    selectedPagesForExport.length === pages.length
      ? `Save All ${pages.length} Sheet${pages.length === 1 ? '' : 's'} (.JPG)`
      : `Save ${selectedPagesForExport.length} Selected Sheet${selectedPagesForExport.length === 1 ? '' : 's'} (.JPG)`;

  return (
    <div
      role={embedded ? 'region' : 'dialog'}
      aria-label="Contact Sheet Studio"
      data-testid="contact-sheet-modal"
      onDragEnter={(e) => {
        if (!onDropPhotosToScope) return;
        if (!hasPhotoDragPayload(e.dataTransfer) && !isInternalDragActive()) return;
        e.preventDefault();
        e.stopPropagation();
        if (!isWorkspaceDropActive) setIsWorkspaceDropActive(true);
      }}
      onDragOver={(e) => {
        if (!onDropPhotosToScope) return;
        if (!hasPhotoDragPayload(e.dataTransfer) && !isInternalDragActive()) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        if (!isWorkspaceDropActive) setIsWorkspaceDropActive(true);
      }}
      onDragLeave={(e) => {
        const next = e.relatedTarget as Node | null;
        if (!next || !e.currentTarget.contains(next)) {
          setIsWorkspaceDropActive(false);
        }
      }}
      onDrop={(e) => {
        if (!onDropPhotosToScope) return;
        if (!hasPhotoDragPayload(e.dataTransfer) && !isInternalDragActive()) return;
        e.preventDefault();
        e.stopPropagation();
        setIsWorkspaceDropActive(false);
        const ids = decodeDraggedPhotoIds(e.dataTransfer);
        clearActiveDraggedPhotoIds();
        if (ids.length > 0) {
          onDropPhotosToScope(ids);
        }
      }}
      className={
        embedded
          ? `flex-1 min-h-0 min-w-0 h-full w-full bg-[#0F1012] flex flex-col overflow-hidden select-none ${
              isWorkspaceDropActive ? 'ring-2 ring-inset ring-amber-400/70' : ''
            }`
          : 'fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 select-none'
      }
    >
      <div
        className={
          embedded
            ? 'flex-1 min-h-0 min-w-0 w-full h-full bg-[#0F1012] overflow-hidden flex flex-col'
            : 'w-full max-w-6xl bg-[#141518] border border-neutral-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh]'
        }
      >
        {/* 1. Decluttered Minimal Single-Bar Top Header */}
        <div className="h-11 px-4 bg-[#141518] border-b border-neutral-800/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-6 h-6 rounded-md bg-[#1B1D21] border border-neutral-800 flex items-center justify-center shrink-0">
              <Grid className="w-3.5 h-3.5 text-neutral-300" />
            </span>
            <h2 className="text-sm font-semibold text-white tracking-tight truncate">
              Contact Sheet Studio
            </h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="contact-sheet-undo-btn"
              disabled={undoStack.length === 0}
              onClick={handleUndoContactSheetChange}
              title="Undo (Ctrl+Z)"
              className="h-7 px-2.5 rounded-md bg-[#1B1D21] hover:bg-neutral-800 disabled:opacity-40 border border-neutral-700/80 text-[11px] font-medium text-neutral-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Undo</span>
            </button>

            <button
              type="button"
              data-testid="contact-sheet-redo-btn"
              disabled={redoStack.length === 0}
              onClick={handleRedoContactSheetChange}
              title="Redo (Ctrl+Shift+Z / Ctrl+Y)"
              className="h-7 px-2.5 rounded-md bg-[#1B1D21] hover:bg-neutral-800 disabled:opacity-40 border border-neutral-700/80 text-[11px] font-medium text-neutral-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <RotateCw className="w-3 h-3" />
              <span>Redo</span>
            </button>

            <button
              type="button"
              data-testid="contact-sheet-reset-default-btn"
              onClick={handleResetToDefault}
              title="Reset all sheets and settings to defaults"
              className="h-7 px-2.5 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-[11px] font-medium text-neutral-200 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset to Default</span>
            </button>

            {!embedded && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Contact Sheet Studio"
                title="Close"
                className="h-7 w-7 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-800 flex items-center justify-center transition-colors cursor-pointer ml-1"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Main 3-Column Body */}
        <div
          ref={modalBodyRef}
          className="flex-1 min-h-0 min-w-0 overflow-hidden flex flex-col lg:flex-row"
        >
          {/* 2. Left Sidebar (Compact 5-card layout fitting above the fold at 1440×900) */}
          <aside className="w-full lg:w-[278px] xl:w-[294px] shrink-0 bg-[#141518] border-b lg:border-b-0 lg:border-r border-neutral-800/80 p-2 space-y-1.5 overflow-y-auto">
            {/* Scope (Selected | Rules | Folder | All) */}
            <div
              data-testid="contact-sheet-scope-panel"
              className="p-2 rounded-lg bg-[#0F1012] border border-neutral-800/80 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-1 px-0.5">
                <span className="text-[10.5px] font-semibold text-neutral-200">
                  Scope
                </span>
                {isScopedSelection && scopeMode === 'selected' && (
                  <span className="text-[10px] font-medium text-amber-300 tabular-nums">
                    {scopedCount} photo{scopedCount === 1 ? '' : 's'}
                  </span>
                )}
              </div>

              {/* Primary Segmented Slider: [Selected |] Rules | Folder | All */}
              <div
                role="tablist"
                aria-label="Contact sheet scope"
                className={`grid gap-0.5 p-0.5 rounded-md bg-[#141518] border border-neutral-800 ${
                  isScopedSelection ? 'grid-cols-4' : 'grid-cols-3'
                }`}
              >
                {(isScopedSelection
                  ? ([
                      { id: 'selected', label: 'Selected' },
                      { id: 'rules', label: 'Rules' },
                      { id: 'folder', label: 'Folder' },
                      { id: 'all', label: 'All' },
                    ] as const)
                  : ([
                      { id: 'rules', label: 'Rules' },
                      { id: 'folder', label: 'Folder' },
                      { id: 'all', label: 'All' },
                    ] as const)
                ).map((tab) => {
                  const active = scopeMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-testid={`contact-sheet-scope-${tab.id}-btn`}
                      onClick={() => {
                        setScopeMode(tab.id);
                        setActivePageIndex(0);
                      }}
                      className={`h-6 px-1.5 rounded text-[10px] font-medium transition-colors cursor-pointer truncate ${
                        active
                          ? tab.id === 'selected'
                            ? 'bg-amber-500/20 text-amber-200 border border-amber-400/50'
                            : 'bg-[#1B1D21] text-white border border-neutral-700/80'
                          : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Compact Clear Selected button whenever Selected session tab exists */}
              {isScopedSelection && onClearScopedPhotoIds && (
                <button
                  type="button"
                  data-testid="contact-sheet-clear-scope-btn"
                  onClick={() => {
                    onClearScopedPhotoIds();
                    setScopeMode('rules');
                    setActivePageIndex(0);
                  }}
                  className="w-full h-6 px-2 rounded bg-[#141518] hover:bg-rose-950/40 border border-neutral-800 hover:border-rose-500/40 text-[10px] font-medium text-neutral-300 hover:text-rose-200 flex items-center justify-center gap-1 transition-colors cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                  <span>Clear Selected ({scopedCount})</span>
                </button>
              )}

              {/* Smoothly Expanding Secondary Panel for Rules (Tags | Camera | Rating) */}
              <div
                className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                  scopeMode === 'rules'
                    ? 'grid-rows-[1fr] opacity-100'
                    : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                }`}
              >
                <div className="overflow-hidden">
                  <div className="pt-1 space-y-1.5">
                    <div
                      role="tablist"
                      aria-label="Rule dimension"
                      className="grid grid-cols-3 gap-0.5 p-0.5 rounded-md bg-[#141518] border border-neutral-800/80"
                    >
                      {(
                        [
                          { id: 'tags', label: 'Tags' },
                          { id: 'camera', label: 'Camera' },
                          { id: 'rating', label: 'Rating' },
                        ] as const
                      ).map((dim) => {
                        const active = ruleDimension === dim.id;
                        return (
                          <button
                            key={dim.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            data-testid={`contact-sheet-rule-${dim.id}-btn`}
                            onClick={() => {
                              setRuleDimension(dim.id);
                              setActivePageIndex(0);
                            }}
                            className={`h-5 px-1 rounded text-[9.5px] font-medium transition-colors cursor-pointer ${
                              active
                                ? 'bg-neutral-800 text-white'
                                : 'text-neutral-500 hover:text-neutral-300'
                            }`}
                          >
                            {dim.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Batch toggle bar (All / Clear) */}
                    <div className="flex items-center justify-between px-0.5 text-[9.5px] text-neutral-500">
                      <span className="truncate">
                        {ruleDimension === 'tags'
                          ? localCategoryFilter.length === 0
                            ? 'All tags active'
                            : `${localCategoryFilter.length} selected`
                          : ruleDimension === 'camera'
                          ? localCameraFilter.length === 0
                            ? 'All cameras active'
                            : `${localCameraFilter.length} selected`
                          : localRatingFilter.length === 0
                          ? 'All ratings active'
                          : `${localRatingFilter.length} selected`}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (ruleDimension === 'tags') {
                              setLocalCategoryFilter(categories.map((c) => c.id));
                            } else if (ruleDimension === 'camera') {
                              setLocalCameraFilter(availableCameras.map((c) => c.name));
                            } else {
                              setLocalRatingFilter(availableRatings.map((r) => r.rating));
                            }
                            setActivePageIndex(0);
                          }}
                          className="hover:text-neutral-200 cursor-pointer"
                        >
                          All
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (ruleDimension === 'tags') setLocalCategoryFilter([]);
                            else if (ruleDimension === 'camera') setLocalCameraFilter([]);
                            else setLocalRatingFilter([]);
                            setActivePageIndex(0);
                          }}
                          className="hover:text-neutral-200 cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    {/* Row-based selectable & drag-paintable list */}
                    <div
                      data-testid={`contact-sheet-rules-list-${ruleDimension}`}
                      className="max-h-40 overflow-y-auto rounded-md border border-neutral-800/80 bg-[#141518] divide-y divide-neutral-800/50 select-none"
                    >
                      {ruleDimension === 'tags' &&
                        (categories.length === 0 ? (
                          <div className="px-2 py-2 text-[10px] text-neutral-500">
                            No tags created yet
                          </div>
                        ) : (
                          categories.map((cat) => {
                            const count = photos.filter(
                              (p) => !p.rejected && p.categoryIds.includes(cat.id)
                            ).length;
                            const active = localCategoryFilter.includes(cat.id);
                            return (
                              <div
                                key={cat.id}
                                role="option"
                                aria-selected={active}
                                onPointerDown={(e) => {
                                  if (e.button !== 0) return;
                                  e.preventDefault();
                                  const nextSel = !active;
                                  scopePaintRef.current = {
                                    active: true,
                                    dimension: 'tags',
                                    targetSelected: nextSel,
                                  };
                                  setLocalCategoryFilter((prev) =>
                                    nextSel
                                      ? Array.from(new Set([...prev, cat.id]))
                                      : prev.filter((id) => id !== cat.id)
                                  );
                                  setActivePageIndex(0);
                                }}
                                onPointerEnter={() => {
                                  const p = scopePaintRef.current;
                                  if (!p?.active || p.dimension !== 'tags') return;
                                  setLocalCategoryFilter((prev) =>
                                    p.targetSelected
                                      ? Array.from(new Set([...prev, cat.id]))
                                      : prev.filter((id) => id !== cat.id)
                                  );
                                  setActivePageIndex(0);
                                }}
                                className={`h-7 px-2 flex items-center justify-between gap-2 text-[10.5px] cursor-pointer transition-colors ${
                                  active
                                    ? 'bg-amber-500/12 text-white'
                                    : 'text-neutral-300 hover:bg-[#1B1D21]'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`w-3 h-3 rounded-[3px] border flex items-center justify-center shrink-0 ${
                                      active
                                        ? 'bg-amber-500 border-amber-400 text-neutral-950'
                                        : 'border-neutral-600 bg-transparent'
                                    }`}
                                  >
                                    {active && <Check className="w-2 h-2 stroke-[3]" />}
                                  </span>
                                  <span
                                    className="w-1.5 h-1.5 rounded-full shrink-0"
                                    style={{ backgroundColor: cat.color }}
                                  />
                                  <span className="truncate">{cat.name}</span>
                                </span>
                                <span className="text-[10px] text-neutral-500 tabular-nums shrink-0">
                                  {count}
                                </span>
                              </div>
                            );
                          })
                        ))}

                      {ruleDimension === 'camera' &&
                        (availableCameras.length === 0 ? (
                          <div className="px-2 py-2 text-[10px] text-neutral-500">
                            No camera metadata found
                          </div>
                        ) : (
                          availableCameras.map((cam) => {
                            const active = localCameraFilter.includes(cam.name);
                            return (
                              <div
                                key={cam.name}
                                role="option"
                                aria-selected={active}
                                onPointerDown={(e) => {
                                  if (e.button !== 0) return;
                                  e.preventDefault();
                                  const nextSel = !active;
                                  scopePaintRef.current = {
                                    active: true,
                                    dimension: 'camera',
                                    targetSelected: nextSel,
                                  };
                                  setLocalCameraFilter((prev) =>
                                    nextSel
                                      ? Array.from(new Set([...prev, cam.name]))
                                      : prev.filter((n) => n !== cam.name)
                                  );
                                  setActivePageIndex(0);
                                }}
                                onPointerEnter={() => {
                                  const p = scopePaintRef.current;
                                  if (!p?.active || p.dimension !== 'camera') return;
                                  setLocalCameraFilter((prev) =>
                                    p.targetSelected
                                      ? Array.from(new Set([...prev, cam.name]))
                                      : prev.filter((n) => n !== cam.name)
                                  );
                                  setActivePageIndex(0);
                                }}
                                className={`h-7 px-2 flex items-center justify-between gap-2 text-[10.5px] cursor-pointer transition-colors ${
                                  active
                                    ? 'bg-amber-500/12 text-white'
                                    : 'text-neutral-300 hover:bg-[#1B1D21]'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`w-3 h-3 rounded-[3px] border flex items-center justify-center shrink-0 ${
                                      active
                                        ? 'bg-amber-500 border-amber-400 text-neutral-950'
                                        : 'border-neutral-600 bg-transparent'
                                    }`}
                                  >
                                    {active && <Check className="w-2 h-2 stroke-[3]" />}
                                  </span>
                                  <span className="truncate">{cam.name}</span>
                                </span>
                                <span className="text-[10px] text-neutral-500 tabular-nums shrink-0">
                                  {cam.count}
                                </span>
                              </div>
                            );
                          })
                        ))}

                      {ruleDimension === 'rating' &&
                        (availableRatings.length === 0 ? (
                          <div className="px-2 py-2 text-[10px] text-neutral-500">
                            No rated photos
                          </div>
                        ) : (
                          availableRatings.map((item) => {
                            const active = localRatingFilter.includes(item.rating);
                            return (
                              <div
                                key={item.rating}
                                role="option"
                                aria-selected={active}
                                onPointerDown={(e) => {
                                  if (e.button !== 0) return;
                                  e.preventDefault();
                                  const nextSel = !active;
                                  scopePaintRef.current = {
                                    active: true,
                                    dimension: 'rating',
                                    targetSelected: nextSel,
                                  };
                                  setLocalRatingFilter((prev) =>
                                    nextSel
                                      ? Array.from(new Set([...prev, item.rating]))
                                      : prev.filter((r) => r !== item.rating)
                                  );
                                  setActivePageIndex(0);
                                }}
                                onPointerEnter={() => {
                                  const p = scopePaintRef.current;
                                  if (!p?.active || p.dimension !== 'rating') return;
                                  setLocalRatingFilter((prev) =>
                                    p.targetSelected
                                      ? Array.from(new Set([...prev, item.rating]))
                                      : prev.filter((r) => r !== item.rating)
                                  );
                                  setActivePageIndex(0);
                                }}
                                className={`h-7 px-2 flex items-center justify-between gap-2 text-[10.5px] cursor-pointer transition-colors ${
                                  active
                                    ? 'bg-amber-500/12 text-white'
                                    : 'text-neutral-300 hover:bg-[#1B1D21]'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`w-3 h-3 rounded-[3px] border flex items-center justify-center shrink-0 ${
                                      active
                                        ? 'bg-amber-500 border-amber-400 text-neutral-950'
                                        : 'border-neutral-600 bg-transparent'
                                    }`}
                                  >
                                    {active && <Check className="w-2 h-2 stroke-[3]" />}
                                  </span>
                                  <span className="truncate">{item.label}</span>
                                </span>
                                <span className="text-[10px] text-neutral-500 tabular-nums shrink-0">
                                  {item.count}
                                </span>
                              </div>
                            );
                          })
                        ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Smoothly Expanding Hierarchical Folder Tree (Non-Empty Folders Only, No Files) */}
              <div
                className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                  scopeMode === 'folder'
                    ? 'grid-rows-[1fr] opacity-100'
                    : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                }`}
              >
                <div className="overflow-hidden">
                  <div
                    data-testid="contact-sheet-folder-scope-list"
                    className="pt-1 space-y-1"
                  >
                    <div className="flex items-center justify-between px-0.5 text-[9.5px] text-neutral-500">
                      <span>
                        {localFolderFilter.length === 0
                          ? `All folders (${flatVisibleFolderIds.length})`
                          : `${localFolderFilter.length} selected`}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setLocalFolderFilter(flatVisibleFolderIds);
                            setActivePageIndex(0);
                          }}
                          className="hover:text-neutral-200 cursor-pointer"
                        >
                          All
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setLocalFolderFilter([]);
                            setActivePageIndex(0);
                          }}
                          className="hover:text-neutral-200 cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    <div className="max-h-44 overflow-y-auto rounded-md border border-neutral-800/80 bg-[#141518] py-0.5 select-none">
                      {folderScopeTree.length === 0 ? (
                        <div className="px-2 py-2 text-[10px] text-neutral-500">
                          No folders contain photos
                        </div>
                      ) : (
                        (() => {
                          const renderFolderNode = (
                            node: FolderScopeNode,
                            depth: number
                          ): React.ReactNode => {
                            const isExpanded = expandedFolderIds.has(node.source.id);
                            const hasChildren = node.children.length > 0;
                            const active = localFolderFilter.includes(node.source.id);
                            return (
                              <React.Fragment key={node.source.id}>
                                <div
                                  role="treeitem"
                                  aria-selected={active}
                                  style={{ paddingLeft: `${6 + depth * 12}px` }}
                                  onPointerDown={(e) => {
                                    if (e.button !== 0) return;
                                    if ((e.target as HTMLElement).closest('[data-folder-chevron]')) {
                                      return;
                                    }
                                    e.preventDefault();
                                    const nextSel = !active;
                                    scopePaintRef.current = {
                                      active: true,
                                      dimension: 'folder',
                                      targetSelected: nextSel,
                                    };
                                    setLocalFolderFilter((prev) =>
                                      nextSel
                                        ? Array.from(new Set([...prev, node.source.id]))
                                        : prev.filter((id) => id !== node.source.id)
                                    );
                                    setActivePageIndex(0);
                                  }}
                                  onPointerEnter={() => {
                                    const p = scopePaintRef.current;
                                    if (!p?.active || p.dimension !== 'folder') return;
                                    setLocalFolderFilter((prev) =>
                                      p.targetSelected
                                        ? Array.from(new Set([...prev, node.source.id]))
                                        : prev.filter((id) => id !== node.source.id)
                                    );
                                    setActivePageIndex(0);
                                  }}
                                  className={`h-7 pr-2 flex items-center justify-between gap-1.5 text-[10.5px] cursor-pointer transition-colors ${
                                    active
                                      ? 'bg-amber-500/12 text-white'
                                      : 'text-neutral-300 hover:bg-[#1B1D21]'
                                  }`}
                                >
                                  <span className="flex items-center gap-1 min-w-0">
                                    {hasChildren ? (
                                      <button
                                        type="button"
                                        data-folder-chevron="true"
                                        aria-label={isExpanded ? 'Collapse folder' : 'Expand folder'}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setExpandedFolderIds((prev) => {
                                            const next = new Set(prev);
                                            if (next.has(node.source.id)) next.delete(node.source.id);
                                            else next.add(node.source.id);
                                            return next;
                                          });
                                        }}
                                        className="w-3.5 h-3.5 flex items-center justify-center text-neutral-500 hover:text-neutral-200 cursor-pointer shrink-0"
                                      >
                                        {isExpanded ? (
                                          <ChevronDown className="w-3 h-3" />
                                        ) : (
                                          <ChevronRight className="w-3 h-3" />
                                        )}
                                      </button>
                                    ) : (
                                      <span className="w-3.5 shrink-0" />
                                    )}
                                    <Folder className="w-3 h-3 text-neutral-400 shrink-0" />
                                    <span className="truncate">{node.source.name}</span>
                                  </span>
                                  <span className="text-[10px] text-neutral-500 tabular-nums shrink-0">
                                    {node.totalCount}
                                  </span>
                                </div>
                                {hasChildren &&
                                  isExpanded &&
                                  node.children.map((ch) => renderFolderNode(ch, depth + 1))}
                              </React.Fragment>
                            );
                          };
                          return folderScopeTree.map((root) => renderFolderNode(root, 0));
                        })()
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Canvas Aspect Ratio */}
            <div className="p-1.5 rounded-lg bg-[#0F1012] border border-neutral-800/80 space-y-1">
              <div className="text-[10.5px] font-semibold text-neutral-200 px-0.5">
                Canvas Aspect Ratio
              </div>

              <div className="grid grid-cols-2 gap-1">
                {ASPECT_RATIO_PRESETS.map((preset) => {
                  const active = activeAspectPreset.id === preset.id;
                  const shortLabel = ASPECT_SHORT_LABELS[preset.id] || preset.label;
                  const scaled = scalePresetToResolution(
                    preset.width,
                    preset.height,
                    exportResolutionIdx
                  );
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`aspect-preset-btn-${preset.id}`}
                      onClick={() => applyAspectChoice(preset)}
                      className={`px-2 py-1 rounded-md border text-left flex items-center gap-1.5 transition-colors cursor-pointer ${
                        active
                          ? 'bg-amber-500/12 border-amber-400/70 text-white'
                          : 'bg-[#141518] border-neutral-800/90 text-neutral-300 hover:border-neutral-700'
                      }`}
                    >
                      <AspectWireframeIcon
                        width={preset.width}
                        height={preset.height}
                        active={active}
                      />
                      <span className="min-w-0 flex flex-col">
                        <span className="text-[10.5px] font-medium leading-tight truncate">
                          {shortLabel}
                        </span>
                        <span
                          data-testid={`aspect-preset-dims-${preset.id}`}
                          className="text-[9.5px] text-neutral-500 leading-tight tabular-nums"
                        >
                          {scaled.width}×{scaled.height}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="pt-0.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    data-testid="custom-aspect-ratio-btn"
                    onClick={() =>
                      applyAspectChoice(buildCustomAspectRatioPreset(customAspectW, customAspectH))
                    }
                    className={`text-[10.5px] font-medium transition-colors cursor-pointer ${
                      activeAspectPreset.id === 'custom'
                        ? 'text-amber-300'
                        : 'text-neutral-300 hover:text-white'
                    }`}
                  >
                    Custom Aspect Ratio
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] text-neutral-400">Apply globally</span>
                    <PillSwitch
                      checked={applyAspectGlobally}
                      testId="contact-sheet-aspect-global-toggle"
                      ariaLabel="Apply Aspect Ratio globally to all sheets"
                      onChange={() => {
                        pushUndoSnapshot();
                        setApplyAspectGlobally((v) => !v);
                      }}
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <div className="flex items-center gap-1 min-w-0">
                    <input
                      type="number"
                      min={1}
                      max={6000}
                      aria-label="Custom aspect ratio width"
                      value={customAspectW}
                      onChange={(e) => {
                        const w = Math.max(1, Number(e.target.value) || 1);
                        setCustomAspectW(w);
                        applyAspectChoice(buildCustomAspectRatioPreset(w, customAspectH));
                      }}
                      className="w-12 h-6 px-1.5 text-[11px] tabular-nums bg-[#141518] border border-neutral-800 rounded text-white text-center focus:outline-none focus:border-amber-500/70"
                    />
                    <button
                      type="button"
                      data-testid="swap-custom-aspect-btn"
                      aria-label="Swap custom aspect ratio width and height"
                      title="Swap width and height"
                      onClick={() => {
                        const nextW = customAspectH;
                        const nextH = customAspectW;
                        setCustomAspectW(nextW);
                        setCustomAspectH(nextH);
                        applyAspectChoice(buildCustomAspectRatioPreset(nextW, nextH));
                      }}
                      className="w-5 h-5 rounded text-neutral-400 hover:text-amber-300 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3 h-3" />
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={6000}
                      aria-label="Custom aspect ratio height"
                      value={customAspectH}
                      onChange={(e) => {
                        const h = Math.max(1, Number(e.target.value) || 1);
                        setCustomAspectH(h);
                        applyAspectChoice(buildCustomAspectRatioPreset(customAspectW, h));
                      }}
                      className="w-12 h-6 px-1.5 text-[11px] tabular-nums bg-[#141518] border border-neutral-800 rounded text-white text-center focus:outline-none focus:border-amber-500/70"
                    />
                  </div>
                  <span
                    data-testid="custom-aspect-dims-readout"
                    className="text-[10.5px] text-neutral-500 tabular-nums truncate"
                  >
                    {customScaledDims.width}×{customScaledDims.height}
                  </span>
                </div>
              </div>
            </div>

            {/* Cell Layout: 3-Way Segmented Slider (Matrix | Smart Grid | Justified) */}
            <div
              data-testid="smart-grid-panel"
              className="p-2 rounded-lg bg-[#0F1012] border border-neutral-800/80 space-y-2"
            >
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="text-[10.5px] font-semibold text-neutral-200">
                  Cell Layout
                </span>
                <span className="text-[9.5px] font-medium text-neutral-500">
                  {currentPage?.layoutMode === 'justified'
                    ? 'Active: Justified'
                    : currentPage?.layoutMode === 'smart'
                    ? 'Active: Smart Grid'
                    : 'Active: Matrix'}
                </span>
              </div>

              <div
                role="tablist"
                aria-label="Cell Layout mode"
                data-testid="cell-layout-mode-slider"
                className="relative grid grid-cols-3 bg-[#141518] border border-neutral-800 rounded-md p-0.5"
              >
                <SlidingIndicator
                  activeSelector='button[aria-selected="true"]'
                  dependencyKey={layoutModeTab}
                  className="rounded bg-[#1B1D21] border border-neutral-700/75"
                />
                {(
                  [
                    { id: 'matrix', label: 'Matrix' },
                    { id: 'smart', label: 'Smart Grid' },
                    { id: 'justified', label: 'Justified' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    role="tab"
                    data-testid={`cell-layout-tab-${mode.id}`}
                    aria-selected={layoutModeTab === mode.id}
                    onClick={() => setLayoutModeTab(mode.id)}
                    className={`relative z-10 py-1 rounded text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      layoutModeTab === mode.id
                        ? 'text-white'
                        : 'text-neutral-400 hover:text-neutral-200'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              {/* Mode 1: Matrix */}
              {layoutModeTab === 'matrix' && (
                <div className="space-y-1.5 pt-0.5">
                  <div className="grid grid-cols-3 gap-1">
                    {GRID_PRESETS.map((g) => {
                      const active =
                        currentPage?.layoutMode !== 'justified' &&
                        activeGridPreset.id === g.id &&
                        activeGridPreset.cols === g.cols &&
                        activeGridPreset.rows === g.rows;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => applyGridChoice(g)}
                          className={`py-0.5 rounded-md border text-[11px] font-medium tabular-nums transition-colors cursor-pointer ${
                            active
                              ? 'bg-amber-500/12 border-amber-400/70 text-white'
                              : 'bg-[#141518] border-neutral-800/90 text-neutral-300 hover:border-neutral-700'
                          }`}
                        >
                          {g.cols}×{g.rows}
                        </button>
                      );
                    })}
                  </div>

                  <div className="pt-0.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        data-testid="custom-grid-preset-btn"
                        onClick={() =>
                          applyGridChoice(buildCustomGridPreset(customGridCols, customGridRows))
                        }
                        className={`text-[10.5px] font-medium transition-colors cursor-pointer ${
                          activeGridPreset.id === 'custom' &&
                          currentPage?.layoutMode !== 'justified'
                            ? 'text-amber-300'
                            : 'text-neutral-300 hover:text-white'
                        }`}
                      >
                        Custom Grid Matrix
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] text-neutral-400">Apply globally</span>
                        <PillSwitch
                          checked={applyGridGlobally}
                          testId="contact-sheet-grid-global-toggle"
                          ariaLabel="Apply Grid Matrix globally to all sheets"
                          onChange={() => {
                            pushUndoSnapshot();
                            setApplyGridGlobally((v) => !v);
                          }}
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] text-neutral-500">Cols:</span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        aria-label="Custom grid columns"
                        value={customGridCols}
                        onChange={(e) => {
                          const c = Math.min(10, Math.max(1, Number(e.target.value) || 1));
                          setCustomGridCols(c);
                          applyGridChoice(buildCustomGridPreset(c, customGridRows));
                        }}
                        className="w-11 h-6 px-1 text-[11px] tabular-nums bg-[#141518] border border-neutral-800 rounded text-white text-center focus:outline-none focus:border-amber-500/70"
                      />
                      <button
                        type="button"
                        data-testid="swap-custom-grid-btn"
                        aria-label="Swap custom grid columns and rows"
                        title="Swap columns and rows"
                        onClick={() => {
                          const nextCols = customGridRows;
                          const nextRows = customGridCols;
                          setCustomGridCols(nextCols);
                          setCustomGridRows(nextRows);
                          applyGridChoice(buildCustomGridPreset(nextCols, nextRows));
                        }}
                        className="w-5 h-5 rounded text-neutral-400 hover:text-amber-300 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                      >
                        <ArrowLeftRight className="w-3 h-3" />
                      </button>
                      <span className="text-[10px] text-neutral-500">Rows:</span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        aria-label="Custom grid rows"
                        value={customGridRows}
                        onChange={(e) => {
                          const r = Math.min(10, Math.max(1, Number(e.target.value) || 1));
                          setCustomGridRows(r);
                          applyGridChoice(buildCustomGridPreset(customGridCols, r));
                        }}
                        className="w-11 h-6 px-1 text-[11px] tabular-nums bg-[#141518] border border-neutral-800 rounded text-white text-center focus:outline-none focus:border-amber-500/70"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Mode 2: Smart Grid */}
              {layoutModeTab === 'smart' && (
                <div className="space-y-1.5 pt-0.5">
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <label
                      htmlFor="smart-grid-max-per-slide"
                      className="text-[10.5px] text-neutral-300"
                    >
                      Max Photos / Slide
                    </label>
                    <input
                      id="smart-grid-max-per-slide"
                      type="number"
                      min={1}
                      max={25}
                      data-testid="smart-grid-max-per-slide-input"
                      value={smartGridMaxPerSlide}
                      onChange={(e) =>
                        setSmartGridMaxPerSlide(
                          Math.min(25, Math.max(1, Number(e.target.value) || 1))
                        )
                      }
                      className="w-12 h-6 px-1 text-[11px] tabular-nums bg-[#141518] border border-neutral-800 rounded text-white text-center focus:outline-none focus:border-amber-500/70"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      data-testid="apply-smart-grid-this-slide-btn"
                      onClick={() => void handleApplySmartGridCurrentSlide()}
                      className="py-1 px-2 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-neutral-200 text-[10.5px] font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />
                      <span>Apply to this slide</span>
                    </button>

                    <button
                      type="button"
                      data-testid="apply-smart-grid-all-slides-btn"
                      onClick={() => void handleApplySmartGridAllSlides()}
                      className="py-1 px-2 rounded-md bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/45 text-amber-200 text-[10.5px] font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />
                      <span>Apply to all slides</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    data-testid="apply-smart-grid-selected-btn"
                    disabled={selectedCellIndices.size === 0}
                    onClick={() => void handleApplySmartGridToSelectedCells()}
                    title="Ctrl+Click collage cells to select them, then extract into a Smart Grid slide"
                    className={`w-full py-1 px-2 rounded-md border text-[10.5px] font-medium flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
                      selectedCellIndices.size > 0
                        ? 'bg-amber-500 hover:bg-amber-400 text-neutral-950 border-amber-400 font-semibold cursor-pointer'
                        : 'bg-[#141518] text-neutral-500 border-neutral-800 opacity-60 cursor-not-allowed'
                    }`}
                  >
                    <Grid className="w-3 h-3 shrink-0" />
                    <span>
                      Selected Cells
                      {selectedCellIndices.size > 0 ? ` (${selectedCellIndices.size})` : ''}
                    </span>
                  </button>
                </div>
              )}

              {/* Mode 3: Justified (Lightroom-style no-crop row justification) */}
              {layoutModeTab === 'justified' && (
                <div className="space-y-1.5 pt-0.5">
                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="flex items-center justify-between gap-1.5 px-1.5 py-1 rounded-md bg-[#141518] border border-neutral-800/80">
                      <label
                        htmlFor="justified-min-per-slide"
                        className="text-[10px] text-neutral-400 whitespace-nowrap"
                      >
                        Min / Slide
                      </label>
                      <input
                        id="justified-min-per-slide"
                        type="number"
                        min={1}
                        max={justifiedMaxPerSlide}
                        data-testid="justified-min-cells-input"
                        value={justifiedMinPerSlide}
                        onChange={(e) => {
                          const v = Math.min(25, Math.max(1, Number(e.target.value) || 1));
                          setJustifiedMinPerSlide(v);
                          if (v > justifiedMaxPerSlide) setJustifiedMaxPerSlide(v);
                        }}
                        className="w-10 h-5 px-1 text-[11px] tabular-nums bg-[#0F1012] border border-neutral-800 rounded text-white text-center focus:outline-none focus:border-amber-500/70"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-1.5 px-1.5 py-1 rounded-md bg-[#141518] border border-neutral-800/80">
                      <label
                        htmlFor="justified-max-per-slide"
                        className="text-[10px] text-neutral-400 whitespace-nowrap"
                      >
                        Max / Slide
                      </label>
                      <input
                        id="justified-max-per-slide"
                        type="number"
                        min={justifiedMinPerSlide}
                        max={25}
                        data-testid="justified-max-cells-input"
                        value={justifiedMaxPerSlide}
                        onChange={(e) => {
                          const v = Math.min(25, Math.max(1, Number(e.target.value) || 1));
                          setJustifiedMaxPerSlide(v);
                          if (v < justifiedMinPerSlide) setJustifiedMinPerSlide(v);
                        }}
                        className="w-10 h-5 px-1 text-[11px] tabular-nums bg-[#0F1012] border border-neutral-800 rounded text-white text-center focus:outline-none focus:border-amber-500/70"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      data-testid="apply-justified-this-slide-btn"
                      onClick={() => void handleApplyJustifiedCurrentSlide()}
                      className="py-1 px-2 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-neutral-200 text-[10.5px] font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <span>Apply to this slide</span>
                    </button>

                    <button
                      type="button"
                      data-testid="apply-justified-all-slides-btn"
                      onClick={() => void handleApplyJustifiedAllSlides()}
                      className="py-1 px-2 rounded-md bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/45 text-amber-200 text-[10.5px] font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <span>Apply to all slides</span>
                    </button>
                  </div>
                  <p className="text-[9.5px] text-neutral-500 px-0.5 leading-snug">
                    No-crop rows preserving every photo&apos;s aspect ratio within min–max cells per slide.
                  </p>
                </div>
              )}
            </div>

            {/* Display Options (Isolated from Cell Layout Mode) */}
            <div
              data-testid="contact-sheet-display-panel"
              className="p-1.5 rounded-lg bg-[#0F1012] border border-neutral-800/80 space-y-1"
            >
              {/* Show filename toggle + compact Outline/Blur style switch */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <PillSwitch
                    checked={showFilenameOnSheet}
                    testId="toggle-show-filename-checkbox"
                    ariaLabel="Show filename"
                    onChange={() => setShowFilenameOnSheet((v) => !v)}
                  />
                  <span className="text-[11px] font-medium text-neutral-200 truncate">
                    Show filename
                  </span>
                </div>
                <div
                  role="group"
                  aria-label="Filename overlay style"
                  className={`grid grid-cols-2 bg-[#141518] border border-neutral-800 rounded-md p-0.5 shrink-0 transition-opacity ${
                    showFilenameOnSheet ? 'opacity-100' : 'opacity-40 pointer-events-none'
                  }`}
                >
                  <button
                    type="button"
                    data-testid="filename-style-blur-btn"
                    disabled={!showFilenameOnSheet}
                    onClick={() => {
                      pushUndoSnapshot();
                      setFilenameStyle('blur');
                    }}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                      filenameStyle === 'blur'
                        ? 'bg-[#1B1D21] text-white border border-neutral-700/70'
                        : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                    }`}
                  >
                    Blur
                  </button>
                  <button
                    type="button"
                    data-testid="filename-style-outline-btn"
                    disabled={!showFilenameOnSheet}
                    onClick={() => {
                      pushUndoSnapshot();
                      setFilenameStyle('outline');
                    }}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                      filenameStyle === 'outline'
                        ? 'bg-[#1B1D21] text-white border border-neutral-700/70'
                        : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                    }`}
                  >
                    Outline
                  </button>
                </div>
              </div>

              {/* Cell Fit Mode segmented control */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-neutral-400">Cell Fit Mode</span>
                <div
                  role="group"
                  aria-label="Cell Fit Mode"
                  className="grid grid-cols-2 bg-[#141518] border border-neutral-800 rounded-md p-0.5 w-32"
                >
                  <button
                    type="button"
                    onClick={() => applyFitChoice('cover')}
                    className={`py-0.5 rounded text-[10.5px] font-medium transition-colors cursor-pointer ${
                      activeFitMode === 'cover'
                        ? 'bg-[#1B1D21] text-white border border-neutral-700/70'
                        : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                    }`}
                  >
                    Fit
                  </button>
                  <button
                    type="button"
                    onClick={() => applyFitChoice('contain')}
                    className={`py-0.5 rounded text-[10.5px] font-medium transition-colors cursor-pointer ${
                      activeFitMode === 'contain'
                        ? 'bg-[#1B1D21] text-white border border-neutral-700/70'
                        : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                    }`}
                  >
                    Contain
                  </button>
                </div>
              </div>
            </div>

            {/* Collapsible Border Card (Non-overlaying spacing that resizes photos proportionally) */}
            <div
              data-testid="border-panel"
              className="p-2.5 rounded-lg bg-[#0F1012] border border-neutral-800/80"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <PillSwitch
                    checked={activeBorderConfig.enabled}
                    testId="border-toggle-switch"
                    ariaLabel="Enable Border"
                    onChange={() =>
                      updateBorderConfig((prev) => ({ ...prev, enabled: !prev.enabled }))
                    }
                  />
                  <span className="text-[11px] font-semibold text-neutral-200 truncate">
                    Border
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[10px] text-neutral-400">Apply globally</span>
                  <PillSwitch
                    checked={applyBorderGlobally}
                    testId="border-apply-globally-switch"
                    ariaLabel="Apply border settings globally to all slides"
                    onChange={() => {
                      setApplyBorderGlobally((prev) => {
                        const next = !prev;
                        if (next) {
                          updateSlideOverrides((ovPrev) => {
                            let changed = false;
                            const cleaned: Record<string, ContactSheetSlideOverride> = {};
                            for (const [k, ov] of Object.entries(ovPrev)) {
                              if (ov && ov.borderConfig !== undefined) {
                                changed = true;
                                const copy = { ...ov };
                                delete copy.borderConfig;
                                cleaned[k] = copy;
                              } else if (ov) {
                                cleaned[k] = ov;
                              }
                            }
                            return changed ? cleaned : ovPrev;
                          });
                        }
                        return next;
                      });
                    }}
                  />
                </div>
              </div>

              <div className="st-collapse" data-open={activeBorderConfig.enabled ? 'true' : 'false'}>
                <div className="st-collapse-inner">
                  <div className="pt-2.5 space-y-2.5">

                    {/* Border Color: Black / White / Custom */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-medium text-neutral-400 shrink-0">
                        Color
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          data-testid="border-color-black-btn"
                          onClick={() =>
                            updateBorderConfig((prev) => ({ ...prev, color: '#000000' }))
                          }
                          className={`h-6 px-2 rounded-md border text-[10.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                            activeBorderConfig.color.toLowerCase() === '#000000'
                              ? 'bg-[#1B1D21] border-amber-400/70 text-white'
                              : 'bg-[#141518] border-neutral-800 text-neutral-400 hover:text-neutral-200'
                          }`}
                        >
                          <span className="w-2.5 h-2.5 rounded-full bg-black border border-neutral-500 shrink-0" />
                          <span>Black</span>
                        </button>
                        <button
                          type="button"
                          data-testid="border-color-white-btn"
                          onClick={() =>
                            updateBorderConfig((prev) => ({ ...prev, color: '#FFFFFF' }))
                          }
                          className={`h-6 px-2 rounded-md border text-[10.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                            activeBorderConfig.color.toLowerCase() === '#ffffff'
                              ? 'bg-[#1B1D21] border-amber-400/70 text-white'
                              : 'bg-[#141518] border-neutral-800 text-neutral-400 hover:text-neutral-200'
                          }`}
                        >
                          <span className="w-2.5 h-2.5 rounded-full bg-white border border-neutral-400 shrink-0" />
                          <span>White</span>
                        </button>
                        <label
                          title="Choose custom border color"
                          className={`h-6 w-7 rounded-md border flex items-center justify-center cursor-pointer overflow-hidden shrink-0 ${
                            activeBorderConfig.color.toLowerCase() !== '#000000' &&
                            activeBorderConfig.color.toLowerCase() !== '#ffffff'
                              ? 'border-amber-400/70 ring-1 ring-amber-400/30'
                              : 'border-neutral-700 hover:border-neutral-500'
                          }`}
                          style={{ backgroundColor: activeBorderConfig.color }}
                        >
                          <input
                            type="color"
                            data-testid="border-color-picker"
                            aria-label="Custom border color"
                            value={
                              /^#[0-9a-fA-F]{6}$/.test(activeBorderConfig.color)
                                ? activeBorderConfig.color
                                : '#000000'
                            }
                            onChange={(e) =>
                              updateBorderConfig((prev) => ({ ...prev, color: e.target.value }))
                            }
                            className="opacity-0 w-full h-full cursor-pointer"
                          />
                        </label>
                      </div>
                    </div>

                    {/* Border Scope: Cells Only vs All Edges (outer margin) */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-medium text-neutral-400 shrink-0">
                        Apply To
                      </span>
                      <div
                        role="group"
                        aria-label="Border scope"
                        className="grid grid-cols-2 bg-[#141518] border border-neutral-800 rounded-md p-0.5 flex-1 max-w-[168px]"
                      >
                        <button
                          type="button"
                          data-testid="border-scope-cells"
                          onClick={() =>
                            updateBorderConfig((prev) => ({ ...prev, scope: 'cells' }))
                          }
                          className={`py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                            activeBorderConfig.scope === 'cells'
                              ? 'bg-[#1B1D21] text-white border border-neutral-700/70'
                              : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                          }`}
                        >
                          Cells Only
                        </button>
                        <button
                          type="button"
                          data-testid="border-scope-all"
                          onClick={() =>
                            updateBorderConfig((prev) => ({ ...prev, scope: 'all' }))
                          }
                          className={`py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                            activeBorderConfig.scope === 'all'
                              ? 'bg-[#1B1D21] text-white border border-neutral-700/70'
                              : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                          }`}
                        >
                          All Edges
                        </button>
                      </div>
                    </div>

                    {/* Border Thickness Slider */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-medium text-neutral-400">Thickness</span>
                        <span className="font-mono text-neutral-300 tabular-nums">
                          {activeBorderConfig.thickness} px
                        </span>
                      </div>
                      <input
                        type="range"
                        data-testid="border-thickness-slider"
                        aria-label="Border thickness"
                        min={1}
                        max={48}
                        step={1}
                        value={activeBorderConfig.thickness}
                        onChange={(e) =>
                          updateBorderConfig((prev) => ({
                            ...prev,
                            thickness: Math.max(1, Math.min(48, Number(e.target.value) || 1)),
                          }))
                        }
                        className="w-full h-1.5 rounded-lg appearance-none bg-neutral-800 accent-amber-400 cursor-pointer"
                      />
                    </div>

                    {/* Round Edges Slider */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-medium text-neutral-400">Round Edges</span>
                        <span className="font-mono text-neutral-300 tabular-nums">
                          {activeBorderConfig.cornerRadius ?? 0} px
                        </span>
                      </div>
                      <input
                        type="range"
                        data-testid="border-corner-radius-slider"
                        aria-label="Border round edges"
                        min={0}
                        max={64}
                        step={1}
                        value={activeBorderConfig.cornerRadius ?? 0}
                        onChange={(e) =>
                          updateBorderConfig((prev) => ({
                            ...prev,
                            cornerRadius: Math.max(0, Math.min(64, Number(e.target.value) || 0)),
                          }))
                        }
                        className="w-full h-1.5 rounded-lg appearance-none bg-neutral-800 accent-amber-400 cursor-pointer"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Collapsible Watermark Card (directly above Output & Resolution) */}
            <div
              data-testid="watermark-panel"
              className="p-2.5 rounded-lg bg-[#0F1012] border border-neutral-800/80"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <PillSwitch
                    checked={watermark.enabled}
                    testId="watermark-toggle-switch"
                    ariaLabel="Enable Watermark"
                    onChange={() =>
                      setWatermark((prev) => ({ ...prev, enabled: !prev.enabled }))
                    }
                  />
                  <span className="text-[11px] font-semibold text-neutral-200 truncate">
                    Watermark
                  </span>
                </div>
                {watermark.enabled && (
                  <span className="text-[10px] font-mono text-amber-300 tabular-nums shrink-0">
                    {watermark.opacity}%
                  </span>
                )}
              </div>

              <div className="st-collapse" data-open={watermark.enabled ? 'true' : 'false'}>
                <div className="st-collapse-inner">
                  <div className="pt-2.5 pb-2 space-y-2.5">
                    {/* Watermark Text */}
                    <div className="space-y-1">
                      <label
                        htmlFor="cs-watermark-text"
                        className="text-[10px] font-medium text-neutral-400 block"
                      >
                        Watermark Text
                      </label>
                      <input
                        id="cs-watermark-text"
                        data-testid="watermark-text-input"
                        type="text"
                        value={watermark.text}
                        placeholder="© Studio Name"
                        onChange={(e) =>
                          setWatermark((prev) => ({ ...prev, text: e.target.value }))
                        }
                        className="w-full h-7 px-2 rounded-md bg-[#141518] border border-neutral-800 text-[11px] text-white placeholder:text-neutral-500 focus:outline-none focus:border-amber-500/70"
                      />
                    </div>

                    {/* Font Dropdown + Outline Checkbox */}
                    <div className="flex items-center gap-2">
                      <div className="flex-1 min-w-0 space-y-1">
                        <label
                          htmlFor="cs-watermark-font"
                          className="text-[10px] font-medium text-neutral-400 block"
                        >
                          Font
                        </label>
                        <select
                          id="cs-watermark-font"
                          data-testid="watermark-font-select"
                          value={watermark.fontFamily}
                          onChange={(e) =>
                            setWatermark((prev) => ({ ...prev, fontFamily: e.target.value }))
                          }
                          className="w-full h-7 px-1.5 rounded-md bg-[#141518] border border-neutral-800 text-[11px] text-neutral-100 focus:outline-none focus:border-amber-500/70 cursor-pointer"
                        >
                          {watermarkFonts.map((fam) => (
                            <option key={fam} value={fam}>
                              {fam}
                            </option>
                          ))}
                        </select>
                      </div>

                      <label className="flex items-center gap-1.5 pt-4 text-[10.5px] font-medium text-neutral-300 shrink-0 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          data-testid="watermark-outline-checkbox"
                          checked={watermark.outline}
                          onChange={(e) =>
                            setWatermark((prev) => ({ ...prev, outline: e.target.checked }))
                          }
                          className="w-3.5 h-3.5 rounded accent-amber-500 cursor-pointer"
                        />
                        <span>Outline</span>
                      </label>
                    </div>

                    {/* Position Selector */}
                    <div className="space-y-1">
                      <span className="text-[10px] font-medium text-neutral-400 block">
                        Position
                      </span>
                      <div
                        role="group"
                        aria-label="Watermark position"
                        className="grid grid-cols-4 gap-0.5 bg-[#141518] border border-neutral-800 rounded-md p-0.5"
                      >
                        {WATERMARK_POSITION_OPTIONS.map((opt) => {
                          const active = watermark.position === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              data-testid={`watermark-pos-${opt.id}`}
                              onClick={() =>
                                setWatermark((prev) => ({ ...prev, position: opt.id }))
                              }
                              className={`py-0.5 rounded text-[9.5px] font-medium st-seg-btn cursor-pointer ${
                                active
                                  ? 'bg-[#1B1D21] text-white border border-neutral-700/80'
                                  : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Opacity & Size Scale Sliders */}
                    <div className="grid grid-cols-2 gap-2.5 pt-0.5 pb-0.5">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-neutral-400">Opacity</span>
                          <span className="font-mono text-neutral-200 tabular-nums">
                            {watermark.opacity}%
                          </span>
                        </div>
                        <input
                          type="range"
                          data-testid="watermark-opacity-slider"
                          aria-label="Watermark opacity"
                          min={5}
                          max={100}
                          step={1}
                          value={watermark.opacity}
                          onChange={(e) =>
                            setWatermark((prev) => ({
                              ...prev,
                              opacity: Number(e.target.value),
                            }))
                          }
                          className="w-full h-4 accent-amber-500 cursor-pointer block m-0"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-neutral-400">Size</span>
                          <span className="font-mono text-neutral-200 tabular-nums">
                            {Math.round(watermark.sizeScale * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          data-testid="watermark-size-slider"
                          aria-label="Watermark size scale"
                          min={0.5}
                          max={2.0}
                          step={0.05}
                          value={watermark.sizeScale}
                          onChange={(e) =>
                            setWatermark((prev) => ({
                              ...prev,
                              sizeScale: Number(e.target.value),
                            }))
                          }
                          className="w-full h-4 accent-amber-500 cursor-pointer block m-0"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Output Directory & Export Resolution */}
            <div
              data-testid="output-resolution-panel"
              className="p-2.5 rounded-lg bg-[#0F1012] border border-neutral-800/80 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-neutral-200">
                  Output &amp; Resolution
                </span>
                <span
                  data-testid="export-resolution-badge"
                  className="text-[10.5px] font-semibold text-amber-300 tabular-nums"
                >
                  {activeResolutionStep.label}
                </span>
              </div>

              <button
                type="button"
                data-testid="output-dir-picker-btn"
                onClick={handleChooseOutputFolder}
                title="Select or change export output directory"
                className="w-full h-8 px-2.5 rounded-md bg-[#141518] hover:bg-[#1B1D21] border border-neutral-800 hover:border-neutral-700 flex items-center justify-between gap-2 text-[11px] transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <FolderOpen className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                  <span
                    data-testid="output-dir-path-label"
                    className="font-medium text-neutral-200 truncate"
                  >
                    {nativeOutputDir
                      ? nativeOutputDir
                      : activeDir
                      ? `${activeDir.name}/`
                      : usingDownloadsFallback
                      ? 'Downloads/'
                      : 'Choose folder...'}
                  </span>
                </span>
                <span className="text-[10px] font-medium text-amber-400 shrink-0 whitespace-nowrap">
                  Change Folder
                </span>
              </button>

              <label className="flex items-center justify-between gap-2 px-0.5 pt-0.5 cursor-pointer select-none">
                <span className="text-[10.5px] text-neutral-300 leading-tight">
                  Save in folder per scope
                </span>
                <input
                  type="checkbox"
                  data-testid="contact-sheet-save-subfolders-toggle"
                  checked={saveInSubfolders}
                  onChange={(e) => setSaveInSubfolders(e.target.checked)}
                  className="w-3.5 h-3.5 accent-amber-500 rounded cursor-pointer shrink-0"
                />
              </label>

              {outputDirNotice && (
                <div
                  data-testid="output-dir-notice"
                  role="status"
                  className="px-2.5 py-2 rounded-md bg-[#141518] border border-amber-500/35 text-[10.5px] leading-relaxed text-neutral-300"
                >
                  {outputDirNotice}
                </div>
              )}

              <div className="pt-1 pb-0.5 space-y-2.5">
                <input
                  type="range"
                  min={0}
                  max={EXPORT_RESOLUTION_STEPS.length - 1}
                  step={1}
                  value={exportResolutionIdx}
                  data-testid="export-resolution-slider"
                  aria-label="Export resolution from 480p to 8K"
                  onChange={(e) => {
                    const nextIdx = Number(e.target.value);
                    setExportResolutionIdx(nextIdx);
                  }}
                  className="w-full h-1.5 accent-amber-500 cursor-pointer block"
                />
                <div className="flex items-center justify-between text-[10px] font-medium text-neutral-400 select-none leading-none tabular-nums">
                  <span>480p</span>
                  <span>1080p</span>
                  <span>2K</span>
                  <span>4K</span>
                  <span>8K</span>
                </div>
              </div>
            </div>

            {/* Export Progress Feedback */}
            {exportProgress && (
              <div className="p-2.5 rounded-lg bg-emerald-950/30 border border-emerald-500/40 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-medium text-emerald-300">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {exportProgress.done ? 'Sheets Saved' : 'Rendering...'}
                  </span>
                  <span className="tabular-nums font-semibold">
                    {exportProgress.completed}/{exportProgress.total}
                  </span>
                </div>
                <div className="text-[10.5px] text-emerald-200/85 truncate tabular-nums">
                  {exportProgress.savedPathLabel}
                </div>
                {exportProgress.done && (
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      data-testid="contact-sheet-open-folder-btn"
                      onClick={handleOpenContactSheetOutputFolder}
                      className="w-full h-8 px-2.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-semibold text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Open Folder</span>
                    </button>
                    {exportProgress.savedToDisk && (
                      <div
                        data-testid="contact-sheet-draggable-output-chip"
                        draggable={isElectronEnvironment()}
                        title={
                          isElectronEnvironment()
                            ? 'Drag output folder directly into Telegram, Explorer, or another app'
                            : 'Native drag-out is available in the desktop app'
                        }
                        onDragStart={(e) => {
                          const target =
                            exportProgress.savedFolderPath || exportProgress.savedPathLabel.replace(/\/+$/, '');
                          if (target && tryStartElectronNativeDrag([target])) {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        className="w-full h-7 px-2 rounded-md border border-dashed border-emerald-400/55 bg-emerald-500/10 hover:bg-emerald-500/20 text-[10.5px] font-medium text-emerald-100 flex items-center justify-between gap-1.5 cursor-grab active:cursor-grabbing select-none"
                      >
                        <span className="truncate flex items-center gap-1.5">
                          <FolderOpen className="w-3 h-3 text-emerald-300 shrink-0" />
                          <span className="truncate">
                            {exportProgress.savedPathLabel.replace(/\/+$/, '') || 'Contact Sheets'}
                          </span>
                        </span>
                        <span className="font-mono text-[9.5px] px-1 rounded bg-black/30 text-emerald-300 tabular-nums shrink-0">
                          {exportProgress.completed} {exportProgress.completed === 1 ? 'file' : 'files'}
                        </span>
                      </div>
                    )}
                    {exportProgress.savedToDisk &&
                      exportProgress.exportedSubfolders &&
                      exportProgress.exportedSubfolders.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {exportProgress.exportedSubfolders.slice(0, 6).map((subPath) => {
                            const name =
                              subPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || subPath;
                            return (
                              <div
                                key={subPath}
                                draggable={isElectronEnvironment()}
                                title={
                                  isElectronEnvironment()
                                    ? `Drag "${name}" directly into Telegram, Explorer, or another app`
                                    : name
                                }
                                onDragStart={(e) => {
                                  if (tryStartElectronNativeDrag([subPath])) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                  }
                                }}
                                className="max-w-full px-2 py-0.5 rounded-md border border-dashed border-[var(--st-accent)]/60 bg-[var(--st-accent)]/10 hover:bg-[var(--st-accent)]/20 text-[10px] font-medium text-[var(--st-text-primary)] flex items-center gap-1 cursor-grab active:cursor-grabbing select-none"
                              >
                                <FolderOpen className="w-2.5 h-2.5 text-[var(--st-accent)] shrink-0" />
                                <span className="truncate">{name}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                  </div>
                )}
                {nativeOpenNotice && (
                  <div className="text-[10px] leading-snug text-emerald-200/90 bg-emerald-950/50 border border-emerald-500/30 rounded-md px-2 py-1.5">
                    {nativeOpenNotice}
                  </div>
                )}
              </div>
            )}
          </aside>

          {/* 3. Center Stage & Bottom Cell Bar */}
          <div
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                setSelectedCellIndex(null);
                setSelectedCellIndices(new Set());
              }
            }}
            className="flex-1 min-w-0 min-h-0 bg-[#0F1012] px-4 py-2.5 flex flex-col items-stretch justify-between overflow-hidden relative"
          >
            {currentPage ? (
              <>
                {/* Top single-line sheet info + pagination */}
                <div className="w-full min-w-0 flex items-center justify-between gap-2 pb-2 shrink-0 z-10">
                  <div className="min-w-0 flex items-center gap-2 overflow-hidden">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: currentPage.categoryColor }}
                    />
                    <span className="text-xs font-semibold text-white truncate">
                      {currentPage.categoryName} — Sheet {currentPage.pageNumber} of{' '}
                      {currentPage.totalPages}
                    </span>
                    <span className="text-neutral-600 hidden sm:inline">•</span>
                    <span className="text-[11px] text-neutral-400 truncate hidden md:inline">
                      {currentPage.outputFilename}
                    </span>
                    <span className="text-neutral-600 hidden lg:inline">•</span>
                    <span
                      data-testid="contact-sheet-active-grid-badge"
                      className="text-[11px] text-neutral-400 truncate hidden lg:inline shrink-0 tabular-nums"
                    >
                      {activeGridPreset.cols}×{activeGridPreset.rows} Grid (
                      {currentPage.photos.length}/{activeGridPreset.perSheet} photos)
                    </span>
                    <span className="text-neutral-600 hidden xl:inline">•</span>
                    <span
                      data-testid="contact-sheet-active-dims"
                      className="text-[11px] text-neutral-400 hidden xl:inline shrink-0 tabular-nums"
                    >
                      {activeScaledDims.width} × {activeScaledDims.height} px
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={activePageIndex <= 0}
                      onClick={() => navigateToSlide(activePageIndex - 1, 'prev')}
                      aria-label="Previous sheet preview"
                      className="h-6 px-2 rounded-md bg-[#141518] hover:bg-[#1B1D21] disabled:opacity-35 border border-neutral-800 text-neutral-200 text-[11px] flex items-center gap-0.5 cursor-pointer"
                    >
                      <ChevronLeft className="w-3 h-3" />
                      <span>Prev</span>
                    </button>
                    <span
                      data-testid="contact-sheet-slide-counter"
                      className="text-[11px] font-medium text-neutral-300 px-1 tabular-nums"
                    >
                      {activePageIndex + 1} / {pages.length}
                    </span>
                    <button
                      type="button"
                      disabled={activePageIndex >= pages.length - 1}
                      onClick={() => navigateToSlide(activePageIndex + 1, 'next')}
                      aria-label="Next sheet preview"
                      className="h-6 px-2 rounded-md bg-[#141518] hover:bg-[#1B1D21] disabled:opacity-35 border border-neutral-800 text-neutral-200 text-[11px] flex items-center gap-0.5 cursor-pointer"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Interactive WYSIWYG Canvas Viewport */}
                <div
                  ref={stageViewportRef}
                  data-testid="contact-sheet-stage-viewport"
                  onMouseDown={(e) => {
                    if (e.target === e.currentTarget) {
                      setSelectedCellIndex(null);
                      setSelectedCellIndices(new Set());
                    }
                  }}
                  className="flex-1 min-h-[180px] min-w-0 w-full py-1 px-11 relative flex items-center justify-center overflow-hidden"
                >
                  <button
                    type="button"
                    data-testid="contact-sheet-stage-prev"
                    aria-label="Navigate to previous contact sheet slide"
                    disabled={activePageIndex <= 0}
                    onClick={() => navigateToSlide(activePageIndex - 1, 'prev')}
                    title="Previous Slide (ArrowLeft)"
                    className="absolute left-0 top-1/2 -translate-y-1/2 z-20 w-7 h-10 rounded-md bg-[#141518]/90 hover:bg-[#1B1D21] disabled:opacity-20 border border-neutral-800 text-neutral-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>

                  {sheetZoom > 1 && (
                    <button
                      type="button"
                      data-testid="contact-sheet-zoom-reset-btn"
                      onClick={() => {
                        setSheetZoom(1);
                        setSheetPan({ x: 0, y: 0 });
                      }}
                      title="Reset sheet zoom (double-click canvas)"
                      className="absolute top-2 right-12 z-20 h-6 px-2 rounded bg-[#141518]/90 hover:bg-[#1B1D21] border border-neutral-700 text-[10.5px] font-medium text-amber-300 tabular-nums cursor-pointer"
                    >
                      {Math.round(sheetZoom * 100)}% ×
                    </button>
                  )}

                  <div
                    style={{
                      width: `${fittedStageSize.width}px`,
                      height: `${fittedStageSize.height}px`,
                      transform:
                        sheetZoom > 1
                          ? `translate3d(${sheetPan.x}px, ${sheetPan.y}px, 0) scale(${sheetZoom})`
                          : undefined,
                      transformOrigin: 'center center',
                    }}
                    className="relative flex items-center justify-center max-w-full max-h-full shrink-0"
                  >
                    <canvas
                      ref={previewCanvasRef}
                      data-testid="contact-sheet-preview-canvas"
                      onMouseDown={handleCanvasMouseDown}
                      onMouseMove={handleCanvasMouseMove}
                      onMouseUp={() => handleCanvasMouseUp(false)}
                      onMouseLeave={() => handleCanvasMouseUp(true)}
                      onDoubleClick={handleCanvasDoubleClick}
                      onContextMenu={handleCanvasContextMenu}
                      className={`w-full h-full rounded ring-1 ring-neutral-800 shadow-2xl bg-[#000000] block ${
                        shiftDragState
                          ? 'cursor-move'
                          : isPanningSheet || isDraggingCell
                          ? 'cursor-grabbing'
                          : sheetZoom > 1
                          ? 'cursor-grab'
                          : 'cursor-default'
                      }`}
                    />

                    {/* Per-Cell Selection Ring & Corner × Remove Buttons Overlay */}
                    <div className="absolute inset-0 pointer-events-none overflow-hidden rounded">
                      {(() => {
                        const useRendered =
                          renderedOverlayState &&
                          renderedOverlayState.slideKey === currentPage.slideKey &&
                          renderedOverlayState.canvasW > 0 &&
                          renderedOverlayState.canvasH > 0;
                        const ovW = useRendered
                          ? renderedOverlayState.canvasW
                          : Math.max(1, activeScaledDims.width);
                        const ovH = useRendered
                          ? renderedOverlayState.canvasH
                          : Math.max(1, activeScaledDims.height);
                        const fbGap = resolveBorderGapPx(ovW, ovH, activeBorderConfig);
                        const fbOuter = fbGap > 0 && activeBorderConfig.scope === 'all' ? fbGap : 0;
                        const cornerPxBase = resolveBorderCornerRadiusPx(ovW, ovH, activeBorderConfig);
                        const cornerDisplayPx =
                          fittedStageSize.width > 0 && ovW > 0
                            ? cornerPxBase * (fittedStageSize.width / ovW)
                            : 0;
                        const rects = useRendered
                          ? renderedOverlayState.rects
                          : currentPage.layoutMode === 'justified'
                            ? computeJustifiedSheetCellRects(
                                Math.max(1, ovW - fbOuter * 2),
                                Math.max(1, ovH - fbOuter * 2),
                                currentPage.photos,
                                fbGap,
                                computePhotoAspectList(currentPage.photos)
                              ).map((r) =>
                                fbOuter > 0 ? { ...r, cx: r.cx + fbOuter, cy: r.cy + fbOuter } : r
                              )
                            : computeSheetCellRects(
                                ovW,
                                ovH,
                                activeGridPreset,
                                Boolean(currentPage.autoPackRows),
                                fbGap,
                                fbOuter > 0
                              );
                        return rects.map((rect) => {
                          const cellPhoto = currentPage.photos[rect.idx];
                          if (!cellPhoto) return null;
                          const isBeingDragged =
                            shiftDragState &&
                            shiftDragState.sourcePage.slideKey === currentPage.slideKey &&
                            shiftDragState.sourceCellIdx === rect.idx;
                          const isDropTarget =
                            shiftDragState && shiftDragState.dropTargetCellIdx === rect.idx;
                          const isCtrlSelected = selectedCellIndices.has(rect.idx);
                          const isActiveSingle =
                            selectedCellIndex !== null && selectedCellIndex === rect.idx;

                          return (
                            <div
                              key={`${currentPage.slideKey}_cell_${rect.idx}_${cellPhoto.id}`}
                              data-testid={`sheet-cell-overlay-${rect.idx}`}
                              data-selected={isCtrlSelected || isActiveSingle ? 'true' : 'false'}
                              style={{
                                left: `${(rect.cx / ovW) * 100}%`,
                                top: `${(rect.cy / ovH) * 100}%`,
                                width: `${(rect.cellW / ovW) * 100}%`,
                                height: `${(rect.cellH / ovH) * 100}%`,
                                borderRadius:
                                  cornerDisplayPx > 0 ? `${cornerDisplayPx.toFixed(1)}px` : undefined,
                              }}
                            className={`absolute group ${
                              isBeingDragged
                                ? 'bg-[var(--st-accent)]/20 ring-2 ring-inset ring-[var(--st-accent)]'
                                : isDropTarget
                                ? 'bg-emerald-500/20 ring-2 ring-inset ring-emerald-400'
                                : isCtrlSelected
                                ? 'bg-[var(--st-accent)]/15 ring-2 ring-inset ring-[var(--st-accent)]'
                                : isActiveSingle
                                ? 'ring-2 ring-inset ring-[var(--st-accent)]'
                                : ''
                            }`}
                          >
                            {isCtrlSelected && (
                              <span
                                data-testid={`sheet-cell-selected-badge-${rect.idx}`}
                                className="absolute top-1.5 left-1.5 w-4 h-4 rounded-sm bg-[var(--st-accent)] text-[var(--st-accent-contrast)] flex items-center justify-center shadow z-10"
                              >
                                <Check className="w-3 h-3 stroke-[3]" />
                              </span>
                            )}

                            <button
                              type="button"
                              data-testid={`remove-sheet-cell-${rect.idx}`}
                              aria-label={`Remove ${cellPhoto.displayFilename} from this sheet`}
                              title={`Remove ${cellPhoto.displayFilename} from this slide`}
                              onClick={(e) => handleRemovePhotoFromCell(rect.idx, e)}
                              onMouseDown={(e) => e.stopPropagation()}
                              className="pointer-events-auto absolute top-1 right-1 w-4 h-4 rounded-xs bg-black/75 hover:bg-rose-600 text-neutral-200 hover:text-white border border-white/25 flex items-center justify-center transition-colors z-10 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        );
                        });
                      })()}
                    </div>
                  </div>

                  <button
                    type="button"
                    data-testid="contact-sheet-stage-next"
                    aria-label="Navigate to next contact sheet slide"
                    disabled={activePageIndex >= pages.length - 1}
                    onClick={() => navigateToSlide(activePageIndex + 1, 'next')}
                    title="Next Slide (ArrowRight)"
                    className="absolute right-0 top-1/2 -translate-y-1/2 z-20 w-7 h-10 rounded-md bg-[#141518]/90 hover:bg-[#1B1D21] disabled:opacity-20 border border-neutral-800 text-neutral-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                {/* Bottom Cell Controls Bar (Fixed height so deselecting never shifts the canvas) */}
                <div className="w-full min-w-0 min-h-[36px] pt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] shrink-0 z-10">
                  {activeCellPhoto && selectedCellIndex !== null ? (
                    <>
                      <div className="flex items-center gap-1.5 text-neutral-200 min-w-0">
                        <Move className="w-3 h-3 text-neutral-400 shrink-0" />
                        <span
                          data-testid="contact-sheet-selected-cell-label"
                          className="font-semibold truncate max-w-[190px] tabular-nums"
                        >
                          Cell #{selectedCellIndex + 1}: {activeCellPhoto.displayFilename}
                        </span>
                        {activeCellPhoto.rotation ? (
                          <span
                            data-testid="contact-sheet-cell-rotation-label"
                            className="text-[10.5px] font-medium text-sky-400 shrink-0 tabular-nums"
                          >
                            {activeCellPhoto.rotation}°
                          </span>
                        ) : null}
                      </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        data-testid="contact-sheet-cell-zoom-label"
                        className="text-[11px] text-neutral-400 tabular-nums"
                      >
                        Zoom {Math.round(activeCellCrop.zoom * 100)}%
                      </span>
                      <input
                        type="range"
                        min={0.6}
                        max={4}
                        step={0.05}
                        value={activeCellCrop.zoom}
                        onChange={(e) => {
                          if (!activeCellCropKey) return;
                          const nextZoom = Number(e.target.value);
                          onUpdateCellCrop(activeCellCropKey, {
                            zoom: nextZoom,
                            panX: nextZoom <= 1 ? 0 : activeCellCrop.panX,
                            panY: nextZoom <= 1 ? 0 : activeCellCrop.panY,
                          });
                        }}
                        aria-label="Selected cell zoom"
                        className="w-24 accent-amber-500 cursor-pointer shrink-0"
                      />
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRotateCellPhotoWithUndo(activeCellPhoto.id, -90)}
                        title="Rotate Left 90° (Q)"
                        className="h-7 px-2.5 rounded-md bg-[#141518] hover:bg-[#1B1D21] border border-neutral-800 text-neutral-200 flex items-center gap-1 text-[11px] cursor-pointer transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Rotate Left (Q)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRotateCellPhotoWithUndo(activeCellPhoto.id, 90)}
                        title="Rotate Right 90° (E)"
                        className="h-7 px-2.5 rounded-md bg-[#141518] hover:bg-[#1B1D21] border border-neutral-800 text-neutral-200 flex items-center gap-1 text-[11px] cursor-pointer transition-colors"
                      >
                        <RotateCw className="w-3 h-3" />
                        <span>Rotate Right (E)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!activeCellCropKey) return;
                          pushUndoSnapshot();
                          onUpdateCellCrop(activeCellCropKey, { zoom: 1, panX: 0, panY: 0 });
                        }}
                        title="Reset cell zoom and pan"
                        className="h-7 px-2.5 rounded-md bg-[#141518] hover:bg-[#1B1D21] border border-neutral-800 text-neutral-200 flex items-center gap-1 text-[11px] cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3 h-3 text-neutral-400" />
                        <span>Reset Cell</span>
                      </button>

                      {selectedCellIndices.size > 0 && (
                        <>
                          <span
                            data-testid="selected-cells-badge"
                            className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-medium tabular-nums"
                          >
                            {selectedCellIndices.size} Selected
                          </span>
                          <button
                            type="button"
                            data-testid="delete-selected-cells-btn"
                            onClick={handleDeleteSelectedCells}
                            title="Delete selected cells (Del)"
                            className="h-7 px-2 rounded-md bg-rose-600/20 hover:bg-rose-600 border border-rose-500/40 text-rose-200 hover:text-white flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Delete</span>
                          </button>
                        </>
                      )}
                    </div>
                    </>
                  ) : (
                    <span
                      data-testid="contact-sheet-no-cell-selected"
                      className="text-[11px] text-neutral-500 py-1"
                    >
                      Alt+Drag swaps cells (hover right sidebar slides) • Shift+Drag pans photo • Wheel zooms sheet
                    </span>
                  )}
                </div>

                {/* Floating Ghost Card During Alt + Drag Cell Swap */}
                {shiftDragState && (
                  <div
                    style={{
                      left: shiftDragState.clientX + 14,
                      top: shiftDragState.clientY + 14,
                    }}
                    className="fixed z-50 pointer-events-none px-2.5 py-1.5 rounded-lg bg-[#141518]/95 border border-emerald-400 shadow-2xl flex items-center gap-2 text-xs text-white"
                  >
                    <img
                      src={shiftDragState.photo.thumbnailUrl}
                      alt={shiftDragState.photo.displayFilename}
                      className="w-8 h-8 object-cover rounded border border-neutral-700"
                    />
                    <div>
                      <div className="font-semibold text-emerald-300">
                        Moving: {shiftDragState.photo.displayFilename}
                      </div>
                      <div className="text-[10px] text-neutral-400">
                        Hover sidebar slide or drop on any cell
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-neutral-500">
                No photos available to generate contact sheets. Import photos first!
              </div>
            )}
          </div>

          {/* 4. Right Sidebar — Vertical Slide Selector */}
          <aside className="w-full lg:w-[164px] xl:w-[178px] shrink-0 bg-[#141518] border-t lg:border-t-0 lg:border-l border-neutral-800/80 flex flex-col overflow-hidden max-h-[210px] lg:max-h-none">
            <div className="p-2.5 border-b border-neutral-800/70 space-y-2 shrink-0">
              <div className="text-[11px] font-semibold text-neutral-200 flex items-center justify-between gap-1">
                <span className="truncate">
                  Sheets Selected (
                  <span data-testid="selected-slides-count" className="tabular-nums">
                    {selectedPagesForExport.length}/{pages.length}
                  </span>
                  )
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  data-testid="select-all-slides-btn"
                  onClick={handleSelectAllSlides}
                  disabled={selectedPagesForExport.length === pages.length}
                  className="py-1 rounded-md bg-[#1B1D21] hover:bg-neutral-800 disabled:opacity-40 border border-neutral-700/80 text-[10px] font-medium text-neutral-200 transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  Select All
                </button>
                <button
                  type="button"
                  data-testid="deselect-all-slides-btn"
                  onClick={handleDeselectAllSlides}
                  disabled={selectedPagesForExport.length === 0}
                  className="py-1 rounded-md bg-[#1B1D21] hover:bg-neutral-800 disabled:opacity-40 border border-neutral-700/80 text-[10px] font-medium text-neutral-200 transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  Deselect All
                </button>
              </div>
            </div>

            {/* Virtualized vertical slide list so 250+ sheets open instantaneously with zero wasted DOM/img loads */}
            <div
              ref={slideStripRef}
              data-testid="contact-sheet-slide-strip"
              onMouseDown={(e) => {
                slideMarqueeBaseRef.current = new Set(selectedSlideKeys);
                onSlideStripMouseDown(e);
              }}
              onScroll={(e) => setSlideStripScrollTop(e.currentTarget.scrollTop)}
              className="relative flex-1 min-h-0 overflow-y-auto p-2"
            >
              <MarqueeSelectionBox rect={slideMarqueeBox} />
              {(() => {
                const totalHeight =
                  pages.length > 0 ? pages.length * SLIDE_ROW_STRIDE - SLIDE_ROW_GAP : 0;
                const startIdx = Math.max(
                  0,
                  Math.floor(slideStripScrollTop / SLIDE_ROW_STRIDE) - SLIDE_LIST_OVERSCAN
                );
                const endIdx = Math.min(
                  pages.length - 1,
                  Math.ceil((slideStripScrollTop + slideStripHeight) / SLIDE_ROW_STRIDE) +
                    SLIDE_LIST_OVERSCAN
                );
                const visibleSlice: React.ReactNode[] = [];
                for (let idx = startIdx; idx <= endIdx; idx++) {
                  const pg = pages[idx];
                  if (!pg) continue;
                  const isCurrent = idx === activePageIndex;
                  const isSelectedForExport = selectedSlideKeys.has(pg.slideKey);
                  const hasSlideCustom = Boolean(slideOverrides[pg.slideKey]);
                  visibleSlice.push(
                    <div
                      key={`${pg.slideKey}_${idx}`}
                      data-slide-key={pg.slideKey}
                      onContextMenu={(e) => handleSlideContextMenu(e, pg, idx)}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        right: 0,
                        height: `${SLIDE_ROW_HEIGHT}px`,
                        transform: `translate3d(0, ${idx * SLIDE_ROW_STRIDE}px, 0)`,
                      }}
                      className={`rounded-lg border p-1.5 flex items-center gap-2 transition-colors ${
                        shiftDragState && shiftDragState.hoveredSlideKey === pg.slideKey
                          ? 'bg-emerald-500/15 border-emerald-400 ring-1 ring-emerald-400/50'
                          : isCurrent
                          ? 'bg-amber-500/10 border-amber-400/70'
                          : isSelectedForExport
                          ? 'bg-[#0F1012]/80 border-neutral-800 hover:border-neutral-700'
                          : 'bg-[#0F1012]/40 border-neutral-800/60 opacity-60 hover:opacity-100'
                      }`}
                    >
                      <button
                        type="button"
                        data-testid={`slide-jump-btn-${idx}`}
                        onClick={(e) => {
                          if (e.shiftKey) {
                            handleToggleSlideExport(idx, true, e);
                          } else {
                            navigateToSlide(idx);
                          }
                        }}
                        className="flex items-center gap-2 flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <SlideMiniPreview page={pg} fallbackGrid={globalGridPreset} />
                        <div className="min-w-0 flex flex-col">
                          <span
                            className={`text-xs font-semibold leading-tight tabular-nums ${
                              isCurrent ? 'text-white' : 'text-neutral-200'
                            }`}
                          >
                            #{idx + 1}
                            {hasSlideCustom ? (
                              <span className="text-amber-400 ml-0.5 text-[10px]">•</span>
                            ) : null}
                          </span>
                          <span className="text-[9.5px] text-neutral-500 truncate leading-tight">
                            {pg.categoryName}
                          </span>
                        </div>
                      </button>

                      {/* Top-right checkbox toggle (Shift+Click range, or drag-sweep across checkboxes) */}
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isSelectedForExport}
                        aria-label={`Select sheet ${idx + 1} (${pg.outputFilename}) for export`}
                        data-testid={`slide-export-checkbox-${idx}`}
                        title="Toggle sheet export (Shift+Click range, drag to sweep)"
                        onPointerDown={(e) => {
                          if (e.button !== 0 || e.shiftKey) return;
                          e.preventDefault();
                          e.stopPropagation();
                          const targetChecked = !isSelectedForExport;
                          slideSweepRef.current = { active: true, targetChecked };
                          setSelectedSlideKeys((prev) => {
                            const next = new Set(prev);
                            if (targetChecked) next.add(pg.slideKey);
                            else next.delete(pg.slideKey);
                            return next;
                          });
                          setSlideSelectAnchorIdx(idx);
                        }}
                        onPointerEnter={() => {
                          const sweep = slideSweepRef.current;
                          if (!sweep?.active) return;
                          setSelectedSlideKeys((prev) => {
                            const next = new Set(prev);
                            if (sweep.targetChecked) next.add(pg.slideKey);
                            else next.delete(pg.slideKey);
                            return next;
                          });
                        }}
                        onClick={(e) => {
                          if (e.shiftKey) {
                            handleToggleSlideExport(idx, true, e);
                          } else {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        className="absolute top-1.5 right-1.5 p-0.5 cursor-pointer"
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center transition-colors ${
                            isSelectedForExport
                              ? 'bg-amber-500 border-amber-400 text-neutral-950'
                              : 'bg-[#141518] border-neutral-600'
                          }`}
                        >
                          {isSelectedForExport && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                        </span>
                      </button>
                    </div>
                  );
                }
                return (
                  <div style={{ position: 'relative', height: `${totalHeight}px` }}>
                    {visibleSlice}
                  </div>
                );
              })()}
            </div>
          </aside>
        </div>

        {/* 5. Minimal Bottom Footer */}
        <div className="h-12 px-4 border-t border-neutral-800/80 bg-[#141518] flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={handleChooseOutputFolder}
            title="Choose default export folder"
            className="flex items-center gap-1.5 text-[11px] text-neutral-400 hover:text-neutral-200 min-w-0 truncate cursor-pointer transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
            <span className="truncate">
              Target Folder:{' '}
              {nativeOutputDir
                ? nativeOutputDir
                : activeDir
                ? `${activeDir.name}/`
                : usingDownloadsFallback
                ? 'Downloads/'
                : 'Choose on Save'}
            </span>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            {exportProgress?.done && (
              <>
                {exportProgress.savedToDisk && (
                  <div
                    data-testid="contact-sheet-footer-draggable-chip"
                    draggable={isElectronEnvironment()}
                    title={
                      isElectronEnvironment()
                        ? 'Drag exported sheets folder directly into Telegram, Explorer, or another app'
                        : 'Native drag-out is available in the desktop app'
                    }
                    onDragStart={(e) => {
                      const target =
                        exportProgress.savedFolderPath ||
                        exportProgress.savedPathLabel.replace(/\/+$/, '');
                      if (target && tryStartElectronNativeDrag([target])) {
                        e.preventDefault();
                        e.stopPropagation();
                      }
                    }}
                    className="h-8 max-w-[200px] px-2.5 rounded-md border border-dashed border-[var(--st-accent)]/60 bg-[var(--st-accent)]/10 hover:bg-[var(--st-accent)]/20 text-[var(--st-text-primary)] text-[11px] font-medium hidden sm:flex items-center gap-1.5 cursor-grab active:cursor-grabbing select-none transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[var(--st-accent)] shrink-0" />
                    <span className="truncate">
                      {(exportProgress.savedFolderPath || exportProgress.savedPathLabel || 'Sheets')
                        .replace(/[\\/]+$/, '')
                        .split(/[\\/]/)
                        .pop() || 'Sheets'}
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  data-testid="contact-sheet-footer-open-folder-btn"
                  onClick={handleOpenContactSheetOutputFolder}
                  className="h-8 px-3 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Open Folder</span>
                </button>
              </>
            )}
            {!embedded && (
              <button
                type="button"
                onClick={onClose}
                className="h-8 px-3.5 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 text-xs font-medium text-neutral-200 transition-colors cursor-pointer"
              >
                Close
              </button>
            )}

            <button
              type="button"
              disabled={!currentPage || isExporting}
              onClick={handleDownloadCurrentSheet}
              className="h-8 px-3.5 rounded-md bg-[#1B1D21] hover:bg-neutral-800 border border-neutral-700/80 disabled:opacity-40 text-neutral-100 font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileImage className="w-3.5 h-3.5 text-neutral-300" />
              <span>Save This Sheet As... (.JPG)</span>
            </button>

            <button
              type="button"
              data-testid="batch-export-selected-sheets-btn"
              disabled={selectedPagesForExport.length === 0 || isExporting}
              onClick={handleBatchExportAll}
              className="h-8 px-4 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-neutral-950 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isExporting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>
                    Saving ({exportProgress?.completed || 0}/{selectedPagesForExport.length})...
                  </span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  <span>{saveAllLabel}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ContactSheetModal = React.memo(
  ContactSheetModalImpl,
  (prev, next) => !prev.open && !next.open
);
ContactSheetModal.displayName = 'ContactSheetModal';
