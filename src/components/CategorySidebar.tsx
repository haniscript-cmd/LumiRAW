import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDownAZ,
  ArrowUpZA,
  Ban,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CopyPlus,
  Download,
  Edit2,
  FolderCog,
  Grid,
  GripVertical,
  Hash,
  Layers,
  ListOrdered,
  Plus,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  Category,
  DateFilter,
  ExifFacetFilter,
  ExifFacetKey,
  FileTypeFilter,
  FilterMode,
  PhotoAsset,
  ProjectSource,
  RatingFilter,
  TagSortBy,
  TagSortDir,
} from '../types/studio';
import {
  CATEGORY_COLOR_PALETTE,
  getCategoryQuickKey,
  getNextAutoTagName,
  sortCategoriesForDisplay,
} from '../utils/cullingLogic';
import {
  buildDateHierarchyCounts,
  buildExifFacetBuckets,
  buildRatingCounts,
  EXIF_SUB_SORT_KEYS,
  formatDateFilterLabel,
  formatMonthShort,
} from '../utils/exifAndRating';
import { computeFileTypeCounts } from '../utils/releasePolish';
import {
  clearActiveDraggedPhotoIds,
  decodeDraggedPhotoIds,
  getActiveDraggedPhotoIds,
  hasPhotoDragPayload,
  isShiftActiveOrRecent,
} from '../utils/gridSelectionAndDrag';
import { TagAvatar } from './TagAvatar';
import { FolderTreePanel } from './FolderTreePanel';
import { SlidingIndicator } from './SlidingIndicator';
import {
  MarqueeSelectionBox,
  useContainerMarqueeSelection,
} from './MarqueeSelectionBox';

export interface ProjectTagSource {
  id: string;
  name: string;
  categories: Category[];
}

interface CategorySidebarProps {
  collapsed: boolean;
  width: number;
  quickViewsHeight: number;
  onResizeQuickViews: (deltaPx: number) => void;
  onResetQuickViewsHeight: () => void;
  onToggleCollapse: () => void;
  categories: Category[];
  photos: PhotoAsset[];
  otherProjectsWithTags: ProjectTagSource[];
  onCopyTagsFromProject: (sourceProjectId: string) => void;
  filterMode: FilterMode;
  onSelectFilterMode: (mode: FilterMode) => void;
  selectedCategoryIds: string[];
  excludedCategoryIds?: string[];
  onToggleSelectCategoryFilter: (categoryId: string) => void;
  onSelectQuickViewTag: (categoryId: string) => void;
  onToggleExcludeCategoryFilter?: (categoryId: string) => void;
  onClearCategoryFilter: () => void;
  onSelectAllCategories?: () => void;
  onSetSelectedCategories?: (ids: string[]) => void;
  ratingFilter?: RatingFilter;
  onChangeRatingFilter?: (next: RatingFilter) => void;
  exifFacetFilter?: ExifFacetFilter;
  onChangeExifFacetFilter?: (next: ExifFacetFilter) => void;
  fileTypeFilter?: FileTypeFilter;
  onChangeFileTypeFilter?: (next: FileTypeFilter) => void;
  dateFilter?: DateFilter | null;
  onChangeDateFilter?: (next: DateFilter | null) => void;
  onClearAllFilters?: () => void;
  activeBank: number;
  onCycleBank: () => void;
  onAddCategory: (name: string, color: string) => void;
  addTagInputRef?: React.RefObject<HTMLInputElement | null>;
  onRenameCategory: (id: string, newName: string, newColor: string) => void;
  onDeleteCategory: (id: string) => void;
  onReorderCategories?: (fromIndex: number, toIndex: number) => void;
  onAssignCategoryToCurrentSelection: (categoryId: string) => void;
  onAssignPhotosToCategory?: (photoIds: string[], categoryId: string) => void;
  onDropPhotosToContactSheet?: (photoIds: string[]) => void;
  onDropPhotosToOrganizer?: (photoIds: string[]) => void;
  onOpenContactSheetModal: () => void;
  onOpenOrganizerModal: () => void;
  onOpenExeBuilderModal?: () => void;
  showExeBuilder?: boolean;
  onPurgeRejectedPhotos: () => void;
  onExportSessionJson: () => void;
  onImportSessionJson: (file: File) => void;
  onCategoryContextMenu?: (e: React.MouseEvent, category: Category) => void;
  onQuickViewTagContextMenu?: (e: React.MouseEvent, category: Category) => void;
  onSidebarEmptyContextMenu?: (e: React.MouseEvent) => void;
  sources?: ProjectSource[];
  selectedFolderId?: string | null;
  selectedFolderIds?: string[];
  onSelectFolder?: (sourceId: string | null) => void;
  onSelectFolders?: (sourceIds: string[]) => void;
  onCopyFolders?: (sources: ProjectSource[]) => void;
  includeSubfolders?: boolean;
  onToggleIncludeSubfolders?: () => void;
  offlineSourceIds?: Set<string>;
  unseenSourceIds?: Set<string>;
  pendingNewSubfolders?: string[];
  onAcceptAllNewSubfolders?: () => void;
  onChooseNewSubfolders?: () => void;
  onIgnoreNewSubfolders?: () => void;
  onCreateTagsFromFolders?: () => void;
  onDropPhotosToFolder?: (photoIds: string[], targetSourceId: string, mode: 'move' | 'copy') => void;
  onAddFolderSource?: () => void;
  onAddFilesSource?: () => void;
  onCreateVirtualFolder?: (name: string, parentSourceId?: string) => void;
  onRenameVirtualFolder?: (sourceId: string, newName: string) => void;
  renamingFolderId?: string | null;
  onClearRenamingFolder?: () => void;
  creatingNestedUnderId?: string | null;
  onClearCreatingNested?: () => void;
  onResyncAllSources?: () => void;
  onRelocateSource?: (sourceId: string) => void;
  onToggleSourceEnabled?: (sourceId: string) => void;
  onFolderContextMenu?: (e: React.MouseEvent, source: ProjectSource, selectedSources?: ProjectSource[]) => void;
  onFolderAreaContextMenu?: (e: React.MouseEvent) => void;
  onMoveFolder?: (draggedId: string, targetParentId: string | null) => void;
  onRenameFolder?: (sourceId: string, newName: string) => void;
  onRequestRenameFolder?: (sourceId: string) => void;
  selectedPhotoIds?: Set<string> | string[];
  onSelectPhotoFromTree?: (
    photoId: string,
    modifiers: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
  ) => void;
  onPhotoContextMenu?: (e: React.MouseEvent, photo: PhotoAsset) => void;
  removableSourceIds?: Set<string>;
  activeTopTab?: 'catalog' | 'folders';
  onChangeTopTab?: (tab: 'catalog' | 'folders') => void;
}

export const CategorySidebar: React.FC<CategorySidebarProps> = React.memo(({
  collapsed,
  width,
  quickViewsHeight,
  onResizeQuickViews,
  onResetQuickViewsHeight,
  onToggleCollapse,
  categories,
  photos,
  otherProjectsWithTags,
  onCopyTagsFromProject,
  filterMode,
  onSelectFilterMode,
  selectedCategoryIds,
  excludedCategoryIds = [],
  onToggleSelectCategoryFilter,
  onSelectQuickViewTag,
  onToggleExcludeCategoryFilter,
  onClearCategoryFilter,
  onSelectAllCategories,
  onSetSelectedCategories,
  ratingFilter = null,
  onChangeRatingFilter,
  exifFacetFilter = null,
  onChangeExifFacetFilter,
  fileTypeFilter = { kind: 'all' },
  onChangeFileTypeFilter,
  dateFilter = null,
  onChangeDateFilter,
  onClearAllFilters,
  activeBank,
  onCycleBank,
  onAddCategory,
  addTagInputRef: externalAddTagInputRef,
  onRenameCategory,
  onDeleteCategory,
  onReorderCategories,
  onAssignCategoryToCurrentSelection,
  onAssignPhotosToCategory,
  onDropPhotosToContactSheet,
  onDropPhotosToOrganizer,
  onOpenContactSheetModal,
  onOpenOrganizerModal,
  onOpenExeBuilderModal,
  showExeBuilder = true,
  onPurgeRejectedPhotos,
  onExportSessionJson,
  onImportSessionJson,
  onCategoryContextMenu,
  onQuickViewTagContextMenu,
  onSidebarEmptyContextMenu,
  sources = [],
  selectedFolderId = null,
  selectedFolderIds,
  onSelectFolder,
  onSelectFolders,
  onCopyFolders,
  includeSubfolders = true,
  onToggleIncludeSubfolders,
  offlineSourceIds,
  unseenSourceIds,
  pendingNewSubfolders = [],
  onAcceptAllNewSubfolders,
  onChooseNewSubfolders,
  onIgnoreNewSubfolders,
  onCreateTagsFromFolders,
  onDropPhotosToFolder,
  onAddFolderSource,
  onAddFilesSource,
  onCreateVirtualFolder,
  onRenameVirtualFolder,
  renamingFolderId,
  onClearRenamingFolder,
  creatingNestedUnderId,
  onClearCreatingNested,
  onResyncAllSources,
  onRelocateSource,
  onToggleSourceEnabled,
  onFolderContextMenu,
  onFolderAreaContextMenu,
  onMoveFolder,
  onRenameFolder,
  onRequestRenameFolder,
  selectedPhotoIds,
  onSelectPhotoFromTree,
  onPhotoContextMenu,
  removableSourceIds,
  activeTopTab: controlledTopTab,
  onChangeTopTab,
}) => {
  const [internalTopTab, setInternalTopTab] = useState<'catalog' | 'folders'>('catalog');
  const topTabListRef = useRef<HTMLDivElement>(null);
  const categoriesListRef = useRef<HTMLDivElement>(null);
  const categoryMarqueeBaseRef = useRef<string[]>([]);
  const categoryAnchorIdRef = useRef<string | null>(null);
  const {
    marqueeBox: categoryMarqueeBox,
    onContainerMouseDown: onCategoryListMouseDown,
  } = useContainerMarqueeSelection({
    containerRef: categoriesListRef,
    itemSelector: '[data-category-id]',
    getItemId: (el) => el.getAttribute('data-category-id'),
    enabled: Boolean(onSetSelectedCategories),
    allowOnRows: false,
    ignoreClosestSelector: 'button, input, textarea, select',
    onApplySelection: (hits, additive) => {
      if (!onSetSelectedCategories) return;
      if (additive) {
        const merged = new Set([...categoryMarqueeBaseRef.current, ...hits]);
        onSetSelectedCategories(Array.from(merged));
      } else {
        onSetSelectedCategories(hits);
      }
    },
  });
  const activeTopTab = controlledTopTab ?? internalTopTab;
  const setActiveTopTab = (next: 'catalog' | 'folders') => {
    setInternalTopTab(next);
    onChangeTopTab?.(next);
  };
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState(CATEGORY_COLOR_PALETTE[0]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('#F59E0B');
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [photoDropCatId, setPhotoDropCatId] = useState<string | null>(null);
  const [photoDropContactSheet, setPhotoDropContactSheet] = useState(false);
  const [photoDropOrganizer, setPhotoDropOrganizer] = useState(false);
  const [tagSortBy, setTagSortBy] = useState<TagSortBy>('manual');
  const [tagSortDir, setTagSortDir] = useState<TagSortDir>('asc');
  const [copyMenuOpen, setCopyMenuOpen] = useState(false);
  const [activeFilterTab, setActiveFilterTab] = useState<'type' | 'rating' | 'camera' | 'date'>('type');
  const [filterPanelOpen, setFilterPanelOpen] = useState(true);
  const filterTabListRef = useRef<HTMLDivElement>(null);
  const [rawExtsExpanded, setRawExtsExpanded] = useState(true);
  const [activeExifTab, setActiveExifTab] = useState<ExifFacetKey>('camera');

  const fileTypeCounts = useMemo(() => computeFileTypeCounts(photos.filter((p) => !p.rejected)), [photos]);

  const internalAddTagInputRef = useRef<HTMLInputElement>(null);
  const addTagInputRef = externalAddTagInputRef ?? internalAddTagInputRef;
  const draggedPhotoCount = getActiveDraggedPhotoIds().length;

  // Compute live counts efficiently in one pass
  const {
    totalNonRejected,
    untaggedCount,
    taggedCount,
    rejectedCount,
    categoryCounts,
  } = useMemo(() => {
    let nonRejected = 0;
    let untagged = 0;
    let tagged = 0;
    let rejected = 0;
    const counts: Record<string, number> = {};
    for (const c of categories) counts[c.id] = 0;

    for (const p of photos) {
      if (p.rejected) {
        rejected++;
        continue;
      }
      nonRejected++;
      if (p.categoryIds.length === 0) {
        untagged++;
      } else {
        tagged++;
        for (const cid of p.categoryIds) {
          counts[cid] = (counts[cid] || 0) + 1;
        }
      }
    }
    return {
      totalNonRejected: nonRejected,
      untaggedCount: untagged,
      taggedCount: tagged,
      rejectedCount: rejected,
      categoryCounts: counts,
    };
  }, [categories, photos]);

  // Single-pass star rating counts (non-rejected photos)
  const ratingCounts = useMemo(() => buildRatingCounts(photos), [photos]);

  // Single-pass detected Camera & 4-way EXIF facet buckets
  const exifFacetBuckets = useMemo(
    () => buildExifFacetBuckets(photos, activeExifTab),
    [photos, activeExifTab]
  );

  // Single-pass Year -> Month -> Day (+ per-day hour histogram) counts for the Date tab
  const dateHierarchy = useMemo(() => buildDateHierarchyCounts(photos), [photos]);

  const activeYearBucket = useMemo(
    () =>
      dateFilter?.year
        ? dateHierarchy.years.find((y) => y.year === dateFilter.year) || null
        : null,
    [dateHierarchy.years, dateFilter?.year]
  );

  const activeMonthBucket = useMemo(
    () =>
      activeYearBucket && dateFilter?.month
        ? activeYearBucket.months.find((m) => m.month === dateFilter.month) || null
        : null,
    [activeYearBucket, dateFilter?.month]
  );

  const activeDayBucket = useMemo(
    () =>
      activeMonthBucket && dateFilter?.day
        ? activeMonthBucket.days.find((d) => d.day === dateFilter.day) || null
        : null,
    [activeMonthBucket, dateFilter?.day]
  );

  const activeSidebarPills = useMemo(() => {
    const pills: Array<{ id: string; label: string; tone?: 'accent' | 'rose'; onRemove: () => void }> = [];
    if (fileTypeFilter.kind !== 'all') {
      pills.push({
        id: 'type',
        label:
          fileTypeFilter.kind === 'jpeg'
            ? 'JPEG'
            : fileTypeFilter.ext
            ? `.${fileTypeFilter.ext}`
            : 'RAW',
        onRemove: () => onChangeFileTypeFilter?.({ kind: 'all' }),
      });
    }
    if (filterMode === 'tagged') {
      pills.push({ id: 'mode-tagged', label: 'Tagged', onRemove: () => onSelectFilterMode('all') });
    } else if (filterMode === 'untagged') {
      pills.push({ id: 'mode-untagged', label: 'Untagged', onRemove: () => onSelectFilterMode('all') });
    } else if (filterMode === 'rejected') {
      pills.push({ id: 'mode-rejected', label: 'Rejected', tone: 'rose', onRemove: () => onSelectFilterMode('all') });
    }
    if (ratingFilter) {
      pills.push({
        id: 'rating',
        label:
          ratingFilter === 'unrated'
            ? 'Unrated'
            : `${ratingFilter.stars}★${ratingFilter.mode === 'gte' ? '+' : ''}`,
        tone: 'accent',
        onRemove: () => onChangeRatingFilter?.(null),
      });
    }
    if (exifFacetFilter) {
      pills.push({
        id: 'exif',
        label: exifFacetFilter.value,
        onRemove: () => onChangeExifFacetFilter?.(null),
      });
    }
    if (dateFilter && formatDateFilterLabel(dateFilter)) {
      pills.push({
        id: 'date',
        label: formatDateFilterLabel(dateFilter),
        onRemove: () => onChangeDateFilter?.(null),
      });
    }
    return pills;
  }, [
    fileTypeFilter,
    filterMode,
    ratingFilter,
    exifFacetFilter,
    dateFilter,
    onChangeFileTypeFilter,
    onSelectFilterMode,
    onChangeRatingFilter,
    onChangeExifFacetFilter,
    onChangeDateFilter,
  ]);

  const hasAnyActiveFilter =
    activeSidebarPills.length > 0 ||
    selectedCategoryIds.length > 0 ||
    excludedCategoryIds.length > 0;

  // People & Tags sorted display list (preserves manual array order when switching back to 'manual')
  const displayedCategories = useMemo(
    () => sortCategoriesForDisplay(categories, categoryCounts, tagSortBy, tagSortDir),
    [categories, categoryCounts, tagSortBy, tagSortDir]
  );

  // Map category ID -> original manual index for quick-key badge & drag reordering
  const manualIndexById = useMemo(() => {
    const map = new Map<string, number>();
    categories.forEach((c, i) => map.set(c.id, i));
    return map;
  }, [categories]);

  const selectedCategorySet = useMemo(() => new Set(selectedCategoryIds), [selectedCategoryIds]);
  const excludedCategorySet = useMemo(() => new Set(excludedCategoryIds), [excludedCategoryIds]);

  const totalBanks = Math.max(1, Math.ceil(categories.length / 10));

  const handleSortClick = (mode: TagSortBy) => {
    if (tagSortBy === mode) {
      if (mode === 'manual') {
        setTagSortDir('asc');
      } else {
        setTagSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      }
    } else {
      setTagSortBy(mode);
      setTagSortDir(mode === 'name' || mode === 'manual' ? 'asc' : 'desc');
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCatName.trim();
    const nameToAdd = trimmed || getNextAutoTagName(categories);
    onAddCategory(nameToAdd, newCatColor);
    setNewCatName('');
    const nextColor =
      CATEGORY_COLOR_PALETTE[(categories.length + 1) % CATEGORY_COLOR_PALETTE.length];
    setNewCatColor(nextColor);
    // Keep cursor focused for rapid multi-tag entry; App.tsx allows Alt/Esc/Arrows while typing
    addTagInputRef.current?.focus();
  };

  const startEditing = (cat: Category) => {
    setEditingId(cat.id);
    setEditName(cat.name);
    setEditColor(cat.color);
  };

  const commitEdit = (id: string) => {
    if (editName.trim()) {
      onRenameCategory(id, editName.trim(), editColor);
    }
    setEditingId(null);
  };

  if (collapsed) {
    return (
      <aside
        aria-label="Collapsed Category Sidebar"
        className="w-full flex-1 min-h-0 bg-[#0F1012] flex flex-col items-center py-3 justify-between shrink-0 select-none"
      >
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand Category Sidebar"
            title="Expand Sidebar"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <div className="w-6 h-px bg-neutral-800" />
          {categories.slice(0, 9).map((cat, idx) => {
            const qk = getCategoryQuickKey(idx, activeBank);
            return (
              <button
                key={cat.id}
                type="button"
                data-drop-tag-id={cat.id}
                onClick={() => onAssignCategoryToCurrentSelection(cat.id)}
                onDragOver={(e) => {
                  if (hasPhotoDragPayload(e.dataTransfer)) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'copy';
                    if (photoDropCatId !== cat.id) setPhotoDropCatId(cat.id);
                  }
                }}
                onDragLeave={() => {
                  if (photoDropCatId === cat.id) setPhotoDropCatId(null);
                }}
                onDrop={(e) => {
                  if (!hasPhotoDragPayload(e.dataTransfer)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const ids = decodeDraggedPhotoIds(e.dataTransfer);
                  setPhotoDropCatId(null);
                  clearActiveDraggedPhotoIds();
                  if (ids.length > 0) onAssignPhotosToCategory?.(ids, cat.id);
                }}
                title={`${cat.name} (${categoryCounts[cat.id] || 0} photos) — Click to toggle or drop photos here`}
                aria-label={`Assign ${cat.name}`}
                className={`w-8 h-8 rounded-lg flex items-center justify-center font-mono text-xs font-semibold border transition-colors relative overflow-hidden ${
                  photoDropCatId === cat.id
                    ? 'border-amber-400 ring-2 ring-amber-400/40 scale-105'
                    : 'border-neutral-800 hover:border-neutral-600'
                }`}
                style={{ backgroundColor: `${cat.color}18`, color: cat.color }}
              >
                {cat.avatarUrl ? (
                  <TagAvatar category={cat} size="lg" shape="rounded" className="w-full h-full border-0" />
                ) : (
                  qk || cat.name.slice(0, 1).toUpperCase()
                )}
              </button>
            );
          })}
        </div>
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            data-drop-nav-id="sheet"
            onClick={onOpenContactSheetModal}
            onDragOver={(e) => {
              if (hasPhotoDragPayload(e.dataTransfer)) {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'copy';
                if (!photoDropContactSheet) setPhotoDropContactSheet(true);
              }
            }}
            onDragLeave={() => setPhotoDropContactSheet(false)}
            onDrop={(e) => {
              if (!hasPhotoDragPayload(e.dataTransfer)) return;
              e.preventDefault();
              e.stopPropagation();
              const ids = decodeDraggedPhotoIds(e.dataTransfer);
              setPhotoDropContactSheet(false);
              clearActiveDraggedPhotoIds();
              if (ids.length > 0) onDropPhotosToContactSheet?.(ids);
            }}
            aria-label="Open Contact Sheet Generator"
            title="Contact Sheet Generator (Ctrl+Shift+E) — Drop photos to open"
            className={`w-8 h-8 rounded-lg flex items-center justify-center text-amber-400 hover:bg-amber-500/15 transition-colors ${
              photoDropContactSheet ? 'ring-2 ring-amber-400 bg-amber-500/20' : ''
            }`}
          >
            <Grid className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onOpenOrganizerModal}
            aria-label="Open Automated File Organizer"
            title="Automated File Organizer (Ctrl+Shift+M)"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-sky-400 hover:bg-sky-500/15 transition-colors"
          >
            <FolderCog className="w-4 h-4" />
          </button>
        </div>
      </aside>
    );
  }

  const activeFilterCount = selectedCategoryIds.length + excludedCategoryIds.length;
  const isManualSort = tagSortBy === 'manual' && tagSortDir === 'asc';

  return (
    <aside
      aria-label="Category and People Manager Sidebar"
      data-testid="category-sidebar"
      style={{ width: `${width}px` }}
      className="bg-[#0F1012] flex flex-col flex-1 min-h-0 w-full shrink-0 select-none overflow-hidden"
    >
      {/* Sidebar Header: Compact 2-Tab Segmented Switch (Catalog | Folders) flush under PROJECTS bar */}
      <div className="h-10 px-2 bg-[#141518] border-b border-neutral-800/80 flex items-center justify-between gap-1.5 shrink-0">
        <div
          ref={topTabListRef}
          role="tablist"
          aria-label="Sidebar Top Section"
          className="relative flex-1 min-w-0 grid grid-cols-2 gap-0.5 p-0.5 rounded-md bg-[#0F1012] border border-neutral-800/90"
        >
          <SlidingIndicator
            containerRef={topTabListRef}
            activeSelector='[aria-selected="true"]'
            dependencyKey={activeTopTab}
            className="rounded bg-[#1B1D21] border border-neutral-700/70"
          />
          <button
            type="button"
            role="tab"
            aria-selected={activeTopTab === 'catalog'}
            data-testid="sidebar-tab-catalog"
            onClick={() => setActiveTopTab('catalog')}
            className={`relative z-10 h-6 px-2 rounded text-[11px] font-medium st-seg-btn truncate cursor-pointer ${
              activeTopTab === 'catalog'
                ? 'text-white'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            Catalog
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTopTab === 'folders'}
            data-testid="sidebar-tab-folders"
            onClick={() => setActiveTopTab('folders')}
            className={`relative z-10 h-6 px-2 rounded text-[11px] font-medium st-seg-btn truncate cursor-pointer flex items-center justify-center gap-1 ${
              activeTopTab === 'folders'
                ? 'text-white'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <span className="truncate">Folders</span>
          </button>
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Collapse Category Sidebar"
          title="Collapse Sidebar"
          className="p-1 rounded-md text-neutral-500 hover:text-neutral-200 hover:bg-neutral-800/80 transition-colors shrink-0 cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
      </div>

      {activeTopTab === 'folders' ? (
        <div
          data-testid="folders-top-slot"
          className="flex flex-col flex-1 min-h-0 overflow-hidden"
        >
          <FolderTreePanel
            sources={sources}
            photos={photos}
            selectedFolderId={selectedFolderId}
            selectedFolderIds={selectedFolderIds}
            selectedPhotoIds={selectedPhotoIds}
            onSelectFolder={(id) => onSelectFolder?.(id)}
            onSelectFolders={onSelectFolders}
            onSelectPhotoFromTree={onSelectPhotoFromTree}
            onPhotoContextMenu={onPhotoContextMenu}
            onCopyFolders={onCopyFolders}
            includeSubfolders={includeSubfolders}
            onToggleIncludeSubfolders={() => onToggleIncludeSubfolders?.()}
            offlineSourceIds={offlineSourceIds}
            unseenSourceIds={unseenSourceIds}
            removableSourceIds={removableSourceIds}
            pendingNewSubfolders={pendingNewSubfolders}
            onAcceptAllNewSubfolders={onAcceptAllNewSubfolders}
            onChooseNewSubfolders={onChooseNewSubfolders}
            onIgnoreNewSubfolders={onIgnoreNewSubfolders}
            onCreateTagsFromFolders={onCreateTagsFromFolders}
            onDropPhotosToFolder={onDropPhotosToFolder}
            onMoveFolder={onMoveFolder}
            onAddFolderSource={onAddFolderSource}
            onAddFilesSource={onAddFilesSource}
            onCreateVirtualFolder={onCreateVirtualFolder}
            onRenameVirtualFolder={onRenameVirtualFolder}
            onRenameFolder={onRenameFolder}
            renamingFolderId={renamingFolderId}
            onRequestRenameFolder={onRequestRenameFolder}
            onClearRenamingFolder={onClearRenamingFolder}
            creatingNestedUnderId={creatingNestedUnderId}
            onClearCreatingNested={onClearCreatingNested}
            onResyncAllSources={onResyncAllSources}
            onRelocateSource={onRelocateSource}
            onToggleSourceEnabled={onToggleSourceEnabled}
            onFolderContextMenu={onFolderContextMenu}
            onFolderAreaContextMenu={onFolderAreaContextMenu}
          />
        </div>
      ) : (
        <>
      {/* Consolidated 4-Tab Filter Area: Type | Rating | Camera | Date */}
      <div
        data-testid="sidebar-filter-tabs-panel"
        className="border-b border-neutral-800/80 shrink-0 bg-[#111216]/70"
      >
        <div
          ref={filterTabListRef}
          role="tablist"
          aria-label="Catalog filters"
          className="relative grid grid-cols-4 border-b border-neutral-800/60"
        >
          {(
            [
              {
                id: 'type' as const,
                label: 'Type',
                hasFilter: fileTypeFilter.kind !== 'all',
              },
              {
                id: 'rating' as const,
                label: 'Rating',
                hasFilter:
                  ratingFilter !== null ||
                  filterMode === 'tagged' ||
                  filterMode === 'untagged' ||
                  filterMode === 'rejected',
              },
              {
                id: 'camera' as const,
                label: 'Camera',
                hasFilter: exifFacetFilter !== null,
              },
              {
                id: 'date' as const,
                label: 'Date',
                hasFilter: Boolean(
                  dateFilter &&
                    (dateFilter.year ||
                      dateFilter.month ||
                      dateFilter.day ||
                      dateFilter.hourStart !== undefined ||
                      dateFilter.hourEnd !== undefined)
                ),
              },
            ]
          ).map((tab) => {
            const isSelected = activeFilterTab === tab.id && filterPanelOpen;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                data-active={isSelected ? 'true' : 'false'}
                aria-selected={isSelected}
                data-testid={`sidebar-filter-tab-${tab.id}`}
                onClick={() => {
                  if (activeFilterTab === tab.id && filterPanelOpen) {
                    setFilterPanelOpen(false);
                  } else {
                    setActiveFilterTab(tab.id);
                    setFilterPanelOpen(true);
                  }
                }}
                className={`relative h-8 px-1 text-[10.5px] font-semibold tracking-wide flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                  isSelected
                    ? 'text-white'
                    : tab.hasFilter
                    ? 'text-neutral-200 hover:text-white'
                    : 'text-neutral-500 hover:text-neutral-200'
                }`}
              >
                <span className="truncate">{tab.label}</span>
                {tab.hasFilter && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--st-accent)] shrink-0" />
                )}
              </button>
            );
          })}
          {filterPanelOpen && (
            <SlidingIndicator
              containerRef={filterTabListRef}
              activeSelector='[role="tab"][aria-selected="true"]'
              dependencyKey={`${activeFilterTab}:${filterPanelOpen}`}
              className="rounded-none bg-white/[0.04] border-b-2 border-[var(--st-accent)]"
            />
          )}
        </div>

        {/* Collapsible Tab Body */}
        {filterPanelOpen && (
          <div className="px-2.5 py-2 max-h-[210px] overflow-y-auto">
            {activeFilterTab === 'type' && onChangeFileTypeFilter && (
              <div data-testid="filter-tab-body-type" className="space-y-0.5">
                <button
                  type="button"
                  data-testid="file-type-filter-all"
                  onClick={() => {
                    onChangeFileTypeFilter({ kind: 'all' });
                  }}
                  className={`w-full flex items-center justify-between px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    fileTypeFilter.kind === 'all'
                      ? 'bg-neutral-800/90 text-white border border-neutral-700/80'
                      : 'text-neutral-400 hover:bg-neutral-800/60 hover:text-neutral-100 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Layers className="w-3 h-3 text-neutral-400 shrink-0" />
                    All
                  </span>
                  <span className="font-mono text-[11px] tabular-nums">{fileTypeCounts.all}</span>
                </button>

                <button
                  type="button"
                  data-testid="file-type-filter-jpeg"
                  onClick={() =>
                    onChangeFileTypeFilter(
                      fileTypeFilter.kind === 'jpeg' ? { kind: 'all' } : { kind: 'jpeg' }
                    )
                  }
                  className={`w-full flex items-center justify-between px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    fileTypeFilter.kind === 'jpeg'
                      ? 'bg-white/15 text-white border border-white/40'
                      : 'text-neutral-400 hover:bg-neutral-800/60 hover:text-neutral-100 border border-transparent'
                  }`}
                >
                  <span className="truncate">JPEG</span>
                  <span className="font-mono text-[11px] tabular-nums">{fileTypeCounts.jpeg}</span>
                </button>

                <div className="space-y-0.5">
                  <div
                    className={`flex items-center rounded-md border transition-colors ${
                      fileTypeFilter.kind === 'raw' && !fileTypeFilter.ext
                        ? 'bg-white/15 text-white border-white/40'
                        : 'text-neutral-400 hover:bg-neutral-800/60 hover:text-neutral-100 border-transparent'
                    }`}
                  >
                    {fileTypeCounts.rawByExt.length > 0 && (
                      <button
                        type="button"
                        aria-label={rawExtsExpanded ? 'Collapse RAW formats' : 'Expand RAW formats'}
                        onClick={() => setRawExtsExpanded((v) => !v)}
                        className="pl-1.5 pr-0.5 py-1 text-neutral-500 hover:text-neutral-200 cursor-pointer"
                      >
                        <ChevronRight
                          data-open={rawExtsExpanded ? 'true' : 'false'}
                          className="w-3 h-3 st-chevron"
                        />
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="file-type-filter-raw"
                      onClick={() =>
                        onChangeFileTypeFilter(
                          fileTypeFilter.kind === 'raw' && !fileTypeFilter.ext
                            ? { kind: 'all' }
                            : { kind: 'raw' }
                        )
                      }
                      className={`flex-1 min-w-0 flex items-center justify-between py-1 pr-2 text-xs font-medium cursor-pointer ${
                        fileTypeCounts.rawByExt.length > 0 ? 'pl-0.5' : 'pl-2'
                      }`}
                    >
                      <span className="truncate">RAW</span>
                      <span className="font-mono text-[11px] tabular-nums">{fileTypeCounts.rawTotal}</span>
                    </button>
                  </div>

                  {rawExtsExpanded && fileTypeCounts.rawByExt.length > 0 && (
                    <div className="pl-4 space-y-0.5">
                      {fileTypeCounts.rawByExt.map(({ ext, count }) => {
                        const isExtActive =
                          fileTypeFilter.kind === 'raw' && fileTypeFilter.ext === ext;
                        return (
                          <button
                            key={ext}
                            type="button"
                            data-testid={`file-type-filter-raw-${ext}`}
                            onClick={() =>
                              onChangeFileTypeFilter(
                                isExtActive ? { kind: 'all' } : { kind: 'raw', ext }
                              )
                            }
                            className={`w-full flex items-center justify-between px-2 py-0.5 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                              isExtActive
                                ? 'bg-[var(--st-accent)]/20 text-[var(--st-accent-text)] border border-[var(--st-accent)]/50 font-semibold'
                                : 'text-neutral-400 hover:bg-neutral-800/50 hover:text-neutral-200 border border-transparent'
                            }`}
                          >
                            <span className="truncate">.{ext}</span>
                            <span className="tabular-nums">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeFilterTab === 'rating' && (
              <div data-testid="filter-tab-body-rating" className="space-y-2">
                {onChangeRatingFilter && (
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((stars) => {
                      const activeMode =
                        ratingFilter !== null &&
                        ratingFilter !== 'unrated' &&
                        ratingFilter.stars === stars
                          ? ratingFilter.mode
                          : null;
                      const exactCount = ratingCounts.exact[stars] || 0;
                      const gteCount = ratingCounts.atLeast[stars] || 0;
                      return (
                        <button
                          key={`rate_${stars}`}
                          type="button"
                          data-testid={`quick-view-rating-${stars}`}
                          data-mode={activeMode || 'off'}
                          onClick={() => {
                            const next =
                              !ratingFilter || ratingFilter === 'unrated' || ratingFilter.stars !== stars
                                ? { stars, mode: 'eq' as const }
                                : ratingFilter.mode === 'eq'
                                  ? { stars, mode: 'gte' as const }
                                  : null;
                            onChangeRatingFilter(next);
                          }}
                          title={
                            activeMode === 'eq'
                              ? `Exact ${stars}★ (${exactCount} photos) — click again for ${stars}★+`
                              : activeMode === 'gte'
                                ? `${stars}★ or higher (${gteCount} photos) — click again to clear`
                                : `Click for exact ${stars}★ (${exactCount}) · twice for ${stars}★+ (${gteCount})`
                          }
                          className={`flex-1 min-w-0 h-6 rounded-md border text-[10px] font-mono tabular-nums flex items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                            activeMode === 'gte'
                              ? 'bg-[var(--st-accent)]/20 border-[var(--st-accent)]/70 text-[var(--st-accent-text)] font-semibold'
                              : activeMode === 'eq'
                                ? 'bg-white/15 border-white/45 text-white font-semibold'
                                : 'bg-[#141518] border-neutral-800 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100'
                          }`}
                        >
                          <span>{stars}</span>
                          <Star
                            className={`w-2.5 h-2.5 shrink-0 ${
                              activeMode === 'gte'
                                ? 'text-[var(--st-accent)] fill-[var(--st-accent)]'
                                : activeMode === 'eq'
                                  ? 'text-white fill-white'
                                  : 'text-neutral-500'
                            }`}
                          />
                          {activeMode === 'gte' && <span className="text-[9px] leading-none">+</span>}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      data-testid="quick-view-rating-unrated"
                      onClick={() =>
                        onChangeRatingFilter(ratingFilter === 'unrated' ? null : 'unrated')
                      }
                      title={`Unrated (${ratingCounts.unrated} photos)`}
                      className={`h-6 px-1.5 rounded-md border text-[10px] font-medium shrink-0 transition-colors cursor-pointer ${
                        ratingFilter === 'unrated'
                          ? 'bg-white/15 border-white/45 text-white font-semibold'
                          : 'bg-[#141518] border-neutral-800 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100'
                      }`}
                    >
                      None
                    </button>
                  </div>
                )}

                {/* Compact Tagged / Untagged Toggles */}
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    data-testid="rating-tab-tagged-toggle"
                    onClick={() =>
                      onSelectFilterMode(filterMode === 'tagged' ? 'all' : 'tagged')
                    }
                    className={`h-6 px-2 rounded-md border text-[10.5px] font-medium flex items-center justify-between transition-colors cursor-pointer ${
                      filterMode === 'tagged'
                        ? 'bg-white/15 border-white/45 text-white'
                        : 'bg-[#141518] border-neutral-800 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100'
                    }`}
                  >
                    <span className="truncate">Tagged</span>
                    <span className="font-mono text-[10px] tabular-nums">{taggedCount}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="rating-tab-untagged-toggle"
                    onClick={() =>
                      onSelectFilterMode(filterMode === 'untagged' ? 'all' : 'untagged')
                    }
                    className={`h-6 px-2 rounded-md border text-[10.5px] font-medium flex items-center justify-between transition-colors cursor-pointer ${
                      filterMode === 'untagged'
                        ? 'bg-white/15 border-white/45 text-white'
                        : 'bg-[#141518] border-neutral-800 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100'
                    }`}
                  >
                    <span className="truncate">Untagged</span>
                    <span className="font-mono text-[10px] tabular-nums">{untaggedCount}</span>
                  </button>
                </div>

                {/* Rejected row & Delete Rejected shown ONLY when rejectedCount > 0 */}
                {rejectedCount > 0 && (
                  <div className="flex items-center gap-1 pt-0.5">
                    <button
                      type="button"
                      data-testid="rating-tab-rejected-toggle"
                      onClick={() =>
                        onSelectFilterMode(filterMode === 'rejected' ? 'all' : 'rejected')
                      }
                      className={`flex-1 min-w-0 h-6 px-2 rounded-md border text-[10.5px] font-medium flex items-center justify-between transition-colors cursor-pointer ${
                        filterMode === 'rejected'
                          ? 'bg-rose-500/25 border-rose-500/60 text-rose-100'
                          : 'bg-[#141518] border-rose-500/30 text-rose-300 hover:bg-rose-500/15'
                      }`}
                    >
                      <span className="truncate">Rejected (X)</span>
                      <span className="font-mono text-[10px] tabular-nums">{rejectedCount}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="rating-tab-delete-rejected"
                      onClick={onPurgeRejectedPhotos}
                      title={`Delete ${rejectedCount} rejected photo${rejectedCount === 1 ? '' : 's'}`}
                      className="h-6 px-2 rounded-md border border-rose-500/35 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-[10.5px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3 shrink-0" />
                      <span>Delete</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {activeFilterTab === 'camera' && onChangeExifFacetFilter && (
              <div data-testid="filter-tab-body-camera" className="space-y-1.5">
                <div
                  role="tablist"
                  aria-label="Camera and exposure facets"
                  className="grid grid-cols-5 gap-0.5 bg-[#141518] p-0.5 rounded-lg border border-neutral-800/80"
                >
                  {EXIF_SUB_SORT_KEYS.map((tab) => {
                    const isTabActive = activeExifTab === tab.key;
                    const hasFilterOnTab = exifFacetFilter?.key === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        aria-selected={isTabActive}
                        data-testid={`exif-tab-${tab.key}`}
                        onClick={() => setActiveExifTab(tab.key)}
                        title={tab.label}
                        className={`px-1 py-0.5 rounded text-[10px] font-mono font-semibold transition-colors relative cursor-pointer ${
                          isTabActive
                            ? 'bg-neutral-800 text-white'
                            : hasFilterOnTab
                            ? 'text-neutral-200 hover:bg-neutral-900'
                            : 'text-neutral-500 hover:text-neutral-200'
                        }`}
                      >
                        {tab.shortLabel}
                        {hasFilterOnTab && !isTabActive && (
                          <span className="absolute top-0.5 right-0.5 w-1 h-1 rounded-full bg-white/80" />
                        )}
                      </button>
                    );
                  })}
                </div>

                {exifFacetBuckets.length === 0 ? (
                  <div className="px-2 py-1 text-[11px] text-neutral-500">
                    No EXIF values detected
                  </div>
                ) : (
                  <div className="max-h-32 overflow-y-auto space-y-0.5">
                    {exifFacetBuckets.map((bucket) => {
                      const isActive =
                        exifFacetFilter?.key === activeExifTab &&
                        exifFacetFilter.value === bucket.value;
                      return (
                        <button
                          key={`${activeExifTab}_${bucket.value}`}
                          type="button"
                          data-testid={`exif-bucket-${activeExifTab}`}
                          onClick={() => {
                            if (isActive) {
                              onChangeExifFacetFilter(null);
                            } else {
                              onChangeExifFacetFilter({
                                key: activeExifTab,
                                value: bucket.value,
                              });
                            }
                          }}
                          title={`Filter by ${bucket.value} (${bucket.count} photos)`}
                          className={`w-full flex items-center justify-between px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-white/15 text-white border border-white/40'
                              : 'text-neutral-300 hover:bg-neutral-800/70 hover:text-white border border-transparent'
                          }`}
                        >
                          <span className="truncate font-mono text-[11px]">{bucket.value}</span>
                          <span
                            className={`font-mono text-xs tabular-nums shrink-0 pl-2 ${
                              isActive ? 'text-white font-semibold' : 'text-neutral-400'
                            }`}
                          >
                            {bucket.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activeFilterTab === 'date' && onChangeDateFilter && (
              <div data-testid="filter-tab-body-date" className="space-y-1.5">
                {dateHierarchy.years.length === 0 ? (
                  <div className="px-2 py-1 text-[11px] text-neutral-500 flex items-center gap-1.5">
                    <Calendar className="w-3 h-3 shrink-0" />
                    <span>No dates found</span>
                  </div>
                ) : (
                  <>
                    {/* Year row */}
                    <div className="flex flex-wrap gap-1">
                      {dateHierarchy.years.map((y) => {
                        const isActive = dateFilter?.year === y.year;
                        return (
                          <button
                            key={y.year}
                            type="button"
                            data-testid={`date-year-${y.year}`}
                            onClick={() =>
                              onChangeDateFilter(
                                isActive && !dateFilter?.month
                                  ? null
                                  : { year: y.year }
                              )
                            }
                            className={`px-2 py-0.5 rounded border text-[10.5px] font-mono tabular-nums flex items-center gap-1 transition-colors cursor-pointer ${
                              isActive
                                ? 'bg-white/15 border-white/45 text-white font-semibold'
                                : 'bg-[#141518] border-neutral-800 text-neutral-300 hover:bg-neutral-800 hover:text-white'
                            }`}
                          >
                            <span>{y.year}</span>
                            <span className="text-[9.5px] text-neutral-400">{y.count}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Month row (visible once a year is selected) */}
                    {activeYearBucket && activeYearBucket.months.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1 border-t border-neutral-800/60">
                        {activeYearBucket.months.map((m) => {
                          const isActive = dateFilter?.month === m.month;
                          return (
                            <button
                              key={`${activeYearBucket.year}_${m.month}`}
                              type="button"
                              data-testid={`date-month-${activeYearBucket.year}-${m.month}`}
                              onClick={() =>
                                onChangeDateFilter(
                                  isActive && !dateFilter?.day
                                    ? { year: activeYearBucket.year }
                                    : { year: activeYearBucket.year, month: m.month }
                                )
                              }
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-mono tabular-nums flex items-center gap-1 transition-colors cursor-pointer ${
                                isActive
                                  ? 'bg-[var(--st-accent)]/20 border-[var(--st-accent)]/60 text-[var(--st-accent-text)] font-semibold'
                                  : 'bg-[#141518] border-neutral-800 text-neutral-300 hover:bg-neutral-800 hover:text-white'
                              }`}
                            >
                              <span>{formatMonthShort(m.month)}</span>
                              <span className="text-[9px] opacity-75">{m.count}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Day row (visible once a month is selected) */}
                    {activeMonthBucket && activeMonthBucket.days.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1 border-t border-neutral-800/60">
                        {activeMonthBucket.days.map((d) => {
                          const isActive = dateFilter?.day === d.day;
                          return (
                            <button
                              key={d.dateKey}
                              type="button"
                              data-testid={`date-day-${d.dateKey}`}
                              onClick={() =>
                                onChangeDateFilter(
                                  isActive
                                    ? { year: activeYearBucket!.year, month: activeMonthBucket!.month }
                                    : {
                                        year: activeYearBucket!.year,
                                        month: activeMonthBucket!.month,
                                        day: d.day,
                                      }
                                )
                              }
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-mono tabular-nums flex items-center gap-1 transition-colors cursor-pointer ${
                                isActive
                                  ? 'bg-white/15 border-white/50 text-white font-semibold'
                                  : 'bg-[#141518] border-neutral-800 text-neutral-300 hover:bg-neutral-800 hover:text-white'
                              }`}
                            >
                              <span>{d.day}</span>
                              <span className="text-[9px] opacity-75">{d.count}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Compact hour-range filter revealed ONLY after a specific day is selected */}
                    {activeDayBucket && (() => {
                      const hoursSorted = Object.keys(activeDayBucket.hours)
                        .map(Number)
                        .sort((a, b) => a - b);
                      if (hoursSorted.length === 0) return null;
                      const minH = hoursSorted[0];
                      const maxH = hoursSorted[hoursSorted.length - 1];
                      const curStart = dateFilter?.hourStart ?? minH;
                      const curEnd = dateFilter?.hourEnd ?? maxH;
                      return (
                        <div
                          data-testid="date-hour-range"
                          className="pt-1.5 border-t border-neutral-800/60 space-y-1"
                        >
                          <div className="flex items-center justify-between text-[10px] text-neutral-400">
                            <span className="font-semibold uppercase tracking-wider">Hour range</span>
                            <span className="font-mono tabular-nums text-neutral-200">
                              {String(curStart).padStart(2, '0')}:00 – {String(curEnd).padStart(2, '0')}:59
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label="Start hour"
                              data-testid="date-hour-start"
                              value={curStart}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                onChangeDateFilter({
                                  ...dateFilter,
                                  hourStart: v,
                                  hourEnd: Math.max(v, curEnd),
                                });
                              }}
                              className="flex-1 h-6 bg-[#141518] border border-neutral-800 rounded px-1 text-[10.5px] font-mono text-neutral-200 focus:outline-none focus:border-neutral-600"
                            >
                              {hoursSorted.map((h) => (
                                <option key={`hs-${h}`} value={h}>
                                  {String(h).padStart(2, '0')}:00 ({activeDayBucket.hours[h]})
                                </option>
                              ))}
                            </select>
                            <span className="text-neutral-500 text-[10px]">–</span>
                            <select
                              aria-label="End hour"
                              data-testid="date-hour-end"
                              value={curEnd}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                onChangeDateFilter({
                                  ...dateFilter,
                                  hourStart: Math.min(curStart, v),
                                  hourEnd: v,
                                });
                              }}
                              className="flex-1 h-6 bg-[#141518] border border-neutral-800 rounded px-1 text-[10.5px] font-mono text-neutral-200 focus:outline-none focus:border-neutral-600"
                            >
                              {hoursSorted.map((h) => (
                                <option key={`he-${h}`} value={h}>
                                  {String(h).padStart(2, '0')}:59
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      );
                    })()}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Active filter pills (including Clear) shown ONLY when at least one filter is active */}
        {hasAnyActiveFilter && (
          <div
            data-testid="sidebar-active-filter-pills"
            className="px-2.5 py-1.5 border-t border-neutral-800/60 flex flex-wrap items-center gap-1"
          >
            {activeSidebarPills.map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={pill.onRemove}
                className={`h-5 px-1.5 rounded text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer border transition-colors ${
                  pill.tone === 'rose'
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-200 hover:bg-rose-500/25'
                    : pill.tone === 'accent'
                    ? 'bg-[var(--st-accent)]/15 border-[var(--st-accent)]/45 text-[var(--st-accent-text)] hover:bg-[var(--st-accent)]/25'
                    : 'bg-neutral-800 border-neutral-700 text-neutral-200 hover:bg-neutral-700'
                }`}
              >
                <span className="truncate max-w-[110px]">{pill.label}</span>
                <X className="w-2.5 h-2.5 shrink-0 opacity-80" />
              </button>
            ))}
            {onClearAllFilters && (
              <button
                type="button"
                data-testid="quick-views-clear-all"
                onClick={onClearAllFilters}
                className="ml-auto text-[10px] font-medium text-neutral-400 hover:text-white hover:underline px-1 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        )}
      </div>
        </>
      )}

      {/* People & Tags Section — Exclusive to Catalog mode */}
      {activeTopTab !== 'folders' && (
      <>
      {/* People & Tags Header + Icon-Only Sort Controls + Copy Tags */}
      <div className="px-3.5 pt-2.5 pb-1.5 flex items-center justify-between gap-1.5 shrink-0 relative">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 truncate">
            People &amp; Tags
          </span>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={onClearCategoryFilter}
              className="text-[10px] text-amber-400 hover:underline font-medium shrink-0 cursor-pointer"
            >
              ({activeFilterCount})
            </button>
          )}
        </div>

        {/* Icon-Only Sort Controls (Manual / Name / Date Added / Photo Count) + Copy Tags Icon */}
        <div
          role="group"
          aria-label="Sort tags"
          data-testid="tag-sort-icon-bar"
          className="flex items-center gap-0.5 shrink-0"
        >
          <button
            type="button"
            data-testid="sort-tags-manual"
            onClick={() => handleSortClick('manual')}
            aria-label="Manual drag order"
            title="Manual drag order"
            className={`p-1 rounded transition-colors ${
              tagSortBy === 'manual'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-neutral-500 hover:text-neutral-200 hover:bg-neutral-800/80'
            }`}
          >
            <ListOrdered className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-testid="sort-tags-name"
            onClick={() => handleSortClick('name')}
            aria-label="Sort tags by name"
            title={`Sort by name (${
              tagSortBy === 'name' && tagSortDir === 'desc' ? 'Z → A' : 'A → Z'
            })`}
            className={`p-1 rounded transition-colors ${
              tagSortBy === 'name'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-neutral-500 hover:text-neutral-200 hover:bg-neutral-800/80'
            }`}
          >
            {tagSortBy === 'name' && tagSortDir === 'desc' ? (
              <ArrowUpZA className="w-3.5 h-3.5" />
            ) : (
              <ArrowDownAZ className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            data-testid="sort-tags-date"
            onClick={() => handleSortClick('createdAt')}
            aria-label="Sort tags by date added"
            title={`Sort by date added (${
              tagSortBy === 'createdAt' && tagSortDir === 'asc' ? 'Oldest first' : 'Newest first'
            })`}
            className={`p-1 rounded transition-colors ${
              tagSortBy === 'createdAt'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-neutral-500 hover:text-neutral-200 hover:bg-neutral-800/80'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-testid="sort-tags-count"
            onClick={() => handleSortClick('count')}
            aria-label="Sort tags by photo count"
            title={`Sort by photo count (${
              tagSortBy === 'count' && tagSortDir === 'asc' ? 'Fewest first' : 'Most photos first'
            })`}
            className={`p-1 rounded transition-colors ${
              tagSortBy === 'count'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-neutral-500 hover:text-neutral-200 hover:bg-neutral-800/80'
            }`}
          >
            <Hash className="w-3.5 h-3.5" />
          </button>

          {otherProjectsWithTags.length > 0 && (
            <button
              type="button"
              data-testid="copy-tags-menu-btn"
              onClick={() => setCopyMenuOpen((o) => !o)}
              aria-label="Copy tags from another project"
              title="Copy tags from another project"
              className={`p-1 rounded transition-colors ml-0.5 ${
                copyMenuOpen
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-neutral-500 hover:text-sky-300 hover:bg-neutral-800/80'
              }`}
            >
              <CopyPlus className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Inline Copy-Tags-From-Project Popover */}
        {copyMenuOpen && otherProjectsWithTags.length > 0 && (
          <div
            data-testid="copy-tags-dropdown"
            className="absolute right-3 top-9 z-30 w-56 rounded-lg bg-[#1B1D21] border border-neutral-700/80 shadow-xl p-1.5 space-y-1"
          >
            <div className="px-2 py-1 text-[10px] font-semibold text-neutral-400 uppercase tracking-wider">
              Copy Tags From Project
            </div>
            {otherProjectsWithTags.map((src) => (
              <button
                key={src.id}
                type="button"
                data-testid={`copy-tags-from-${src.id}`}
                onClick={() => {
                  onCopyTagsFromProject(src.id);
                  setCopyMenuOpen(false);
                }}
                className="w-full px-2 py-1.5 rounded-md text-left text-xs text-neutral-200 hover:bg-amber-500/15 hover:text-amber-300 flex items-center justify-between gap-2 transition-colors"
              >
                <span className="truncate">{src.name}</span>
                <span className="font-mono text-[10px] text-neutral-400 shrink-0 tabular-nums">
                  {src.categories.length}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Horizontal People & Tags Face Avatar Quick Strip (matching Stage 2 Image 1) */}
      <div
        data-testid="people-avatar-strip"
        className="px-3 pb-2 flex items-center gap-1.5 overflow-x-auto shrink-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {displayedCategories.slice(0, 8).map((cat) => {
          const isChecked = selectedCategorySet.has(cat.id);
          const count = categoryCounts[cat.id] || 0;
          return (
            <button
              key={`strip_${cat.id}`}
              type="button"
              data-testid={`people-strip-avatar-${cat.id}`}
              onClick={() => onAssignCategoryToCurrentSelection(cat.id)}
              onContextMenu={(e) => {
                if (onCategoryContextMenu) {
                  e.preventDefault();
                  e.stopPropagation();
                  onCategoryContextMenu(e, cat);
                }
              }}
              data-drop-tag-id={cat.id}
              onDragOver={(e) => {
                if (hasPhotoDragPayload(e.dataTransfer)) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'copy';
                  if (photoDropCatId !== `strip_${cat.id}`) setPhotoDropCatId(`strip_${cat.id}`);
                }
              }}
              onDragLeave={() => {
                if (photoDropCatId === `strip_${cat.id}`) setPhotoDropCatId(null);
              }}
              onDrop={(e) => {
                if (!hasPhotoDragPayload(e.dataTransfer)) return;
                e.preventDefault();
                e.stopPropagation();
                const ids = decodeDraggedPhotoIds(e.dataTransfer);
                setPhotoDropCatId(null);
                clearActiveDraggedPhotoIds();
                if (ids.length > 0) onAssignPhotosToCategory?.(ids, cat.id);
              }}
              title={`${cat.name} (${count}) — Click to toggle on selected photo(s) · Right-click to crop face`}
              className={`relative rounded-md p-0.5 transition-all shrink-0 cursor-pointer border ${
                photoDropCatId === `strip_${cat.id}`
                  ? 'border-amber-400 ring-2 ring-amber-400/50 scale-105'
                  : isChecked
                  ? 'border-amber-400 ring-1 ring-amber-400/40 bg-amber-500/10'
                  : 'border-transparent hover:border-neutral-600'
              }`}
            >
              <TagAvatar category={cat} size="lg" shape="rounded" />
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => addTagInputRef.current?.focus()}
          title="Add a new person or tag"
          aria-label="Focus new tag input"
          className="w-8 h-8 rounded-md bg-[#141518] hover:bg-neutral-800 border border-dashed border-neutral-700 hover:border-amber-400/60 text-neutral-400 hover:text-amber-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Add Category Form */}
      <form onSubmit={handleCreate} className="px-3 pb-2.5 border-b border-neutral-800/70 shrink-0">
        <div className="flex items-center gap-1.5">
          <input
            ref={addTagInputRef}
            type="text"
            data-testid="sidebar-add-tag-input"
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.currentTarget.blur();
              }
            }}
            placeholder="Add person or tag..."
            title="Add person or tag (T) — leave empty and press Enter or + to auto-create Tag #1, Tag #2..."
            aria-label="New person or category name"
            className="w-full h-7 px-2.5 text-xs bg-[#141518] border border-neutral-800 rounded-md text-neutral-100 placeholder-neutral-500 focus:outline-none focus:border-amber-500/70"
          />
          <button
            type="submit"
            data-testid="sidebar-add-tag-btn"
            aria-label="Add category"
            title="Add tag (leave empty to auto-create Tag #1, Tag #2...)"
            className="h-7 px-2 bg-[#1B1D21] hover:bg-neutral-700 border border-neutral-700/80 text-neutral-100 font-semibold text-xs rounded-md transition-colors flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
        {totalBanks > 1 && (
          <div className="mt-1.5 flex items-center justify-between">
            <span className="text-[10px] text-neutral-500">Quick-key bank</span>
            <button
              type="button"
              onClick={onCycleBank}
              title="Press Tab to switch quick-key bank (1..0)"
              className="px-1.5 py-0.5 text-[10px] font-mono bg-neutral-900 hover:bg-neutral-800 text-neutral-300 rounded border border-neutral-800 transition-colors"
            >
              Bank {activeBank + 1}/{totalBanks} (Tab)
            </button>
          </div>
        )}
      </form>

      {/* Scrollable Categories List */}
      <div
        ref={categoriesListRef}
        data-testid="people-tags-list-area"
        onMouseDown={(e) => {
          categoryMarqueeBaseRef.current = selectedCategoryIds;
          onCategoryListMouseDown(e);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget && (selectedCategoryIds.length > 0 || excludedCategoryIds.length > 0)) {
            onClearCategoryFilter();
          }
        }}
        onContextMenu={(e) => {
          if (onSidebarEmptyContextMenu) {
            e.preventDefault();
            e.stopPropagation();
            onSidebarEmptyContextMenu(e);
          }
        }}
        onDragOver={(e) => {
          if (draggedIdx !== null) {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
          }
        }}
        onDrop={(e) => {
          if (draggedIdx !== null) {
            e.preventDefault();
            e.stopPropagation();
            if (dragOverIdx !== null && draggedIdx !== dragOverIdx) {
              onReorderCategories?.(draggedIdx, dragOverIdx);
            }
            setDraggedIdx(null);
            setDragOverIdx(null);
          }
        }}
        className="relative flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1"
      >
        <MarqueeSelectionBox rect={categoryMarqueeBox} />
        {categories.length === 0 ? (
          <div
            data-testid="empty-categories-state"
            className="px-3 py-6 text-center space-y-2.5"
          >
            <p className="text-xs text-neutral-400">
              No tags yet. Type above or press{' '}
              <kbd className="px-1 py-0.5 rounded bg-neutral-900 border border-neutral-700 font-mono text-[10px] text-amber-300">
                Alt+Ctrl
              </kbd>{' '}
              to create one.
            </p>
            {otherProjectsWithTags.length > 0 && (
              <div className="pt-1 space-y-1.5">
                <div className="text-[11px] text-neutral-500">Or copy tags from another project:</div>
                <div className="flex flex-col gap-1">
                  {otherProjectsWithTags.map((src) => (
                    <button
                      key={`empty_copy_${src.id}`}
                      type="button"
                      data-testid={`empty-copy-tags-from-${src.id}`}
                      onClick={() => onCopyTagsFromProject(src.id)}
                      className="w-full px-2.5 py-1.5 rounded-md bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 hover:border-amber-500/50 text-xs text-amber-300 font-medium flex items-center justify-between gap-2 transition-colors"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <CopyPlus className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{src.name}</span>
                      </span>
                      <span className="font-mono text-[10px] text-neutral-400 shrink-0 tabular-nums">
                        {src.categories.length}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          displayedCategories.map((cat, displayIdx) => {
            const manualIdx = manualIndexById.get(cat.id) ?? displayIdx;
            const quickKey = getCategoryQuickKey(manualIdx, activeBank);
            const isChecked = selectedCategorySet.has(cat.id);
            const isExcluded = excludedCategorySet.has(cat.id);
            const count = categoryCounts[cat.id] || 0;
            const isEditing = editingId === cat.id;

            if (isEditing) {
              return (
                <div
                  key={cat.id}
                  className="p-2 rounded-md bg-neutral-800/90 border border-neutral-700 space-y-2"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      aria-label={`Color for ${cat.name}`}
                      value={editColor}
                      onChange={(e) => setEditColor(e.target.value)}
                      className="w-6 h-7 rounded bg-neutral-900 border border-neutral-700 cursor-pointer shrink-0"
                    />
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      aria-label={`Edit name for ${cat.name}`}
                      className="w-full h-7 px-2 text-xs bg-neutral-900 border border-neutral-700 rounded text-white focus:outline-none focus:border-amber-500"
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitEdit(cat.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="px-2 py-1 text-[11px] text-neutral-400 hover:text-white rounded"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => commitEdit(cat.id)}
                      className="px-2.5 py-1 text-[11px] bg-amber-500 text-neutral-950 font-semibold rounded flex items-center gap-1"
                    >
                      <Check className="w-3 h-3" /> Save
                    </button>
                  </div>
                </div>
              );
            }

            const isDragOver =
              dragOverIdx === manualIdx && draggedIdx !== null && draggedIdx !== manualIdx;
            const isPhotoDropTarget = photoDropCatId === cat.id;
            const isBeingDragged = draggedIdx === manualIdx;

            return (
              <div
                key={cat.id}
                data-testid={`category-row-${displayIdx}`}
                data-category-id={cat.id}
                data-drop-tag-id={cat.id}
                data-drop-active={isPhotoDropTarget ? 'true' : 'false'}
                draggable={isManualSort}
                onContextMenu={(e) => {
                  if (onCategoryContextMenu) {
                    e.preventDefault();
                    e.stopPropagation();
                    onCategoryContextMenu(e, cat);
                  }
                }}
                onDragStart={(e) => {
                  if (!isManualSort) return;
                  e.stopPropagation();
                  setDraggedIdx(manualIdx);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('application/x-luminance-category', String(manualIdx));
                  e.dataTransfer.setData('text/plain', String(manualIdx));
                }}
                onDragOver={(e) => {
                  if (hasPhotoDragPayload(e.dataTransfer)) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'copy';
                    if (photoDropCatId !== cat.id) setPhotoDropCatId(cat.id);
                    return;
                  }
                  if (!isManualSort) return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverIdx !== manualIdx) {
                    setDragOverIdx(manualIdx);
                  }
                }}
                onDragLeave={() => {
                  if (photoDropCatId === cat.id) setPhotoDropCatId(null);
                }}
                onDrop={(e) => {
                  if (hasPhotoDragPayload(e.dataTransfer)) {
                    e.preventDefault();
                    e.stopPropagation();
                    const ids = decodeDraggedPhotoIds(e.dataTransfer);
                    setPhotoDropCatId(null);
                    clearActiveDraggedPhotoIds();
                    if (ids.length > 0) {
                      onAssignPhotosToCategory?.(ids, cat.id);
                    }
                    return;
                  }
                  if (!isManualSort) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const rawFrom =
                    e.dataTransfer.getData('application/x-luminance-category') ||
                    e.dataTransfer.getData('text/plain');
                  const from =
                    draggedIdx !== null
                      ? draggedIdx
                      : rawFrom !== ''
                      ? Number(rawFrom)
                      : -1;
                  if (!Number.isNaN(from) && from >= 0 && from !== manualIdx) {
                    onReorderCategories?.(from, manualIdx);
                  }
                  setDraggedIdx(null);
                  setDragOverIdx(null);
                }}
                onDragEnd={(e) => {
                  e.stopPropagation();
                  setDraggedIdx(null);
                  setDragOverIdx(null);
                  setPhotoDropCatId(null);
                }}
                className={`group flex items-center justify-between px-2 py-1 rounded-lg border transition-colors ${
                  isPhotoDropTarget || isDragOver
                    ? 'bg-amber-500/15 border-amber-400/70 ring-1 ring-amber-400/40'
                    : isBeingDragged
                    ? 'opacity-45 border-dashed border-amber-500/60 bg-[#141518]'
                    : isExcluded
                    ? 'bg-rose-950/25 border-rose-500/40 text-rose-200'
                    : isChecked
                    ? 'bg-amber-500/12 border-amber-500/45 text-white'
                    : 'bg-transparent hover:bg-[#141518] border-transparent hover:border-neutral-800/80 text-neutral-200'
                }`}
              >
                {/* Drag Handle + Exclude Toggle + Full Clickable Filter Card */}
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <span
                    data-testid={`category-drag-handle-${displayIdx}`}
                    title={
                      isManualSort
                        ? 'Drag to reorder tag priority & quick-key'
                        : 'Switch to Manual Order icon to drag-reorder'
                    }
                    className={`shrink-0 flex items-center ${
                      isManualSort
                        ? 'text-neutral-600 group-hover:text-amber-400 cursor-grab active:cursor-grabbing'
                        : 'text-neutral-800 cursor-default'
                    }`}
                  >
                    <GripVertical className="w-3.5 h-3.5" />
                  </span>
                  {onToggleExcludeCategoryFilter && (
                    <button
                      type="button"
                      data-testid={`exclude-category-${cat.id}`}
                      aria-label={`Exclude ${cat.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleExcludeCategoryFilter(cat.id);
                      }}
                      title={
                        isExcluded
                          ? `Stop excluding "${cat.name}"`
                          : `Exclude photos tagged with "${cat.name}" from view`
                      }
                      className={`p-0.5 rounded border transition-colors shrink-0 ${
                        isExcluded
                          ? 'bg-rose-500/25 border-rose-500/60 text-rose-300'
                          : 'bg-neutral-950/70 border-neutral-800 text-neutral-500 hover:text-rose-400 hover:border-rose-500/40'
                      }`}
                    >
                      <Ban className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-pressed={isChecked}
                    aria-label={`Filter by ${cat.name}`}
                    onClick={(e) => {
                      if (!onSetSelectedCategories) {
                        onToggleSelectCategoryFilter(cat.id);
                        return;
                      }
                      const isCtrl = e.ctrlKey || e.metaKey;
                      const isShift = isShiftActiveOrRecent(e);
                      if (isShift) {
                        const anchorId =
                          categoryAnchorIdRef.current ||
                          selectedCategoryIds[selectedCategoryIds.length - 1] ||
                          cat.id;
                        const orderedIds = displayedCategories.map((c) => c.id);
                        const aIdx = orderedIds.indexOf(anchorId);
                        const bIdx = orderedIds.indexOf(cat.id);
                        if (aIdx >= 0 && bIdx >= 0) {
                          const start = Math.min(aIdx, bIdx);
                          const end = Math.max(aIdx, bIdx);
                          const range = orderedIds.slice(start, end + 1);
                          onSetSelectedCategories(
                            isCtrl
                              ? Array.from(new Set([...selectedCategoryIds, ...range]))
                              : range
                          );
                        } else {
                          onSetSelectedCategories([cat.id]);
                        }
                        return;
                      }
                      if (isCtrl) {
                        onToggleSelectCategoryFilter(cat.id);
                        categoryAnchorIdRef.current = cat.id;
                        return;
                      }
                      // Plain single click: replace selection with only this tag (or clear if already sole selected)
                      categoryAnchorIdRef.current = cat.id;
                      if (selectedCategoryIds.length === 1 && selectedCategoryIds[0] === cat.id) {
                        onSetSelectedCategories([]);
                      } else {
                        onSetSelectedCategories([cat.id]);
                      }
                    }}
                    title={
                      isChecked
                        ? `Click to filter only "${cat.name}" (Ctrl/Shift to multi-select)`
                        : `Filter photos by "${cat.name}" (Ctrl/Shift to multi-select)`
                    }
                    className={`flex items-center gap-2 min-w-0 flex-1 text-left py-0.5 cursor-pointer transition-colors ${
                      isExcluded ? 'line-through opacity-80' : ''
                    }`}
                  >
                    <TagAvatar category={cat} size="md" shape="rounded" />
                    <span className="text-xs font-medium truncate flex-1 flex items-center gap-1">
                      <span className="truncate">{cat.name}</span>
                      {isExcluded && (
                        <span className="px-1 py-0.2 rounded text-[9px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40 shrink-0">
                          EXCL
                        </span>
                      )}
                    </span>
                  </button>
                </div>

                {/* Right: Quick-key badge, photo count, and edit/delete actions */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {quickKey !== null && (
                    <span
                      title={`Hold Alt + ${quickKey} to toggle`}
                      className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-neutral-950 text-neutral-400 border border-neutral-800"
                    >
                      Alt+{quickKey}
                    </span>
                  )}
                  <span
                    className={`font-mono text-xs tabular-nums min-w-[1.5rem] text-right ${
                      isPhotoDropTarget ? 'text-amber-200 font-bold' : 'text-neutral-300'
                    }`}
                  >
                    {isPhotoDropTarget && draggedPhotoCount > 0
                      ? `+${draggedPhotoCount}`
                      : count}
                  </span>
                  <div className="hidden group-hover:flex items-center gap-0.5 pl-1">
                    <button
                      type="button"
                      onClick={() => startEditing(cat)}
                      aria-label={`Rename ${cat.name}`}
                      className="p-1 text-neutral-400 hover:text-white rounded"
                    >
                      <Edit2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCategory(cat.id)}
                      aria-label={`Delete ${cat.name}`}
                      className="p-1 text-neutral-400 hover:text-rose-400 rounded"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
      </>
      )}
      {/* Fixed h-8 footer aligned flush with center workspace bottom EXIF status bar */}
      <div
        data-testid="sidebar-tags-hint"
        className="h-8 px-3 border-t border-neutral-800/80 bg-[#0F1012] flex items-center justify-between gap-2 text-[10.5px] text-neutral-500 tabular-nums shrink-0"
      >
        {activeTopTab === 'folders' ? (
          <span className="truncate">
            {`${sources.length} ${sources.length === 1 ? 'folder' : 'folders'} • ${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}`}
          </span>
        ) : selectedCategoryIds.length > 0 ? (
          <>
            <span className="text-[10.5px] text-neutral-400 truncate">
              {selectedCategoryIds.length} selected
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {onSelectAllCategories && (
                <button
                  type="button"
                  data-testid="people-tags-select-all-btn"
                  onClick={onSelectAllCategories}
                  className="px-1.5 py-0.5 rounded bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-[10px] font-medium text-neutral-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  Select All
                </button>
              )}
              <button
                type="button"
                data-testid="people-tags-deselect-all-btn"
                onClick={onClearCategoryFilter}
                className="px-1.5 py-0.5 rounded bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-[10px] font-medium text-neutral-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                Deselect All
              </button>
            </div>
          </>
        ) : (
          <span className="truncate">
            {`${categories.length} ${categories.length === 1 ? 'tag' : 'tags'} • Alt+Ctrl to add`}
          </span>
        )}
      </div>
    </aside>
  );
});

CategorySidebar.displayName = 'CategorySidebar';
