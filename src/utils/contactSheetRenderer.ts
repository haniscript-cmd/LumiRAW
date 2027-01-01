import {
  AspectRatioPreset,
  ContactSheetBorderConfig,
  ContactSheetCellCrop,
  ContactSheetPage,
  ContactSheetWatermarkConfig,
  FilenameOverlayStyle,
  FitMode,
  GridPreset,
  PhotoAsset,
} from '../types/studio';
import {
  getPhotoOrientationInfo,
  getRegisteredPhotoBaseDimensions,
  registerPhotoBaseDimensions,
} from './cullingLogic';
import {
  orientationTagToDegrees,
  readJpegExifOrientationTag,
} from './imageBaking';
import { logInfo, logWarn } from './debugLogger';
import {
  buildLumiFullResUrl,
  getLumiNative,
  resolvePhotoDiskPath,
} from './nativeBridge';

type DrawableSource = HTMLCanvasElement | HTMLImageElement;

const tileCache = new Map<string, DrawableSource>();
const pendingTilePromises = new Map<string, Promise<DrawableSource | null>>();
const blobUrlFallbackCache = new WeakMap<Blob, string>();
const MAX_TILE_CACHE_ENTRIES = 48;
const PREVIEW_TILE_MAX_DIM = 1400;
const FULL_RES_ZOOM_MAX_DIM = 3200;
const EXPORT_TILE_MAX_DIM = 4096;

// Bounded LRU crisp preview cache (1400px sourced from full-res, used at zoom 1.0 so cells are never blurry)
const previewHiResTileCache = new Map<string, DrawableSource>();
const pendingPreviewHiResPromises = new Map<string, Promise<DrawableSource | null>>();
const MAX_PREVIEW_HIRES_ENTRIES = 24;

// Bounded LRU full-resolution cache for zoomed Contact Sheet cells (zoom > 1.05)
const contactSheetFullResCache = new Map<string, DrawableSource>();
const pendingFullResTilePromises = new Map<string, Promise<DrawableSource | null>>();
const MAX_FULL_RES_CACHE_ENTRIES = 16;

// Single-image composite slide thumbnail cache (88x88 retina data URL per slide)
const slideThumbCache = new Map<string, string>();
const pendingSlideThumbJobs = new Map<string, Promise<string | null>>();
const MAX_SLIDE_THUMB_CACHE = 320;
let activeSlideThumbWorkers = 0;
const MAX_SLIDE_THUMB_WORKERS = 2;
const slideThumbQueue: Array<() => void> = [];

function runNextSlideThumbJob() {
  while (activeSlideThumbWorkers < MAX_SLIDE_THUMB_WORKERS && slideThumbQueue.length > 0) {
    const task = slideThumbQueue.shift();
    if (task) task();
  }
}

export function buildSlideCompositeThumbKey(
  page: ContactSheetPage,
  grid: GridPreset
): string {
  const cols = Math.max(1, Math.min(4, grid.cols));
  const rows = Math.max(1, Math.min(4, grid.rows));
  const isJustified = page.layoutMode === 'justified';
  const maxSlots = isJustified ? Math.max(1, page.photos.length) : cols * rows;
  const parts = page.photos
    .slice(0, maxSlots)
    .map((p) => `${p.id}:${((p.rotation || 0) % 360 + 360) % 360}`);
  const modeTag = isJustified ? 'J' : page.layoutMode === 'smart' ? 'S' : 'M';
  const aw = page.aspectPreset?.width || 0;
  const ah = page.aspectPreset?.height || 0;
  return `${modeTag}:${aw}x${ah}:${cols}x${rows}|${parts.join(',')}`;
}

export function getCachedSlideCompositeThumb(key: string): string | null {
  return slideThumbCache.get(key) || null;
}

function putSlideThumbInCache(key: string, dataUrl: string) {
  if (slideThumbCache.has(key)) {
    slideThumbCache.delete(key);
  } else if (slideThumbCache.size >= MAX_SLIDE_THUMB_CACHE) {
    const oldest = slideThumbCache.keys().next().value;
    if (oldest) slideThumbCache.delete(oldest);
  }
  slideThumbCache.set(key, dataUrl);
}

/**
 * Generates ONE tiny 88×88 composite JPEG thumbnail for a right-sidebar slide row
 * using lightweight thumbnails (never full 30MB RAW/JPEG blobs!) with strict concurrency
 * throttling so 250+ sheets stay silky smooth with minimal RAM.
 */
export function renderSlideCompositeThumb(
  page: ContactSheetPage,
  grid: GridPreset,
  cacheKey: string
): Promise<string | null> {
  const hit = slideThumbCache.get(cacheKey);
  if (hit) return Promise.resolve(hit);

  const pending = pendingSlideThumbJobs.get(cacheKey);
  if (pending) return pending;

  const jobPromise = new Promise<string | null>((resolve) => {
    const execute = async () => {
      activeSlideThumbWorkers++;
      try {
        const size = 88;
        const isJustified = page.layoutMode === 'justified';
        const thumbAspects = isJustified
          ? computePhotoAspectList(page.photos)
          : undefined;
        let aw = page.aspectPreset?.width || size;
        let ah = page.aspectPreset?.height || size;
        if (isJustified && thumbAspects && thumbAspects.length > 0) {
          const tight = computeTightJustifiedAspectFromAspects(thumbAspects);
          aw = tight.width;
          ah = tight.height;
        }
        const slideRatio = ah > 0 ? Math.max(0.4, Math.min(2.5, aw / ah)) : 1;

        // Fit the slide's true aspect ratio cleanly inside the 88x88 miniature preview box
        let innerW = size;
        let innerH = size;
        if (slideRatio >= 1) {
          innerW = size;
          innerH = Math.max(24, Math.round(size / slideRatio));
        } else {
          innerH = size;
          innerW = Math.max(24, Math.round(size * slideRatio));
        }
        const ox = Math.round((size - innerW) / 2);
        const oy = Math.round((size - innerH) / 2);

        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#07080A';
        ctx.fillRect(0, 0, size, size);
        ctx.fillStyle = '#111317';
        ctx.fillRect(ox, oy, innerW, innerH);

        const drawMiniPhoto = async (
          photo: PhotoAsset | undefined,
          dx: number,
          dy: number,
          cellW: number,
          cellH: number,
          useContain: boolean
        ) => {
          if (!photo) {
            ctx.fillStyle = '#181A1F';
            ctx.fillRect(dx, dy, cellW, cellH);
            return;
          }
          let drawn = false;
          const miniBlob = photo.thumbBlob;
          if (miniBlob && typeof createImageBitmap === 'function') {
            try {
              const decoded = await decodeBlobWithUprightOrientation(miniBlob, photo, true);
              const rot = ((photo.rotation || 0) % 360 + 360) % 360;
              drawMiniCell(
                ctx,
                decoded.bitmap,
                decoded.bitmap.width,
                decoded.bitmap.height,
                dx,
                dy,
                cellW,
                cellH,
                rot,
                useContain,
                decoded.transform
              );
              decoded.bitmap.close();
              drawn = true;
            } catch {
              // Fall back to thumbnailUrl
            }
          }

          if (!drawn) {
            const src = photo.thumbnailUrl || getSafeBlobObjectUrl(photo);
            if (src) {
              try {
                const img = await loadImageElement(src);
                const rot = ((photo.rotation || 0) % 360 + 360) % 360;
                drawMiniCell(
                  ctx,
                  img,
                  img.naturalWidth || img.width,
                  img.naturalHeight || img.height,
                  dx,
                  dy,
                  cellW,
                  cellH,
                  rot,
                  useContain
                );
                drawn = true;
              } catch {
                // Keep placeholder rect
              }
            }
          }

          if (!drawn) {
            ctx.fillStyle = '#20232A';
            ctx.fillRect(dx, dy, cellW, cellH);
          }
        };

        if (isJustified && page.photos.length > 0) {
          const rects = computeJustifiedSheetCellRects(
            innerW,
            innerH,
            page.photos,
            1,
            thumbAspects
          );
          for (const rect of rects) {
            const photo = page.photos[rect.idx];
            await drawMiniPhoto(
              photo,
              ox + rect.cx,
              oy + rect.cy,
              rect.cellW,
              rect.cellH,
              true
            );
          }
        } else {
          const cols = Math.max(1, Math.min(4, grid.cols));
          const rows = Math.max(1, Math.min(4, grid.rows));
          const maxSlots = cols * rows;
          const gap = 1;
          const cellW = (innerW - gap * (cols - 1)) / cols;
          const cellH = (innerH - gap * (rows - 1)) / rows;
          const slice = page.photos.slice(0, maxSlots);
          for (let i = 0; i < maxSlots; i++) {
            const col = i % cols;
            const row = Math.floor(i / cols);
            const dx = ox + col * (cellW + gap);
            const dy = oy + row * (cellH + gap);
            await drawMiniPhoto(slice[i], dx, dy, cellW, cellH, false);
          }
        }

        const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
        canvas.width = 0;
        canvas.height = 0;
        putSlideThumbInCache(cacheKey, dataUrl);
        resolve(dataUrl);
      } catch {
        resolve(null);
      } finally {
        activeSlideThumbWorkers--;
        pendingSlideThumbJobs.delete(cacheKey);
        runNextSlideThumbJob();
      }
    };

    slideThumbQueue.push(execute);
    runNextSlideThumbJob();
  });

  pendingSlideThumbJobs.set(cacheKey, jobPromise);
  return jobPromise;
}

function drawMiniCell(
  ctx: CanvasRenderingContext2D,
  source: ImageBitmap | HTMLImageElement,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  rot: number,
  useContain = false,
  exifTransform?: ExifOrientationTransform
) {
  if (sw <= 0 || sh <= 0) return;
  const exifSwap = Boolean(exifTransform?.swapAxes);
  const rotSwap = rot === 90 || rot === 270;
  const afterExifW = exifSwap ? sh : sw;
  const afterExifH = exifSwap ? sw : sh;
  const effW = rotSwap ? afterExifH : afterExifW;
  const effH = rotSwap ? afterExifW : afterExifH;
  const scale = useContain
    ? Math.min(dw / effW, dh / effH)
    : Math.max(dw / effW, dh / effH);
  const drawW = sw * scale;
  const drawH = sh * scale;

  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  ctx.translate(dx + dw / 2, dy + dh / 2);
  if (rot !== 0) ctx.rotate((rot * Math.PI) / 180);
  if (exifTransform && exifTransform.tag !== 1) {
    if (exifTransform.flipX || exifTransform.flipY) {
      ctx.scale(exifTransform.flipX ? -1 : 1, exifTransform.flipY ? -1 : 1);
    }
    if (exifTransform.rotateDeg !== 0) {
      ctx.rotate((exifTransform.rotateDeg * Math.PI) / 180);
    }
  }
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

/**
 * Mints (and memoizes per Blob instance) a live object URL for fallback rendering
 * whenever a previously stored thumbnailUrl string becomes stale or revoked.
 */
export function getSafeBlobObjectUrl(photo: PhotoAsset): string {
  const blob = photo.thumbBlob || photo.fullBlob || photo.jpgFile;
  if (!blob) return '';
  let cached = blobUrlFallbackCache.get(blob);
  if (!cached) {
    cached = URL.createObjectURL(blob);
    blobUrlFallbackCache.set(blob, cached);
  }
  return cached;
}

function putInTileCache(key: string, value: DrawableSource) {
  if (tileCache.has(key)) {
    tileCache.delete(key);
  } else if (tileCache.size >= MAX_TILE_CACHE_ENTRIES) {
    const oldestKey = tileCache.keys().next().value;
    if (oldestKey) {
      const oldVal = tileCache.get(oldestKey);
      if (oldVal && 'width' in oldVal && oldVal instanceof HTMLCanvasElement) {
        oldVal.width = 0;
        oldVal.height = 0;
      }
      tileCache.delete(oldestKey);
    }
  }
  tileCache.set(key, value);
}

function releaseDrawable(val: DrawableSource | undefined) {
  if (val && val instanceof HTMLCanvasElement) {
    val.width = 0;
    val.height = 0;
  }
}

function getFullResCacheKey(photo: PhotoAsset): string {
  return `${photo.id}_${photo.fullResUrl || photo.jpgFilename || photo.nefFilename || photo.thumbnailUrl || ''}`;
}

function putInFullResCache(key: string, value: DrawableSource) {
  if (contactSheetFullResCache.has(key)) {
    contactSheetFullResCache.delete(key);
  } else if (contactSheetFullResCache.size >= MAX_FULL_RES_CACHE_ENTRIES) {
    const oldestKey = contactSheetFullResCache.keys().next().value;
    if (oldestKey) {
      releaseDrawable(contactSheetFullResCache.get(oldestKey));
      contactSheetFullResCache.delete(oldestKey);
    }
  }
  contactSheetFullResCache.set(key, value);
}

export function getCachedFullResTile(photo: PhotoAsset): DrawableSource | null {
  const key = getFullResCacheKey(photo);
  const hit = contactSheetFullResCache.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  contactSheetFullResCache.delete(key);
  contactSheetFullResCache.set(key, hit);
  return hit;
}

export function getFullResCacheSize(): number {
  return contactSheetFullResCache.size;
}

function getPreviewHiResCacheKey(photo: PhotoAsset): string {
  return `prevHi_${photo.id}_${photo.fullResUrl || photo.jpgFilename || photo.nefFilename || photo.thumbnailUrl || ''}`;
}

function putInPreviewHiResCache(key: string, value: DrawableSource) {
  if (previewHiResTileCache.has(key)) {
    previewHiResTileCache.delete(key);
  } else if (previewHiResTileCache.size >= MAX_PREVIEW_HIRES_ENTRIES) {
    const oldestKey = previewHiResTileCache.keys().next().value;
    if (oldestKey) {
      releaseDrawable(previewHiResTileCache.get(oldestKey));
      previewHiResTileCache.delete(oldestKey);
    }
  }
  previewHiResTileCache.set(key, value);
}

export function getCachedPreviewHiResTile(photo: PhotoAsset): DrawableSource | null {
  const key = getPreviewHiResCacheKey(photo);
  const hit = previewHiResTileCache.get(key);
  if (!hit) return null;
  previewHiResTileCache.delete(key);
  previewHiResTileCache.set(key, hit);
  return hit;
}

export function clearContactSheetFullResCache(): void {
  for (const val of contactSheetFullResCache.values()) {
    releaseDrawable(val);
  }
  contactSheetFullResCache.clear();
  pendingFullResTilePromises.clear();
  for (const val of previewHiResTileCache.values()) {
    releaseDrawable(val);
  }
  previewHiResTileCache.clear();
  pendingPreviewHiResPromises.clear();
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

/**
 * Computes any remaining EXIF rotation degrees (0 | 90 | 180 | 270) that were NOT
 * already applied by `createImageBitmap(..., { imageOrientation: 'from-image' })`
 * or baked into a thumbnail blob.
 */
export function resolveRemainingExifRotation(params: {
  decodedWidth: number;
  decodedHeight: number;
  embeddedExifTag: number;
  photoExifOrientation?: number;
  isBakedThumb: boolean;
  fromImageRequested: boolean;
}): 0 | 90 | 180 | 270 {
  const {
    decodedWidth,
    decodedHeight,
    embeddedExifTag,
    photoExifOrientation,
    isBakedThumb,
    fromImageRequested,
  } = params;
  const embeddedNon1 = embeddedExifTag > 1 && embeddedExifTag <= 8;
  const metaTag =
    typeof photoExifOrientation === 'number' &&
    photoExifOrientation >= 1 &&
    photoExifOrientation <= 8
      ? photoExifOrientation
      : 1;

  // Baked thumbnails already have orientation = 1 pixels baked upright.
  if (isBakedThumb && !embeddedNon1) {
    return 0;
  }

  // Case 1: Blob itself carries a non-1 EXIF orientation tag.
  if (embeddedNon1) {
    const deg = orientationTagToDegrees(embeddedExifTag);
    if (deg === 90 || deg === 270) {
      // If Chromium already rotated the bitmap to portrait (or tall), don't double-rotate.
      // If it ignored imageOrientation:'from-image' and stayed landscape, apply deg manually.
      if (decodedWidth > decodedHeight && decodedHeight > 0) {
        return deg;
      }
      return 0;
    }
    // For 180° (tag 3/4), trust imageOrientation:'from-image' when requested.
    return fromImageRequested ? 0 : deg;
  }

  // Case 2: Blob has EXIF=1 / stripped header, but photo metadata records non-1 EXIF orientation.
  if (!isBakedThumb && metaTag > 1) {
    const deg = orientationTagToDegrees(metaTag);
    if (deg === 90 || deg === 270) {
      // Only rotate if bitmap is still landscape (wider than tall).
      if (decodedWidth > decodedHeight && decodedHeight > 0) {
        return deg;
      }
      return 0;
    }
    return deg;
  }

  return 0;
}

export interface ExifOrientationTransform {
  tag: number;
  rotateDeg: 0 | 90 | 180 | 270;
  flipX: boolean;
  flipY: boolean;
  swapAxes: boolean;
}

/**
 * Exact 2D canvas transform parameters for EXIF Orientation tags 1..8.
 * Apply `ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1)` BEFORE `ctx.rotate(rotateDeg)`.
 */
export function exifOrientationTagToTransform(tag?: number): ExifOrientationTransform {
  switch (tag) {
    case 2:
      return { tag: 2, rotateDeg: 0, flipX: true, flipY: false, swapAxes: false };
    case 3:
      return { tag: 3, rotateDeg: 180, flipX: false, flipY: false, swapAxes: false };
    case 4:
      return { tag: 4, rotateDeg: 0, flipX: false, flipY: true, swapAxes: false };
    case 5:
      return { tag: 5, rotateDeg: 90, flipX: true, flipY: false, swapAxes: true };
    case 6:
      return { tag: 6, rotateDeg: 90, flipX: false, flipY: false, swapAxes: true };
    case 7:
      return { tag: 7, rotateDeg: 270, flipX: true, flipY: false, swapAxes: true };
    case 8:
      return { tag: 8, rotateDeg: 270, flipX: false, flipY: false, swapAxes: true };
    default:
      return { tag: 1, rotateDeg: 0, flipX: false, flipY: false, swapAxes: false };
  }
}

/**
 * Resolves the effective EXIF Orientation tag (1..8) to apply explicitly on canvas
 * after decoding a bitmap. Avoids double-rotation both when `imageOrientation: 'none'`
 * is honored and on legacy browsers that ignore `'none'` and auto-orient the bitmap.
 */
export function resolveEffectiveExifTagForDecodedBitmap(params: {
  decodedWidth: number;
  decodedHeight: number;
  embeddedExifTag: number;
  photoExifOrientation?: number;
  isBakedThumb: boolean;
  decodedWithNoneOption: boolean;
}): number {
  const {
    decodedWidth,
    decodedHeight,
    embeddedExifTag,
    photoExifOrientation,
    isBakedThumb,
    decodedWithNoneOption,
  } = params;
  const embeddedNon1 = embeddedExifTag >= 2 && embeddedExifTag <= 8;
  const metaTag =
    typeof photoExifOrientation === 'number' &&
    photoExifOrientation >= 2 &&
    photoExifOrientation <= 8
      ? photoExifOrientation
      : 1;

  if (decodedWithNoneOption) {
    const targetTag = embeddedNon1
      ? embeddedExifTag
      : !isBakedThumb && metaTag >= 2
        ? metaTag
        : 1;
    if (targetTag === 1) return 1;
    // Guard against legacy decoders ignoring imageOrientation:'none' (or already-portrait pixels).
    const isSwap = targetTag >= 5 && targetTag <= 8;
    if (isSwap && decodedWidth < decodedHeight && decodedHeight > 0) {
      return 1;
    }
    return targetTag;
  }

  const remainingDeg = resolveRemainingExifRotation({
    decodedWidth,
    decodedHeight,
    embeddedExifTag,
    photoExifOrientation,
    isBakedThumb,
    fromImageRequested: true,
  });
  if (remainingDeg === 90) return 6;
  if (remainingDeg === 180) return 3;
  if (remainingDeg === 270) return 8;
  return 1;
}

async function readJpegExifOrientationFromBlob(blob: Blob): Promise<number> {
  try {
    const fastLen = Math.min(blob.size, 65536);
    if (fastLen >= 16) {
      const head = new Uint8Array(await blob.slice(0, fastLen).arrayBuffer());
      const tag = readJpegExifOrientationTag(head);
      if (tag >= 2 && tag <= 8) return tag;
    }
    if (blob.size > 65536) {
      const deepLen = Math.min(blob.size, 524288);
      const deepHead = new Uint8Array(await blob.slice(0, deepLen).arrayBuffer());
      return readJpegExifOrientationTag(deepHead);
    }
  } catch {
    // Ignore unreadable headers
  }
  return 1;
}

async function decodeBlobWithUprightOrientation(
  blob: Blob,
  photo: PhotoAsset,
  isBakedThumb: boolean
): Promise<{
  bitmap: ImageBitmap;
  transform: ExifOrientationTransform;
  orientedW: number;
  orientedH: number;
}> {
  const embeddedTag = await readJpegExifOrientationFromBlob(blob);

  let bitmap: ImageBitmap;
  let decodedWithNoneOption = false;

  try {
    // Decode raw unrotated pixels deterministically across Electron/Chromium versions,
    // then apply the exact EXIF 1..8 transform explicitly on canvas.
    bitmap = await createImageBitmap(blob, { imageOrientation: 'none' });
    decodedWithNoneOption = true;
  } catch {
    bitmap = await createImageBitmap(blob);
    decodedWithNoneOption = false;
  }

  const effectiveTag = resolveEffectiveExifTagForDecodedBitmap({
    decodedWidth: bitmap.width,
    decodedHeight: bitmap.height,
    embeddedExifTag: embeddedTag,
    photoExifOrientation: photo.exifOrientation,
    isBakedThumb,
    decodedWithNoneOption,
  });
  const transform = exifOrientationTagToTransform(effectiveTag);

  return {
    bitmap,
    transform,
    orientedW: transform.swapAxes ? bitmap.height : bitmap.width,
    orientedH: transform.swapAxes ? bitmap.width : bitmap.height,
  };
}

function drawOrientedSourceToCanvas(
  source: ImageBitmap | HTMLImageElement,
  srcW: number,
  srcH: number,
  transform: ExifOrientationTransform,
  maxDim: number,
  quality: ImageSmoothingQuality
): HTMLCanvasElement {
  const orientedW = transform.swapAxes ? srcH : srcW;
  const orientedH = transform.swapAxes ? srcW : srcH;
  const scale = Math.min(1, maxDim / Math.max(orientedW, orientedH, 1));
  const outW = Math.max(1, Math.round(orientedW * scale));
  const outH = Math.max(1, Math.round(orientedH * scale));
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));

  const tileCanvas = document.createElement('canvas');
  tileCanvas.width = outW;
  tileCanvas.height = outH;
  const tctx = tileCanvas.getContext('2d', { alpha: false });
  if (tctx) {
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = quality;
    tctx.save();
    tctx.translate(outW / 2, outH / 2);
    if (transform.flipX || transform.flipY) {
      tctx.scale(transform.flipX ? -1 : 1, transform.flipY ? -1 : 1);
    }
    if (transform.rotateDeg !== 0) {
      tctx.rotate((transform.rotateDeg * Math.PI) / 180);
    }
    tctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
    tctx.restore();
  }
  return tileCanvas;
}

interface FetchedBlobWithMeta {
  blob: Blob;
  bakedUpright: boolean;
}

async function fetchBlobWithMetaFromUrl(url: string): Promise<FetchedBlobWithMeta | null> {
  if (!url || typeof fetch !== 'function') return null;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob || blob.size <= 0) return null;
    const bakedHeader = resp.headers?.get?.('X-Lumi-Baked-Upright');
    return {
      blob,
      bakedUpright: bakedHeader === '1',
    };
  } catch {
    return null;
  }
}

async function fetchBlobFromUrl(url: string): Promise<Blob | null> {
  const res = await fetchBlobWithMetaFromUrl(url);
  return res ? res.blob : null;
}

const THUMB_FALLBACK_MAX_DIM = 520;

export function isLegacyDuplicateFullBlob(photo: PhotoAsset): boolean {
  if (!photo.fullBlob) return false;
  if (!photo.thumbBlob) return false;
  if (photo.fullBlob === photo.thumbBlob) return true;
  const hasDisk = Boolean(
    resolvePhotoDiskPath(photo, 'jpg') ||
      resolvePhotoDiskPath(photo, 'raw') ||
      resolvePhotoDiskPath(photo, 'any')
  );
  return hasDisk && photo.fullBlob.size > 0 && photo.fullBlob.size === photo.thumbBlob.size;
}

export function shouldRejectSmallFullResCandidate(
  orientedW: number,
  orientedH: number,
  photo: PhotoAsset
): boolean {
  if (photo.isSample) return false;
  const hasDisk = Boolean(
    resolvePhotoDiskPath(photo, 'jpg') ||
      resolvePhotoDiskPath(photo, 'raw') ||
      resolvePhotoDiskPath(photo, 'any')
  );
  if (!hasDisk) return false;
  return Math.max(orientedW, orientedH) <= THUMB_FALLBACK_MAX_DIM;
}

export function resolveExportFullResUrl(photo: PhotoAsset): string {
  const diskPath = resolvePhotoDiskPath(photo, 'jpg') || resolvePhotoDiskPath(photo, 'any');
  const existing = (photo.fullResUrl || '').trim();
  const isThumbOnly =
    existing.length > 0 &&
    (existing === photo.thumbnailUrl || existing.includes('lumi-media://local/thumb'));
  const isBlobUrl = existing.startsWith('blob:');

  // In Electron, always prefer true disk-backed full-res URLs over blob: URLs for RAW/restored photos
  // because restored or fallback blob: URLs may only contain a 420px baked thumbnail.
  if (diskPath) {
    const nativeFullUrl = buildLumiFullResUrl(diskPath);
    if (nativeFullUrl && (isThumbOnly || isBlobUrl || !existing)) {
      return nativeFullUrl;
    }
  }
  if (existing && !isThumbOnly) {
    return existing;
  }
  if (diskPath) {
    const nativeFullUrl = buildLumiFullResUrl(diskPath);
    if (nativeFullUrl) return nativeFullUrl;
  }
  return existing || '';
}

interface DecodedTileResult {
  canvas: DrawableSource;
  usedThumbFallback: boolean;
  source: string;
}

async function decodePhotoAtTargetResolution(
  photo: PhotoAsset,
  maxDim: number,
  preferThumbnail = false
): Promise<DrawableSource | null> {
  const res = await decodePhotoAtTargetResolutionWithMeta(photo, maxDim, preferThumbnail);
  return res ? res.canvas : null;
}

async function decodePhotoAtTargetResolutionWithMeta(
  photo: PhotoAsset,
  maxDim: number,
  preferThumbnail = false
): Promise<DecodedTileResult | null> {
  // For interactive previews, prefer lightweight thumbBlob/thumbnailUrl for instant opens & zero lag.
  // For final exports / crisp upgrades (preferThumbnail === false), ignore thumbBlob AND legacy
  // duplicate fullBlob copies so we always resolve true full-res disk sources first.
  const usableFullBlob = isLegacyDuplicateFullBlob(photo) ? undefined : photo.fullBlob;
  let blob: Blob | undefined = preferThumbnail
    ? photo.thumbBlob || usableFullBlob || photo.jpgFile
    : usableFullBlob || photo.jpgFile;
  let isBakedThumb = Boolean(blob && blob === photo.thumbBlob);
  let resolvedSource = preferThumbnail
    ? blob === photo.thumbBlob
      ? 'thumb-blob'
      : 'full-blob'
    : blob === photo.jpgFile
    ? 'jpg-file'
    : blob
    ? 'full-blob'
    : '';

  if (!preferThumbnail && !blob && photo.jpgHandle && typeof photo.jpgHandle.getFile === 'function') {
    try {
      const file: File = await photo.jpgHandle.getFile();
      if (file && file.size > 0) {
        blob = file;
        isBakedThumb = false;
        resolvedSource = 'jpg-handle';
      }
    } catch {
      // Continue to URL resolution
    }
  }

  // If we have an unverified fullBlob on a disk-backed photo, decode-check it before skipping disk URL/IPC.
  if (!preferThumbnail && blob && blob === photo.fullBlob && typeof createImageBitmap === 'function') {
    try {
      const decoded = await decodeBlobWithUprightOrientation(blob, photo, isBakedThumb);
      if (shouldRejectSmallFullResCandidate(decoded.orientedW, decoded.orientedH, photo)) {
        logWarn(
          'preview',
          `Contact Sheet ignored thumbnail-sized fullBlob (${decoded.orientedW}x${decoded.orientedH}) for ${photo.displayFilename}; fetching disk full-res`
        );
        decoded.bitmap.close();
        blob = undefined;
        isBakedThumb = false;
        resolvedSource = '';
      } else {
        registerPhotoBaseDimensions(photo.id, decoded.orientedW, decoded.orientedH);
        const tileCanvas = drawOrientedSourceToCanvas(
          decoded.bitmap,
          decoded.bitmap.width,
          decoded.bitmap.height,
          decoded.transform,
          maxDim,
          'high'
        );
        decoded.bitmap.close();
        return { canvas: tileCanvas, usedThumbFallback: false, source: resolvedSource || 'full-blob' };
      }
    } catch {
      blob = undefined;
      resolvedSource = '';
    }
  }

  if (!preferThumbnail && !blob) {
    const exportUrl = resolveExportFullResUrl(photo);
    if (exportUrl && exportUrl !== photo.thumbnailUrl) {
      const fetchedFull = await fetchBlobWithMetaFromUrl(exportUrl);
      if (fetchedFull) {
        blob = fetchedFull.blob;
        // Trust main-process X-Lumi-Baked-Upright header or already-baked blob URLs so
        // EXIF tags (including 180° / 90° / 270°) are never applied a second time.
        const isAlreadyBakedBlobUrl =
          exportUrl.startsWith('blob:') && exportUrl !== photo.thumbnailUrl;
        isBakedThumb = fetchedFull.bakedUpright || isAlreadyBakedBlobUrl;
        resolvedSource = exportUrl.includes('lumi-media://local/fullres')
          ? 'lumi-fullres'
          : exportUrl.includes('lumi-media://local/media')
          ? 'lumi-media'
          : 'fullres-url';
      } else {
        logWarn(
          'preview',
          `Contact Sheet full-res URL fetch failed for ${photo.displayFilename}`,
          exportUrl.slice(0, 140)
        );
      }
    }
    // Fallback for Electron compiled builds if lumi-media://local/fullres failed or was empty:
    // try BOTH JPG and RAW disk paths directly via IPC before ever falling back to a 420px thumbnail.
    if (!blob) {
      const native = getLumiNative();
      if (native) {
        const candidatePaths = Array.from(
          new Set(
            [
              resolvePhotoDiskPath(photo, 'jpg'),
              resolvePhotoDiskPath(photo, 'raw'),
              resolvePhotoDiskPath(photo, 'any'),
            ].filter((p): p is string => Boolean(p))
          )
        );
        for (const diskPath of candidatePaths) {
          const lower = diskPath.toLowerCase();
          const isStandardImg =
            lower.endsWith('.jpg') ||
            lower.endsWith('.jpeg') ||
            lower.endsWith('.png') ||
            lower.endsWith('.webp');
          if (isStandardImg && native.fs?.readFile) {
            try {
              const ab = await native.fs.readFile(diskPath);
              if (ab && ab.byteLength > 0) {
                blob = new Blob([ab], {
                  type: lower.endsWith('.png')
                    ? 'image/png'
                    : lower.endsWith('.webp')
                    ? 'image/webp'
                    : 'image/jpeg',
                });
                isBakedThumb = false;
                resolvedSource = 'ipc-jpg';
                break;
              }
            } catch (err) {
              logWarn(
                'preview',
                `Contact Sheet fs.readFile full-res failed for ${photo.displayFilename}`,
                err instanceof Error ? err.message : String(err)
              );
            }
          } else if (native.raw?.getFullResPreview) {
            try {
              const res = await native.raw.getFullResPreview(diskPath);
              if (res?.ok && res.jpegBytes && res.jpegBytes.byteLength > 0) {
                const bytesCopy = new Uint8Array(res.jpegBytes.byteLength);
                bytesCopy.set(res.jpegBytes);
                blob = new Blob([bytesCopy], { type: res.mimeType || 'image/jpeg' });
                isBakedThumb = Boolean(res.bakedUpright);
                resolvedSource = 'ipc-raw';
                break;
              }
              logWarn(
                'preview',
                `Contact Sheet raw:getFullResPreview returned empty for ${photo.displayFilename}`,
                res?.error || `source=${res?.source || 'none'}`
              );
            } catch (err) {
              logWarn(
                'preview',
                `Contact Sheet raw:getFullResPreview failed for ${photo.displayFilename}`,
                err instanceof Error ? err.message : String(err)
              );
            }
          }
        }
      }
    }
  }

  let usedThumbFallback = preferThumbnail && resolvedSource === 'thumb-blob';
  if (!blob && photo.thumbBlob) {
    if (!preferThumbnail && !photo.isSample) {
      logWarn(
        'preview',
        `Contact Sheet fell back to low-res thumbnail for ${photo.displayFilename}`,
        `targetMaxDim=${maxDim}`
      );
    }
    blob = photo.thumbBlob;
    isBakedThumb = true;
    usedThumbFallback = true;
    resolvedSource = 'thumb-fallback';
  }

  if (blob && typeof createImageBitmap === 'function') {
    try {
      const decoded = await decodeBlobWithUprightOrientation(blob, photo, isBakedThumb);
      registerPhotoBaseDimensions(photo.id, decoded.orientedW, decoded.orientedH);
      const tileCanvas = drawOrientedSourceToCanvas(
        decoded.bitmap,
        decoded.bitmap.width,
        decoded.bitmap.height,
        decoded.transform,
        maxDim,
        preferThumbnail ? 'medium' : 'high'
      );
      decoded.bitmap.close();
      const actuallyTinyFallback =
        usedThumbFallback ||
        (!preferThumbnail && shouldRejectSmallFullResCandidate(tileCanvas.width, tileCanvas.height, photo));
      if (!preferThumbnail && !actuallyTinyFallback) {
        logInfo(
          'preview',
          `Contact Sheet decoded ${photo.displayFilename}: ${tileCanvas.width}x${tileCanvas.height} via ${resolvedSource || 'full-res'}`
        );
      }
      return {
        canvas: tileCanvas,
        usedThumbFallback: actuallyTinyFallback,
        source: resolvedSource || 'blob',
      };
    } catch {
      // Fallback to URL fetch / HTMLImageElement below
    }
  }

  const src = preferThumbnail
    ? photo.thumbnailUrl || photo.fullResUrl
    : photo.fullResUrl || photo.thumbnailUrl;
  if (!src) return null;

  const isThumbSrc =
    src === photo.thumbnailUrl || src.includes('lumi-media://local/thumb');
  const isAlreadyBakedUrl =
    src.startsWith('blob:') && src !== photo.thumbnailUrl;
  if (typeof createImageBitmap === 'function') {
    const fetched = await fetchBlobWithMetaFromUrl(src);
    if (fetched) {
      try {
        const decoded = await decodeBlobWithUprightOrientation(
          fetched.blob,
          photo,
          isThumbSrc || fetched.bakedUpright || isAlreadyBakedUrl
        );
        registerPhotoBaseDimensions(photo.id, decoded.orientedW, decoded.orientedH);
        const tileCanvas = drawOrientedSourceToCanvas(
          decoded.bitmap,
          decoded.bitmap.width,
          decoded.bitmap.height,
          decoded.transform,
          maxDim,
          preferThumbnail ? 'medium' : 'high'
        );
        decoded.bitmap.close();
        return {
          canvas: tileCanvas,
          usedThumbFallback:
            isThumbSrc ||
            (!preferThumbnail && shouldRejectSmallFullResCandidate(tileCanvas.width, tileCanvas.height, photo)),
          source: isThumbSrc ? 'thumb-url' : 'url',
        };
      } catch {
        // Fall back to HTMLImageElement below
      }
    }
  }

  const img = await loadImageElement(src);
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (iw <= 0 || ih <= 0) return null;

  const extraExifDeg = resolveRemainingExifRotation({
    decodedWidth: iw,
    decodedHeight: ih,
    embeddedExifTag: 1,
    photoExifOrientation: photo.exifOrientation,
    isBakedThumb: isThumbSrc,
    fromImageRequested: true,
  });
  const fallbackTag = extraExifDeg === 90 ? 6 : extraExifDeg === 180 ? 3 : extraExifDeg === 270 ? 8 : 1;
  const transform = exifOrientationTagToTransform(fallbackTag);
  const orientedW = transform.swapAxes ? ih : iw;
  const orientedH = transform.swapAxes ? iw : ih;
  registerPhotoBaseDimensions(photo.id, orientedW, orientedH);

  const tileCanvas = drawOrientedSourceToCanvas(
    img,
    iw,
    ih,
    transform,
    maxDim,
    preferThumbnail ? 'medium' : 'high'
  );
  return {
    canvas: tileCanvas,
    usedThumbFallback:
      isThumbSrc ||
      (!preferThumbnail && shouldRejectSmallFullResCandidate(tileCanvas.width, tileCanvas.height, photo)),
    source: isThumbSrc ? 'thumb-img' : 'img',
  };
}

/**
 * Rapidly ensures that the true decoded pixel dimensions of all given photos are registered
 * so Smart Grid always knows whether each photo is horizontal (landscape) or vertical (portrait).
 */
export async function ensurePhotosBaseDimensionsLoaded(
  photos: PhotoAsset[]
): Promise<void> {
  const missing = photos.filter((p) => !getRegisteredPhotoBaseDimensions(p.id));
  if (missing.length === 0) return;

  const probeSingle = async (photo: PhotoAsset) => {
    if (getRegisteredPhotoBaseDimensions(photo.id)) return;
    const blob = photo.thumbBlob || photo.fullBlob || photo.jpgFile;
    const isBakedThumb = Boolean(blob && blob === photo.thumbBlob);
    if (blob && typeof createImageBitmap === 'function') {
      try {
        const decoded = await decodeBlobWithUprightOrientation(blob, photo, isBakedThumb);
        registerPhotoBaseDimensions(photo.id, decoded.orientedW, decoded.orientedH);
        decoded.bitmap.close();
        return;
      } catch {
        // Fallback below
      }
    }
    const src = photo.thumbnailUrl || photo.fullResUrl;
    if (src) {
      if (typeof createImageBitmap === 'function') {
        const fetched = await fetchBlobFromUrl(src);
        if (fetched) {
          try {
            const decoded = await decodeBlobWithUprightOrientation(
              fetched,
              photo,
              src === photo.thumbnailUrl
            );
            registerPhotoBaseDimensions(photo.id, decoded.orientedW, decoded.orientedH);
            decoded.bitmap.close();
            return;
          } catch {
            // Fallback to HTMLImageElement below
          }
        }
      }
      try {
        const img = await loadImageElement(src);
        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        if (iw > 0 && ih > 0) {
          const extraExifDeg = resolveRemainingExifRotation({
            decodedWidth: iw,
            decodedHeight: ih,
            embeddedExifTag: 1,
            photoExifOrientation: photo.exifOrientation,
            isBakedThumb: src === photo.thumbnailUrl,
            fromImageRequested: true,
          });
          const swap = extraExifDeg === 90 || extraExifDeg === 270;
          registerPhotoBaseDimensions(photo.id, swap ? ih : iw, swap ? iw : ih);
        }
      } catch {
        // Ignore broken image URL
      }
    }
  };

  const batchSize = 16;
  for (let i = 0; i < missing.length; i += batchSize) {
    await Promise.all(missing.slice(i, i + batchSize).map(probeSingle));
  }
}

/**
 * Decodes a photo into a high-resolution tile canvas:
 * - `forExport === true`: up to 4096px full resolution from full-res source.
 * - `upgradePreview === true`: up to 1400px crisp tile from full-res source (cached in LRU).
 * - default (`false, false`): returns best already-cached tile (full-res > crisp preview > thumb)
 *   or decodes lightweight thumb immediately for 0ms slide switching.
 */
export async function loadSheetCellTile(
  photo: PhotoAsset,
  forExport = false,
  upgradePreview = false
): Promise<DrawableSource | null> {
  if (forExport) {
    try {
      const hiRes = await decodePhotoAtTargetResolution(photo, EXPORT_TILE_MAX_DIM, false);
      if (hiRes) return hiRes;
    } catch {
      // Fallback to cached preview tile if needed
    }
  }

  // Never downgrade an already-decoded sharp tile back to a blurry 420px thumbnail!
  if (!forExport && !upgradePreview) {
    const existingFull = getCachedFullResTile(photo);
    if (existingFull) return existingFull;
    const existingPrevHi = getCachedPreviewHiResTile(photo);
    if (existingPrevHi) return existingPrevHi;
  }

  if (upgradePreview) {
    const existingFull = getCachedFullResTile(photo);
    if (existingFull) return existingFull;
    const hiKey = getPreviewHiResCacheKey(photo);
    const hitHi = previewHiResTileCache.get(hiKey);
    if (hitHi) {
      putInPreviewHiResCache(hiKey, hitHi);
      return hitHi;
    }
    const pendingHi = pendingPreviewHiResPromises.get(hiKey);
    if (pendingHi) return pendingHi;

    const hiJob = (async (): Promise<DrawableSource | null> => {
      try {
        const res = await decodePhotoAtTargetResolutionWithMeta(photo, PREVIEW_TILE_MAX_DIM, false);
        if (res && !res.usedThumbFallback) {
          putInPreviewHiResCache(hiKey, res.canvas);
        }
        return res ? res.canvas : null;
      } catch {
        return null;
      } finally {
        pendingPreviewHiResPromises.delete(hiKey);
      }
    })();

    pendingPreviewHiResPromises.set(hiKey, hiJob);
    return hiJob;
  }

  const cacheKey = photo.id + '_' + (photo.fullResUrl || photo.thumbnailUrl || '');
  if (tileCache.has(cacheKey)) {
    const hit = tileCache.get(cacheKey)!;
    putInTileCache(cacheKey, hit);
    return hit;
  }

  if (pendingTilePromises.has(cacheKey)) {
    return pendingTilePromises.get(cacheKey)!;
  }

  const job = (async (): Promise<DrawableSource | null> => {
    try {
      const tile = await decodePhotoAtTargetResolution(photo, PREVIEW_TILE_MAX_DIM, true);
      if (tile) {
        putInTileCache(cacheKey, tile);
      }
      return tile;
    } catch {
      return null;
    } finally {
      pendingTilePromises.delete(cacheKey);
    }
  })();

  pendingTilePromises.set(cacheKey, job);
  return job;
}

export function preloadContactSheetPageTiles(
  page: ContactSheetPage,
  forExport = false,
  upgradePreview = false
): Promise<void> {
  return Promise.all(
    page.photos.map((p) => loadSheetCellTile(p, forExport, upgradePreview))
  ).then(() => undefined);
}

/**
 * Asynchronously resolves and decodes a photo's full-resolution source into the bounded
 * `contactSheetFullResCache` LRU cache so zoomed Contact Sheet cells (`zoom > 1.05`)
 * upgrade seamlessly from thumbnail previews to sharp high-resolution imagery.
 */
export async function loadSheetCellFullResTile(
  photo: PhotoAsset
): Promise<DrawableSource | null> {
  const cacheKey = getFullResCacheKey(photo);
  const cached = getCachedFullResTile(photo);
  if (cached) return cached;

  const pending = pendingFullResTilePromises.get(cacheKey);
  if (pending) return pending;

  const job = (async (): Promise<DrawableSource | null> => {
    try {
      // If fullBlob/jpgFile aren't directly attached, resolve via jpgHandle if available
      let candidatePhoto = photo;
      if (!photo.fullBlob && !photo.jpgFile && photo.jpgHandle && typeof photo.jpgHandle.getFile === 'function') {
        try {
          const file: File = await photo.jpgHandle.getFile();
          if (file && file.size > 0) {
            candidatePhoto = { ...photo, jpgFile: file };
          }
        } catch {
          // Fall back to URL/thumb sources
        }
      }
      const res = await decodePhotoAtTargetResolutionWithMeta(
        candidatePhoto,
        FULL_RES_ZOOM_MAX_DIM,
        false
      );
      if (res && !res.usedThumbFallback) {
        putInFullResCache(cacheKey, res.canvas);
      }
      return res ? res.canvas : null;
    } catch {
      return null;
    } finally {
      pendingFullResTilePromises.delete(cacheKey);
    }
  })();

  pendingFullResTilePromises.set(cacheKey, job);
  return job;
}

export function getContactSheetCellCropKey(categoryId: string, photoId: string): string {
  return `${categoryId}__${photoId}`;
}

export interface SheetCellRect {
  idx: number;
  row: number;
  col: number;
  cx: number;
  cy: number;
  cellW: number;
  cellH: number;
}

export const DEFAULT_CONTACT_SHEET_BORDER: ContactSheetBorderConfig = {
  enabled: true,
  thickness: 2,
  color: '#000000',
  scope: 'cells',
  cornerRadius: 0,
};

/**
 * Resolves the exact pixel border thickness scaled proportionally to the canvas short edge
 * (baseline 1080px) so previews (480p..1440p) and exports (1080p..8K) share identical visual proportions.
 */
export function resolveBorderGapPx(
  width: number,
  height: number,
  borderConfig?: ContactSheetBorderConfig
): number {
  if (!borderConfig || !borderConfig.enabled) return 0;
  const rawThickness = Number(borderConfig.thickness);
  if (!Number.isFinite(rawThickness) || rawThickness <= 0) return 0;
  const clamped = Math.max(1, Math.min(48, rawThickness));
  const minEdge = Math.max(120, Math.min(width, height));
  return Math.max(1, Math.round(clamped * (minEdge / 1080)));
}

/**
 * Resolves the exact pixel cell corner radius scaled proportionally to the canvas short edge
 * (baseline 1080px). Returns 0 when border is disabled or cornerRadius <= 0.
 */
export function resolveBorderCornerRadiusPx(
  width: number,
  height: number,
  borderConfig?: ContactSheetBorderConfig
): number {
  if (!borderConfig || !borderConfig.enabled) return 0;
  const rawRadius = Number(borderConfig.cornerRadius ?? 0);
  if (!Number.isFinite(rawRadius) || rawRadius <= 0) return 0;
  const clamped = Math.max(0, Math.min(64, rawRadius));
  const minEdge = Math.max(120, Math.min(width, height));
  return Math.max(0, Math.round(clamped * (minEdge / 1080)));
}

/**
 * Computes the exact bounding box for each slot on a Contact Sheet.
 * - In standard mode (`!autoPackRows`), uses a uniform `cols × rows` matrix of `cols * rows` slots (so if 1 photo was removed, the last slot remains as an empty black cell).
 * - In auto-optimized gapless mode (`autoPackRows === true` and `perSheet < cols * rows`), distributes `perSheet` slots across `rows` rows so every row fills 100% of the canvas width with zero empty spaces.
 * - When `gapPx > 0`, shrinks cell dimensions proportionally so borders sit strictly BETWEEN photos
 *   (and around the outer sheet perimeter when `includeOuterBorder === true`) without ever overlaying photo edges.
 */
export function computeSheetCellRects(
  width: number,
  height: number,
  gridPreset: GridPreset,
  autoPackRows = false,
  gapPx = 0,
  includeOuterBorder = false
): SheetCellRect[] {
  const cols = Math.max(1, gridPreset.cols);
  const rows = Math.max(1, gridPreset.rows);
  const totalSlots = Math.max(1, gridPreset.perSheet);
  const rawGap = Math.max(0, Math.round(gapPx));
  // Guard gap so cells always retain positive dimensions even on small preview canvases
  const maxSafeGapX = Math.max(0, Math.floor((width - cols) / Math.max(1, cols + (includeOuterBorder ? 1 : -1))));
  const maxSafeGapY = Math.max(0, Math.floor((height - rows) / Math.max(1, rows + (includeOuterBorder ? 1 : -1))));
  const gap = Math.min(rawGap, maxSafeGapX, maxSafeGapY);
  const outer = includeOuterBorder ? gap : 0;
  const innerW = Math.max(cols, width - outer * 2);
  const innerH = Math.max(rows, height - outer * 2);

  if (autoPackRows && totalSlots < cols * rows) {
    const rects: SheetCellRect[] = [];
    const activeRows = Math.min(rows, totalSlots);
    const basePerRow = Math.floor(totalSlots / activeRows);
    const extraRows = totalSlots % activeRows;
    const availH = Math.max(activeRows, innerH - gap * (activeRows - 1));

    let slotIdx = 0;
    for (let r = 0; r < activeRows; r++) {
      const colsInThisRow = basePerRow + (r < extraRows ? 1 : 0);
      const y0 = outer + Math.round((r * availH) / activeRows) + r * gap;
      const y1 = outer + Math.round(((r + 1) * availH) / activeRows) + r * gap;
      const cellH = Math.max(1, y1 - y0);
      const availW = Math.max(colsInThisRow, innerW - gap * (colsInThisRow - 1));

      for (let c = 0; c < colsInThisRow; c++) {
        const x0 = outer + Math.round((c * availW) / colsInThisRow) + c * gap;
        const x1 = outer + Math.round(((c + 1) * availW) / colsInThisRow) + c * gap;
        const cellW = Math.max(1, x1 - x0);
        rects.push({
          idx: slotIdx,
          row: r,
          col: c,
          cx: x0,
          cy: y0,
          cellW,
          cellH,
        });
        slotIdx++;
      }
    }
    return rects;
  }

  const matrixSlots = Math.max(totalSlots, cols * rows);
  const availW = Math.max(cols, innerW - gap * (cols - 1));
  const availH = Math.max(rows, innerH - gap * (rows - 1));
  const rects: SheetCellRect[] = [];
  for (let idx = 0; idx < matrixSlots; idx++) {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const x0 = outer + Math.round((c * availW) / cols) + c * gap;
    const x1 = outer + Math.round(((c + 1) * availW) / cols) + c * gap;
    const y0 = outer + Math.round((r * availH) / rows) + r * gap;
    const y1 = outer + Math.round(((r + 1) * availH) / rows) + r * gap;
    rects.push({
      idx,
      row: r,
      col: c,
      cx: x0,
      cy: y0,
      cellW: Math.max(1, x1 - x0),
      cellH: Math.max(1, y1 - y0),
    });
  }
  return rects;
}

/**
 * Computes Lightroom-style no-crop Justified cell rectangles for the photos on a single slide.
 * Groups consecutive photos into balanced rows preserving every photo's visual aspect ratio,
 * strictly inside [0, width] × [0, height], maximizing canvas area utilization with zero cropping.
 */
export function computeJustifiedSheetCellRects(
  width: number,
  height: number,
  photos: PhotoAsset[],
  gapPx = 0,
  aspectOverrides?: Array<number | undefined>
): SheetCellRect[] {
  const n = photos.length;
  if (n === 0 || width <= 0 || height <= 0) return [];

  const gap = Math.max(0, gapPx);
  const aspects: number[] = photos.map((photo, idx) => {
    const override = aspectOverrides?.[idx];
    if (override && Number.isFinite(override) && override > 0) {
      return Math.max(0.25, Math.min(4.0, override));
    }
    const info = getPhotoOrientationInfo(photo);
    const ratio = info?.ratio;
    if (ratio && Number.isFinite(ratio) && ratio > 0) {
      return Math.max(0.25, Math.min(4.0, ratio));
    }
    return info?.orientation === 'portrait' ? 2 / 3 : info?.orientation === 'square' ? 1 : 3 / 2;
  });

  // Prefix sums for O(1) row aspect sums
  const prefix: number[] = [0];
  for (let i = 0; i < n; i++) {
    prefix.push(prefix[i] + aspects[i]);
  }
  const totalAspect = prefix[n];
  const maxRows = Math.min(n, 6);

  const partitionIntoRows = (rowCount: number): number[][] => {
    if (rowCount <= 1) {
      return [Array.from({ length: n }, (_, i) => i)];
    }
    if (rowCount >= n) {
      return Array.from({ length: n }, (_, i) => [i]);
    }
    const targetSum = totalAspect / rowCount;
    // DP: dp[r][i] = minimum cost to partition first i photos into r rows
    const dp: number[][] = Array.from({ length: rowCount + 1 }, () =>
      new Array(n + 1).fill(Infinity)
    );
    const split: number[][] = Array.from({ length: rowCount + 1 }, () =>
      new Array(n + 1).fill(0)
    );
    dp[0][0] = 0;

    for (let r = 1; r <= rowCount; r++) {
      for (let i = r; i <= n - (rowCount - r); i++) {
        for (let k = r - 1; k < i; k++) {
          const sum = prefix[i] - prefix[k];
          const diff = sum - targetSum;
          const cost = dp[r - 1][k] + diff * diff;
          if (cost < dp[r][i]) {
            dp[r][i] = cost;
            split[r][i] = k;
          }
        }
      }
    }

    const rows: number[][] = [];
    let end = n;
    for (let r = rowCount; r >= 1; r--) {
      const start = split[r][end];
      const row: number[] = [];
      for (let idx = start; idx < end; idx++) row.push(idx);
      rows.unshift(row);
      end = start;
    }
    return rows;
  };

  let bestRows: number[][] = [];
  let bestScore = -1;

  for (let rCount = 1; rCount <= maxRows; rCount++) {
    const rows = partitionIntoRows(rCount);
    let totalH = gap * (rows.length - 1);
    const rowHeights: number[] = [];

    for (const row of rows) {
      const rowAspect = row.reduce((acc, idx) => acc + aspects[idx], 0);
      const availW = Math.max(1, width - gap * (row.length - 1));
      const rh = availW / Math.max(0.01, rowAspect);
      rowHeights.push(rh);
      totalH += rh;
    }

    const utilization = totalH <= height ? totalH / height : height / totalH;
    // Slight preference against extreme single-row strips or tiny heights when scores tie
    const avgH = rowHeights.reduce((a, b) => a + b, 0) / rowHeights.length;
    const heightVariance =
      rowHeights.reduce((a, h) => a + Math.abs(h - avgH), 0) /
      Math.max(1, avgH * rowHeights.length);
    const score = utilization - heightVariance * 0.04;

    if (score > bestScore) {
      bestScore = score;
      bestRows = rows;
    }
  }

  // Compute final exact row rects inside [0, width] × [0, height]
  const rawHeights = bestRows.map((row) => {
    const rowAspect = row.reduce((acc, idx) => acc + aspects[idx], 0);
    const availW = Math.max(1, width - gap * (row.length - 1));
    return availW / Math.max(0.01, rowAspect);
  });
  const totalRawH = rawHeights.reduce((a, b) => a + b, 0) + gap * (bestRows.length - 1);
  const scale = totalRawH > height ? height / Math.max(1, totalRawH) : 1;

  const totalFinalH =
    rawHeights.reduce((a, h) => a + h * scale, 0) + gap * (bestRows.length - 1);
  let curY = Math.max(0, (height - totalFinalH) / 2);

  const rects: SheetCellRect[] = [];
  bestRows.forEach((row, rIdx) => {
    const rowH = Math.max(1, Math.round(rawHeights[rIdx] * scale));
    const clampedH = rIdx === bestRows.length - 1 ? Math.max(1, Math.min(rowH, Math.round(height - curY))) : rowH;
    const rowWidths = row.map((idx) => aspects[idx] * clampedH);
    const totalRowW = rowWidths.reduce((a, b) => a + b, 0) + gap * (row.length - 1);
    const useFullWidth = scale === 1 && row.length > 0;
    let curX = useFullWidth ? 0 : Math.max(0, (width - totalRowW) / 2);
    const targetRowSpan = Math.max(1, width - gap * (row.length - 1));
    const widthScale = useFullWidth
      ? targetRowSpan / Math.max(1, rowWidths.reduce((a, b) => a + b, 0))
      : 1;

    row.forEach((photoIdx, cIdx) => {
      const isLastCol = cIdx === row.length - 1;
      const w =
        useFullWidth && isLastCol
          ? Math.max(1, Math.round(width - curX))
          : Math.max(1, Math.round(rowWidths[cIdx] * widthScale));
      const clampedW = Math.min(w, Math.max(1, Math.round(width - curX)));
      rects.push({
        idx: photoIdx,
        row: rIdx,
        col: cIdx,
        cx: Math.round(curX),
        cy: Math.round(curY),
        cellW: clampedW,
        cellH: clampedH,
      });
      curX += clampedW + gap;
    });

    curY += clampedH + gap;
  });

  rects.sort((a, b) => a.idx - b.idx);
  return rects;
}

/**
 * Resolves the best known visual aspect ratio (width/height, after user rotation) for each photo,
 * preferring decoded tile dimensions, then registered base dimensions, then EXIF/metadata.
 */
export function computePhotoAspectList(
  photos: PhotoAsset[],
  loadedTiles?: Array<DrawableSource | null | undefined>
): number[] {
  return photos.map((photo, idx) => {
    const rot = (((photo?.rotation || 0) % 360) + 360) % 360;
    const isRot90 = rot === 90 || rot === 270;
    const tile = loadedTiles?.[idx];
    if (tile && tile.width > 0 && tile.height > 0) {
      const effW = isRot90 ? tile.height : tile.width;
      const effH = isRot90 ? tile.width : tile.height;
      return Math.max(0.25, Math.min(4.0, effW / Math.max(1, effH)));
    }
    const cachedFull = getCachedFullResTile(photo) || getCachedPreviewHiResTile(photo);
    if (cachedFull && cachedFull.width > 0 && cachedFull.height > 0) {
      const effW = isRot90 ? cachedFull.height : cachedFull.width;
      const effH = isRot90 ? cachedFull.width : cachedFull.height;
      return Math.max(0.25, Math.min(4.0, effW / Math.max(1, effH)));
    }
    const info = getPhotoOrientationInfo(photo);
    const ratio = info?.ratio;
    if (ratio && Number.isFinite(ratio) && ratio > 0) {
      return Math.max(0.25, Math.min(4.0, ratio));
    }
    return info?.orientation === 'portrait' ? 2 / 3 : info?.orientation === 'square' ? 1 : 3 / 2;
  });
}

/**
 * Computes an exact tight-fitting canvas aspect ratio preset from photo aspect ratios
 * so balanced Justified rows fill 100% of width AND height with zero empty black bars.
 */
export function computeTightJustifiedAspectFromAspects(
  aspects: number[],
  baseLongEdge = 2700,
  minRatio = 0.5,
  maxRatio = 2.2
): AspectRatioPreset {
  const n = aspects.length;
  if (n === 0) {
    return {
      id: 'custom',
      label: 'Justified',
      subtitle: 'Auto-fit',
      width: 2160,
      height: 2700,
    };
  }
  const safeAspects = aspects.map((a) =>
    Number.isFinite(a) && a > 0 ? Math.max(0.35, Math.min(3.0, a)) : 1.5
  );
  const prefix: number[] = [0];
  for (let i = 0; i < n; i++) prefix.push(prefix[i] + safeAspects[i]);
  const totalAspect = prefix[n];
  const maxRows = Math.min(n, 4);

  const partitionIntoRows = (rowCount: number): number[][] => {
    if (rowCount <= 1) return [Array.from({ length: n }, (_, i) => i)];
    if (rowCount >= n) return Array.from({ length: n }, (_, i) => [i]);
    const targetSum = totalAspect / rowCount;
    const dp: number[][] = Array.from({ length: rowCount + 1 }, () =>
      new Array(n + 1).fill(Infinity)
    );
    const split: number[][] = Array.from({ length: rowCount + 1 }, () =>
      new Array(n + 1).fill(0)
    );
    dp[0][0] = 0;
    for (let r = 1; r <= rowCount; r++) {
      for (let i = r; i <= n - (rowCount - r); i++) {
        for (let k = r - 1; k < i; k++) {
          const sum = prefix[i] - prefix[k];
          const diff = sum - targetSum;
          const cost = dp[r - 1][k] + diff * diff;
          if (cost < dp[r][i]) {
            dp[r][i] = cost;
            split[r][i] = k;
          }
        }
      }
    }
    const rows: number[][] = [];
    let end = n;
    for (let r = rowCount; r >= 1; r--) {
      const start = split[r][end];
      const row: number[] = [];
      for (let idx = start; idx < end; idx++) row.push(idx);
      rows.unshift(row);
      end = start;
    }
    return rows;
  };

  let bestAspect = totalAspect;
  let bestScore = Infinity;
  for (let rCount = 1; rCount <= maxRows; rCount++) {
    const rows = partitionIntoRows(rCount);
    const normHeight = rows.reduce((sum, row) => {
      const rowAspect = row.reduce((acc, idx) => acc + safeAspects[idx], 0);
      return sum + 1 / Math.max(0.01, rowAspect);
    }, 0);
    const naturalRatio = 1 / Math.max(0.01, normHeight);
    if (naturalRatio < minRatio * 0.8 || naturalRatio > maxRatio * 1.25) continue;
    const rowSums = rows.map((row) => row.reduce((acc, idx) => acc + safeAspects[idx], 0));
    const avgSum = totalAspect / rCount;
    const balanceVar =
      rowSums.reduce((acc, s) => acc + Math.abs(s - avgSum) / Math.max(0.1, avgSum), 0) / rCount;
    const ratioDist = Math.abs(Math.log(naturalRatio));
    const singleRowPenalty = n >= 4 && rCount === 1 ? 0.85 : 0;
    const score = ratioDist + balanceVar * 0.45 + singleRowPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestAspect = naturalRatio;
    }
  }

  const clampedRatio = Math.max(minRatio, Math.min(maxRatio, bestAspect));
  const safeLong = Math.max(800, Math.round(baseLongEdge));
  const toEven = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  const width = clampedRatio >= 1 ? toEven(safeLong) : toEven(safeLong * clampedRatio);
  const height = clampedRatio >= 1 ? toEven(safeLong / clampedRatio) : toEven(safeLong);
  const labelRatio =
    clampedRatio >= 1 ? `${clampedRatio.toFixed(2)}:1` : `1:${(1 / clampedRatio).toFixed(2)}`;
  return {
    id: 'custom',
    label: `Justified (${labelRatio})`,
    subtitle: 'Auto-fit rows',
    width,
    height,
  };
}

/**
 * Computes a single uniform filename overlay font size for an entire Contact Sheet
 * so Justified slides with mixed portrait & landscape cell widths ALWAYS render
 * identical filename badge sizes on every cell.
 */
export function computeUniformFilenameFontSize(
  occupiedRects: Array<{ cellW: number; cellH: number }>,
  fallbackW: number,
  fallbackH: number,
  isJustified: boolean
): number {
  if (!isJustified || occupiedRects.length === 0) {
    return Math.max(11, Math.round(Math.min(fallbackW, fallbackH) * 0.056));
  }
  const heights = occupiedRects.map((r) => r.cellH).filter((v) => v > 0);
  const widths = occupiedRects.map((r) => r.cellW).filter((v) => v > 0).sort((a, b) => a - b);
  const minH = heights.length > 0 ? Math.min(...heights) : fallbackH;
  const medianW =
    widths.length > 0 ? widths[Math.floor(widths.length / 2)] : fallbackW;
  const refDim = Math.max(180, Math.min(minH, medianW * 1.15));
  return Math.max(11, Math.round(refDim * 0.054));
}

/**
 * Computes the live Contact Sheet preview canvas scale and pixel dimensions so every
 * resolution step from 480p through 8K shows a real, strictly increasing sharpness upgrade
 * while capping the interactive preview long edge at 4096px for lean RAM and fast redraws.
 */
export function computeContactSheetPreviewRenderSize(
  exportWidth: number,
  exportHeight: number,
  resolutionIndex: number
): { width: number; height: number; scale: number; maxLongEdge: number } {
  const safeW = Math.max(2, Number(exportWidth) || 480);
  const safeH = Math.max(2, Number(exportHeight) || 600);
  const clampedIdx = Math.max(0, Math.min(6, Math.round(resolutionIndex)));
  // Strictly monotonic caps across 480p, 720p, 1080p, 2K, 4K, 6K, 8K
  const PREVIEW_CAP_BY_STEP = [960, 1440, 2160, 2880, 3200, 3648, 4096];
  const maxLongEdge = PREVIEW_CAP_BY_STEP[clampedIdx] ?? 4096;
  const longEdge = Math.max(safeW, safeH, 1);
  const scale = Math.min(1, maxLongEdge / longEdge);
  const toEven = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  return {
    width: toEven(safeW * scale),
    height: toEven(safeH * scale),
    scale,
    maxLongEdge,
  };
}

function traceRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Renders a ContactSheetPage onto the provided HTMLCanvasElement edge-to-edge with zero wasted margins,
 * full-fit cell coverage, per-cell interactive zoom & pan framing, photo rotation support (0/90/180/270),
 * and the exact filename stamped directly on the bottom of each photo using either a borderless frosted
 * dark-blur pill or crisp black contrast stroke.
 */
export async function renderContactSheetToCanvas(
  canvas: HTMLCanvasElement,
  page: ContactSheetPage,
  aspectPreset: AspectRatioPreset,
  gridPreset: GridPreset,
  fitMode: FitMode = 'cover',
  scale = 1,
  stampExactExtension = true,
  cellCrops: Record<string, ContactSheetCellCrop> = {},
  activeHoverIndex: number | null = null,
  dropTargetIndex: number | null = null,
  showFilename = true,
  selectedCellIndices?: Set<number> | number[],
  filenameStyle: FilenameOverlayStyle = 'blur',
  isCancelled?: () => boolean,
  watermark?: ContactSheetWatermarkConfig,
  onCellRectsComputed?: (rects: SheetCellRect[], canvasW: number, canvasH: number) => void,
  forcePreview = false,
  interactiveQuality = false,
  borderConfig?: ContactSheetBorderConfig
): Promise<void> {
  const width = Math.max(2, Math.round(aspectPreset.width * scale));
  const height = Math.max(2, Math.round(aspectPreset.height * scale));
  const forExport = !forcePreview && scale >= 0.99;

  // Preload all cell tiles in parallel (using best cached tiles for instant preview,
  // and full-resolution up to 4096px when exporting)
  const loadedTiles = await Promise.all(
    page.photos.map((photo) => loadSheetCellTile(photo, forExport, false))
  );
  if (isCancelled?.()) return;

  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = forExport ? 'high' : interactiveQuality ? 'medium' : 'high';

  const selectedSet =
    !forExport && selectedCellIndices
      ? selectedCellIndices instanceof Set
        ? selectedCellIndices
        : new Set(selectedCellIndices)
      : null;

  const effectiveBorder = borderConfig ?? page.borderConfig ?? DEFAULT_CONTACT_SHEET_BORDER;
  const borderGapPx = resolveBorderGapPx(width, height, effectiveBorder);
  const borderCornerRadiusPx = resolveBorderCornerRadiusPx(width, height, effectiveBorder);
  const includeOuterBorder = borderGapPx > 0 && effectiveBorder.scope === 'all';
  const safeBorderColor =
    effectiveBorder.color && /^#[0-9a-fA-F]{3,8}$/.test(effectiveBorder.color.trim())
      ? effectiveBorder.color.trim()
      : '#000000';

  // Background fills gaps between cells (and optional outer margin) cleanly with zero overlay on photos
  ctx.fillStyle = borderGapPx > 0 || borderCornerRadiusPx > 0 ? safeBorderColor : '#000000';
  ctx.fillRect(0, 0, width, height);

  const isJustified = page.layoutMode === 'justified';
  const tileAspectOverrides = isJustified
    ? computePhotoAspectList(page.photos, loadedTiles)
    : undefined;

  let cellRects: SheetCellRect[];
  if (isJustified) {
    const outer = includeOuterBorder ? borderGapPx : 0;
    const innerW = Math.max(1, width - outer * 2);
    const innerH = Math.max(1, height - outer * 2);
    const rawRects = computeJustifiedSheetCellRects(
      innerW,
      innerH,
      page.photos,
      borderGapPx,
      tileAspectOverrides
    );
    cellRects =
      outer > 0
        ? rawRects.map((r) => ({ ...r, cx: r.cx + outer, cy: r.cy + outer }))
        : rawRects;
  } else {
    cellRects = computeSheetCellRects(
      width,
      height,
      gridPreset,
      Boolean(page.autoPackRows),
      borderGapPx,
      includeOuterBorder
    );
  }

  if (!forExport && onCellRectsComputed) {
    onCellRectsComputed(cellRects, width, height);
  }

  // Reusable small scratch canvas for sampling real underlying pixels behind frosted filename pills
  let blurScratchCanvas: HTMLCanvasElement | null = null;
  let blurScratchCtx: CanvasRenderingContext2D | null = null;
  const occupiedCellRects: Array<{ cx: number; cy: number; cellW: number; cellH: number }> = [];
  const occupiedForFont = cellRects.filter((r) => Boolean(page.photos[r.idx]));
  const uniformJustifiedFontSize = isJustified
    ? computeUniformFilenameFontSize(occupiedForFont, width, height, true)
    : 0;

  // Render Each Cell Edge-to-Edge (Zero outer margins, full canvas utilization)
  for (const rect of cellRects) {
    const { idx, cx, cy, cellW, cellH } = rect;
    const photo = page.photos[idx];

    ctx.save();
    if (borderCornerRadiusPx > 0) {
      traceRoundedRectPath(ctx, cx, cy, cellW, cellH, borderCornerRadiusPx);
    } else {
      ctx.beginPath();
      ctx.rect(cx, cy, cellW, cellH);
    }
    ctx.clip();

    if (!photo) {
      // Empty slot is rendered pitch black (#000000)
      ctx.fillStyle = '#000000';
      ctx.fillRect(cx, cy, cellW, cellH);
      if (dropTargetIndex === idx) {
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.95)';
        ctx.lineWidth = Math.max(3, Math.round(6 * scale));
        if (borderCornerRadiusPx > 0) {
          traceRoundedRectPath(
            ctx,
            cx + 2,
            cy + 2,
            cellW - 4,
            cellH - 4,
            Math.max(0, borderCornerRadiusPx - 2)
          );
          ctx.stroke();
        } else {
          ctx.strokeRect(cx + 2, cy + 2, cellW - 4, cellH - 4);
        }
      }
      ctx.restore();
      continue;
    }

    occupiedCellRects.push({ cx, cy, cellW, cellH });
    ctx.fillStyle = '#0E1015';
    ctx.fillRect(cx, cy, cellW, cellH);

    const cropKey = getContactSheetCellCropKey(page.categoryId, photo.id);
    const crop = cellCrops[cropKey] || cellCrops[photo.id] || { zoom: 1, panX: 0, panY: 0 };
    const userZoom = Math.max(0.5, Math.min(6, crop.zoom || 1));

    // Always prefer the sharpest already-cached tile at ANY zoom level so zooming back to 100%
    // never downgrades back to a blurry 420px thumbnail!
    const tile = !forExport
      ? getCachedFullResTile(photo) || getCachedPreviewHiResTile(photo) || loadedTiles[idx]
      : loadedTiles[idx];
    if (tile && tile.width > 0 && tile.height > 0) {
      const rot = (((photo.rotation || 0) % 360) + 360) % 360;
      const isRotated90 = rot === 90 || rot === 270;
      const effW = isRotated90 ? tile.height : tile.width;
      const effH = isRotated90 ? tile.width : tile.height;

      // Calculate base scale so photo fits edge-to-edge ('contain' default / guaranteed in Justified mode)
      const effectiveFitMode: FitMode = isJustified ? 'contain' : fitMode;
      const baseScale =
        effectiveFitMode === 'cover'
          ? Math.max(cellW / effW, cellH / effH)
          : Math.min(cellW / effW, cellH / effH);

      const totalScale = baseScale * userZoom;
      const drawW = tile.width * totalScale;
      const drawH = tile.height * totalScale;

      const offsetX = (crop.panX || 0) * cellW;
      const offsetY = (crop.panY || 0) * cellH;

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = interactiveQuality ? 'medium' : 'high';
      ctx.translate(cx + cellW / 2 + offsetX, cy + cellH / 2 + offsetY);
      if (rot !== 0) {
        ctx.rotate((rot * Math.PI) / 180);
      }
      ctx.drawImage(tile, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
    }

    // Optional Exact Filename Directly on Bottom of Photo (Plus Jakarta Sans, Outline or Frosted Blur Pill)
    if (showFilename) {
      const labelText = stampExactExtension ? photo.displayFilename : photo.basename;
      const fontSize = isJustified
        ? uniformJustifiedFontSize
        : computeUniformFilenameFontSize(occupiedForFont, cellW, cellH, false);
      const bottomMargin = Math.max(8, Math.round(fontSize * 0.65));

      ctx.save();
      ctx.font = `${filenameStyle === 'blur' ? 600 : 700} ${fontSize}px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      if (filenameStyle === 'blur') {
        const metrics = ctx.measureText(labelText);
        const maxPillW = Math.max(36, cellW - Math.max(12, Math.round(fontSize * 1.0)));
        const padX = Math.max(10, Math.round(fontSize * 0.82));
        const padY = Math.max(5, Math.round(fontSize * 0.42));
        const rawPillW = Math.ceil(metrics.width) + padX * 2;
        const pillW = Math.min(maxPillW, rawPillW);
        const pillH = Math.ceil(fontSize + padY * 2);
        const pillX = Math.round(cx + (cellW - pillW) / 2);
        const pillY = Math.round(cy + cellH - bottomMargin - pillH);
        const radius = Math.max(5, Math.round(fontSize * 0.42));

        // Fast frosted glass blur: downsample underlying photo region to ~1/4 resolution
        // and upscale smoothly inside the rounded clip (10x faster than full-res CSS blur filter!)
        const samplePad = Math.max(4, Math.round(fontSize * 0.45));
        const sx = Math.max(0, pillX - samplePad);
        const sy = Math.max(0, pillY - samplePad);
        const sw = Math.min(width - sx, pillW + samplePad * 2);
        const sh = Math.min(height - sy, pillH + samplePad * 2);

        if (sw > 0 && sh > 0) {
          if (!blurScratchCanvas) {
            blurScratchCanvas = document.createElement('canvas');
            blurScratchCtx = blurScratchCanvas.getContext('2d', { alpha: false });
          }
          if (blurScratchCtx) {
            const downW = Math.max(4, Math.round(sw * 0.22));
            const downH = Math.max(3, Math.round(sh * 0.22));
            if (blurScratchCanvas.width !== downW) blurScratchCanvas.width = downW;
            if (blurScratchCanvas.height !== downH) blurScratchCanvas.height = downH;
            blurScratchCtx.imageSmoothingEnabled = true;
            blurScratchCtx.imageSmoothingQuality = 'medium';
            blurScratchCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, downW, downH);

            ctx.save();
            traceRoundedRectPath(ctx, pillX, pillY, pillW, pillH, radius);
            ctx.clip();
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            if (forExport && 'filter' in ctx) {
              ctx.filter = `blur(${Math.max(4, Math.round(fontSize * 0.35))}px)`;
            }
            ctx.drawImage(blurScratchCanvas, 0, 0, downW, downH, sx, sy, sw, sh);
            if (forExport && 'filter' in ctx) {
              ctx.filter = 'none';
            }
            // Frosted slate-dark translucent glass tint (visible on both dark and snowy photos, zero border)
            ctx.fillStyle = 'rgba(42, 48, 58, 0.72)';
            ctx.fillRect(pillX, pillY, pillW, pillH);
            ctx.restore();
          } else {
            ctx.save();
            traceRoundedRectPath(ctx, pillX, pillY, pillW, pillH, radius);
            ctx.fillStyle = 'rgba(42, 48, 58, 0.78)';
            ctx.fill();
            ctx.restore();
          }
        }

        // Crisp pure white sans-serif label centered inside the borderless pill
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(
          labelText,
          pillX + pillW / 2,
          pillY + pillH / 2 + Math.max(0.5, fontSize * 0.03),
          Math.max(16, pillW - padX * 1.4)
        );
      } else {
        // Outline mode: crisp white Plus Jakarta Sans text with black contrast stroke
        const textX = cx + cellW / 2;
        const textY = cy + cellH - bottomMargin;
        ctx.textBaseline = 'bottom';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
        ctx.shadowBlur = Math.max(2, Math.round(fontSize * 0.18));
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.28));
        ctx.strokeStyle = '#000000';
        ctx.strokeText(labelText, textX, textY);

        ctx.shadowBlur = 0;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(labelText, textX, textY);
      }

      ctx.restore();
    }

    // Borders are now non-overlaying layout gaps filled by the canvas background color.
    // Active/multi-selection and drop-target borders render in the GPU CSS overlay.
    void selectedSet;
    void activeHoverIndex;
    void dropTargetIndex;

    ctx.restore();
  }

  // Render optional sheet-wide Watermark overlay (auto-scaled proportionally to canvas resolution)
  if (watermark && watermark.enabled && watermark.text.trim().length > 0) {
    drawWatermarkOverlay(ctx, width, height, watermark, occupiedCellRects);
  }
}

export interface ComputedWatermarkLayout {
  fontSize: number;
  strokeWidth: number;
  alpha: number;
  marginX: number;
  marginY: number;
  fontString: string;
  anchorX: number;
  anchorY: number;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  tileSpacingX: number;
  tileSpacingY: number;
}

/**
 * Pure resolution-independent watermark layout calculator.
 * Font size, stroke width, margins, and tile spacing scale strictly with `Math.min(width, height)`
 * so 480p preview, 1080p, 4K, and 8K exports render with identical visual proportions.
 */
export function computeWatermarkLayout(
  width: number,
  height: number,
  config: ContactSheetWatermarkConfig
): ComputedWatermarkLayout {
  const minEdge = Math.max(120, Math.min(width, height));
  const sizeScale = Math.max(0.5, Math.min(2.0, Number(config.sizeScale) || 1));
  const baseFactor =
    config.position === 'tiled'
      ? 0.042
      : config.position === 'center'
        ? 0.072
        : config.position === 'per-cell-center'
          ? 0.085
          : 0.036;
  const fontSize = Math.max(10, Math.round(minEdge * baseFactor * sizeScale));
  const strokeWidth = Math.max(1.5, Number((fontSize * 0.14).toFixed(2)));
  const alpha = Math.max(0.05, Math.min(1, (Number(config.opacity) || 35) / 100));
  const marginX = Math.round(minEdge * 0.042);
  const marginY = Math.round(minEdge * 0.038);

  const rawFamily = (config.fontFamily || 'Plus Jakarta Sans')
    .replace(/["'`;\\<>]/g, '')
    .trim();
  const safeFamily = rawFamily || 'Plus Jakarta Sans';
  const fontString = `600 ${fontSize}px "${safeFamily}", "Plus Jakarta Sans", Georgia, sans-serif`;

  let anchorX = width / 2;
  let anchorY = height / 2;
  let textAlign: CanvasTextAlign = 'center';
  let textBaseline: CanvasTextBaseline = 'middle';

  if (config.position === 'bottom-right') {
    anchorX = width - marginX;
    anchorY = height - marginY;
    textAlign = 'right';
    textBaseline = 'bottom';
  }

  return {
    fontSize,
    strokeWidth,
    alpha,
    marginX,
    marginY,
    fontString,
    anchorX,
    anchorY,
    textAlign,
    textBaseline,
    tileSpacingX: Math.max(fontSize * 4.5, Math.round(width * 0.34)),
    tileSpacingY: Math.max(fontSize * 2.8, Math.round(height * 0.2)),
  };
}

export function drawWatermarkOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  config: ContactSheetWatermarkConfig,
  cellRects?: Array<{ cx: number; cy: number; cellW: number; cellH: number }>
): void {
  const text = config.text.trim();
  if (!text) return;

  const layout = computeWatermarkLayout(width, height, config);

  ctx.save();
  ctx.globalAlpha = layout.alpha;
  ctx.font = layout.fontString;
  ctx.textAlign = layout.textAlign;
  ctx.textBaseline = layout.textBaseline;
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.lineWidth = layout.strokeWidth;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.88)';
  ctx.fillStyle = '#FFFFFF';

  const drawStamp = (
    x: number,
    y: number,
    maxWidth?: number,
    fontSizeOverride = layout.fontSize
  ) => {
    if (config.outline) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = Math.max(2, Math.round(fontSizeOverride * 0.16));
      ctx.strokeText(text, x, y, maxWidth);
      ctx.shadowBlur = 0;
    } else {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
      ctx.shadowBlur = Math.max(1.5, Math.round(fontSizeOverride * 0.12));
    }
    ctx.fillText(text, x, y, maxWidth);
    ctx.shadowBlur = 0;
  };

  if (config.position === 'tiled') {
    const metrics = ctx.measureText(text);
    const stepX = Math.max(layout.tileSpacingX, Math.ceil(metrics.width + layout.fontSize * 1.8));
    const stepY = layout.tileSpacingY;
    ctx.translate(width / 2, height / 2);
    ctx.rotate((-24 * Math.PI) / 180);
    const diag = Math.hypot(width, height) * 0.72;
    let rowIdx = 0;
    for (let y = -diag; y <= diag; y += stepY) {
      const stagger = rowIdx % 2 === 1 ? stepX * 0.5 : 0;
      for (let x = -diag - stagger; x <= diag + stagger; x += stepX) {
        drawStamp(x, y);
      }
      rowIdx++;
    }
  } else if (config.position === 'per-cell-center' && cellRects && cellRects.length > 0) {
    const safeFamily =
      (config.fontFamily || 'Plus Jakarta Sans').replace(/["'`;\\<>]/g, '').trim() ||
      'Plus Jakarta Sans';
    const sizeScale = Math.max(0.5, Math.min(2.0, Number(config.sizeScale) || 1));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const cell of cellRects) {
      const cellMin = Math.max(40, Math.min(cell.cellW, cell.cellH));
      const cellFontSize = Math.max(10, Math.round(cellMin * 0.095 * sizeScale));
      ctx.save();
      ctx.beginPath();
      ctx.rect(cell.cx, cell.cy, cell.cellW, cell.cellH);
      ctx.clip();
      ctx.font = `600 ${cellFontSize}px "${safeFamily}", "Plus Jakarta Sans", Georgia, sans-serif`;
      ctx.lineWidth = Math.max(1.2, Number((cellFontSize * 0.14).toFixed(2)));
      drawStamp(
        cell.cx + cell.cellW / 2,
        cell.cy + cell.cellH / 2,
        Math.max(40, cell.cellW * 0.86),
        cellFontSize
      );
      ctx.restore();
    }
  } else {
    const maxW = Math.max(60, width - layout.marginX * 2);
    drawStamp(layout.anchorX, layout.anchorY, maxW);
  }

  ctx.restore();
}

export function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.96): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode Contact Sheet JPEG blob'));
      },
      'image/jpeg',
      quality
    );
  });
}
