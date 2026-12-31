import type {
  AspectRatioPreset,
  ContactSheetBorderConfig,
  ContactSheetCellCrop,
  ContactSheetPage,
  ContactSheetWatermarkConfig,
  FilenameOverlayStyle,
  FitMode,
  GridPreset,
  PhotoAsset,
  ProjectSource,
} from '../types/studio';
import type {
  ExportOrganizeCompletionInfo,
  ExportedFileRecord,
} from '../components/ExportOrganizeView';
import {
  buildAbsoluteDestinationPath,
  ExportExecutionPlan,
  ExportOrganizeConfig,
  getResizeMaxLongEdge,
  isDestinationInsideProjectSources,
  MovedPhotoPathUpdate,
  sanitizeSegment,
  saveLastExportDir,
} from './exportOrganizeEngine';
import {
  buildLumiMediaUrl,
  getLumiNative,
  logDiskPathFailure,
  resolvePhotoDiskPath,
} from './nativeBridge';
import { getSourceRootPath, normalizeRelativePath } from './pathRehydration';
import { processRawBlobToJpeg } from './rawConverter';
import { createZipArchiveBlob, ZipEntryInput } from './zipBuilder';
import {
  canvasToJpegBlob,
  computePhotoAspectList,
  computeTightJustifiedAspectFromAspects,
  preloadContactSheetPageTiles,
  renderContactSheetToCanvas,
} from './contactSheetRenderer';
import {
  listDirectoryFilenames,
  resolveNonCollidingFilename,
  scalePresetToResolution,
} from './cullingLogic';
import {
  completeBackgroundJob,
  createBackgroundJob,
  failBackgroundJob,
  pushHoverNotification,
  updateBackgroundJob,
} from './backgroundJobs';

function qualityPctToLevel(pct: number): number {
  const clamped = Math.max(60, Math.min(100, pct));
  return Math.max(1, Math.min(12, Math.round(((clamped - 60) / 40) * 11) + 1));
}

async function resizeJpegBlobIfNeeded(
  blob: Blob,
  maxLongEdge: number | null,
  qualityPct: number
): Promise<Blob> {
  if (!maxLongEdge || typeof createImageBitmap !== 'function') return blob;
  const bitmap = await createImageBitmap(blob);
  const w = bitmap.width;
  const h = bitmap.height;
  const longest = Math.max(w, h);
  if (longest <= maxLongEdge) {
    bitmap.close();
    return blob;
  }
  const scale = maxLongEdge / longest;
  const targetW = Math.max(1, Math.round(w * scale));
  const targetH = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return blob;
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, targetW, targetH);
  bitmap.close();
  const q = Math.max(0.6, Math.min(1.0, qualityPct / 100));
  return await new Promise<Blob>((resolve) => {
    canvas.toBlob((out) => resolve(out || blob), 'image/jpeg', q);
  });
}

async function ensureSubdirHandle(rootHandle: any, relativeFolder: string): Promise<any> {
  const clean = normalizeRelativePath(relativeFolder);
  if (!clean) return rootHandle;
  let curr = rootHandle;
  for (const part of clean.split('/').filter(Boolean)) {
    curr = await curr.getDirectoryHandle(part, { create: true });
  }
  return curr;
}

function joinNativePath(base: string, ...parts: string[]): string {
  const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/';
  const cleanBase = base.replace(/[\\/]+$/, '');
  const cleanParts = parts.filter(Boolean).map((p) => p.replace(/^[\\/]+|[\\/]+$/g, ''));
  return [cleanBase, ...cleanParts].join(sep);
}

export interface PersistentExportJobParams {
  projectId?: string;
  projectName?: string;
  plan: ExportExecutionPlan;
  config: ExportOrganizeConfig;
  destDir: string;
  projectSources: ProjectSource[];
  browserDirHandle: any;
  rememberExportDirectories: boolean;
  onMovePathsUpdated?: (updates: MovedPhotoPathUpdate[]) => void;
  onCompleted?: (info: ExportOrganizeCompletionInfo) => void;
  notifyStatus?: (msg: string) => void;
}

let activeExportAbort: AbortController | null = null;
let lastExportResultSummary: {
  jobId: string;
  written: number;
  moved: number;
  errors: number;
  cancelled: boolean;
  destinationLabel: string;
  message: string;
} | null = null;

export function getLastExportResultSummary() {
  return lastExportResultSummary;
}

export function isPersistentExportRunning(): boolean {
  return activeExportAbort !== null;
}

export function cancelActiveExportJob(): void {
  activeExportAbort?.abort();
}

export function startPersistentExportJob(params: PersistentExportJobParams): string | null {
  if (activeExportAbort || params.plan.totalFiles === 0) return null;

  const {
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
  } = params;

  const native = getLumiNative();
  const controller = new AbortController();
  activeExportAbort = controller;

  const destLabel = native
    ? destDir
    : browserDirHandle?.name || 'ZIP download';

  const job = createBackgroundJob({
    kind: 'export',
    title:
      config.fileAction === 'move' &&
      (config.outputFormat === 'originals' || config.outputFormat === 'raw_plus_jpeg')
        ? 'Move & Export'
        : 'Export & Organize',
    subtitle: projectName || destLabel,
    total: plan.totalFiles,
    done: 0,
    currentFile: plan.operations[0]?.outputFilename || '',
    outputDir: native && destDir ? destDir : undefined,
    savedPathLabel: destLabel,
    targetWorkspace: 'export-organize',
    targetProjectId: projectId,
    projectName,
    cancellable: true,
    onCancel: () => controller.abort(),
  });

  pushHoverNotification({
    id: `start_${job.id}`,
    title: `${job.title} started`,
    message: `Processing ${plan.totalFiles} file${plan.totalFiles === 1 ? '' : 's'}…`,
    tone: 'info',
    kind: 'export',
    durationMs: 3200,
    jobId: job.id,
    targetWorkspace: 'export-organize',
    targetProjectId: projectId,
    projectName,
  });

  void (async () => {
    let written = 0;
    let moved = 0;
    let errors = 0;
    const movedUpdates: MovedPhotoPathUpdate[] = [];
    const exportedRecords: ExportedFileRecord[] = [];
    const createdFolderNames = new Set<string>(plan.createdFolders);
    const zipEntries: ZipEntryInput[] = [];
    const resizeLongEdge = getResizeMaxLongEdge(config);
    const qLevel = qualityPctToLevel(config.jpegQuality);
    let lastEmitAt = 0;

    const reportProgress = (done: number, currentFile: string, force = false) => {
      const now = Date.now();
      if (!force && now - lastEmitAt < 85) return;
      lastEmitAt = now;
      updateBackgroundJob(job.id, {
        done,
        total: plan.totalFiles,
        currentFile,
        writtenCount: written,
        movedCount: moved,
        errorCount: errors,
      });
    };

    const movedSourcePathByPhotoId = new Map<string, string>();
    const resolveEffectiveSrcDiskPath = (
      photo: PhotoAsset,
      prefer: 'raw' | 'jpg' | 'any'
    ): string => {
      const movedPref = movedSourcePathByPhotoId.get(`${photo.id}:${prefer}`);
      if (movedPref) return movedPref;
      const resolved =
        resolvePhotoDiskPath(photo, prefer, projectSources) ||
        movedSourcePathByPhotoId.get(`${photo.id}:any`) ||
        resolvePhotoDiskPath(photo, 'any', projectSources);
      return resolved || '';
    };

    try {
      for (let i = 0; i < plan.operations.length; i++) {
        if (controller.signal.aborted) break;
        const op = plan.operations[i];
        reportProgress(i, op.outputFilename, i === 0);

        const photo = op.photo;
        const sourceRoot = photo.sourceId
          ? getSourceRootPath(
              projectSources.find((s) => s.id === photo.sourceId),
              projectSources
            )
          : '';

        try {
          if (native) {
            const { absPath, relToSource } = buildAbsoluteDestinationPath(
              destDir,
              op.relativeFolder,
              op.outputFilename,
              sourceRoot
            );

            if (op.kind === 'copy_original' || op.kind === 'move_original') {
              const prefer = op.sourceFilename === photo.jpgFilename ? 'jpg' : 'raw';
              const srcDiskPath = resolveEffectiveSrcDiskPath(photo, prefer);
              if (!srcDiskPath) {
                logDiskPathFailure(
                  'Export & Organize',
                  photo,
                  projectSources,
                  srcDiskPath,
                  'missing source disk path'
                );
                errors++;
                continue;
              }
              if (op.kind === 'move_original') {
                const res = await native.fs.moveFile(srcDiskPath, absPath);
                if (res.ok) {
                  written++;
                  moved++;
                  const finalPath = res.path || absPath;
                  movedSourcePathByPhotoId.set(`${photo.id}:${prefer}`, finalPath);
                  movedSourcePathByPhotoId.set(`${photo.id}:any`, finalPath);
                  movedUpdates.push({
                    photoId: photo.id,
                    newFilePath: finalPath,
                    ...(prefer === 'raw' ? { newNefPath: finalPath } : { newJpgPath: finalPath }),
                    ...(relToSource ? { newRelativePath: relToSource } : {}),
                  });
                  exportedRecords.push({
                    absPath: finalPath,
                    relativeFolder: op.relativeFolder,
                    relativeOutputPath: op.relativeOutputPath,
                    outputFilename: op.outputFilename,
                    format: prefer === 'jpg' ? 'JPG' : 'RAW',
                    size: photo.fileSize || 0,
                    lastModified: Date.now(),
                    sourcePhoto: photo,
                    kind: op.kind,
                  });
                } else {
                  logDiskPathFailure(
                    'Export & Organize moveFile',
                    photo,
                    projectSources,
                    srcDiskPath,
                    `${(res as { error?: string }).error || 'moveFile failed'} -> ${absPath}`
                  );
                  errors++;
                }
              } else {
                const res = await native.fs.copyFile(srcDiskPath, absPath);
                if (res.ok) {
                  written++;
                  exportedRecords.push({
                    absPath: res.path || absPath,
                    relativeFolder: op.relativeFolder,
                    relativeOutputPath: op.relativeOutputPath,
                    outputFilename: op.outputFilename,
                    format: prefer === 'jpg' ? 'JPG' : 'RAW',
                    size: photo.fileSize || 0,
                    lastModified: Date.now(),
                    sourcePhoto: photo,
                    kind: op.kind,
                  });
                } else {
                  logDiskPathFailure(
                    'Export & Organize copyFile',
                    photo,
                    projectSources,
                    srcDiskPath,
                    `${(res as { error?: string }).error || 'copyFile failed'} -> ${absPath}`
                  );
                  errors++;
                }
              }
            } else {
              // Convert to JPEG: prefer native Electron disk-to-disk fast path (zero IPC byte bounce)
              const srcDiskPath = resolveEffectiveSrcDiskPath(photo, 'raw');
              let handledFastPath = false;

              if (srcDiskPath && native.raw?.convertToJpegDisk) {
                const targetFolder = op.relativeFolder
                  ? joinNativePath(destDir, op.relativeFolder)
                  : destDir;
                const fastRes = await native.raw.convertToJpegDisk({
                  srcPath: srcDiskPath,
                  destDir: targetFolder,
                  outputFilename: op.outputFilename,
                  mode: 'embedded_auto',
                  qualityLevel: qLevel,
                  qualityPct: config.jpegQuality,
                  maxLongEdge: resizeLongEdge || undefined,
                });
                if (fastRes.ok && fastRes.outputPath) {
                  handledFastPath = true;
                  written++;
                  exportedRecords.push({
                    absPath: fastRes.outputPath,
                    relativeFolder: op.relativeFolder,
                    relativeOutputPath: op.relativeOutputPath,
                    outputFilename: fastRes.outputFilename || op.outputFilename,
                    format: 'JPG',
                    size: fastRes.outputSize || 0,
                    lastModified: Date.now(),
                    sourcePhoto: photo,
                    kind: op.kind,
                  });
                }
              }

              if (!handledFastPath) {
                let sourceBlob: Blob | undefined = photo.nefFile || photo.jpgFile || photo.fullBlob;
                if (!sourceBlob) {
                  if (!srcDiskPath) {
                    logDiskPathFailure(
                      'Export & Organize (JPEG)',
                      photo,
                      projectSources,
                      srcDiskPath,
                      'missing source disk path for conversion'
                    );
                    errors++;
                    continue;
                  }
                  const buf = await native.fs.readFile(srcDiskPath);
                  sourceBlob = new Blob([buf]);
                }
                const converted = await processRawBlobToJpeg(sourceBlob, 'embedded_auto', qLevel);
                const finalBlob = await resizeJpegBlobIfNeeded(
                  converted.blob,
                  resizeLongEdge,
                  config.jpegQuality
                );
                const outBytes = new Uint8Array(await finalBlob.arrayBuffer());
                const res = await native.fs.writeFile(absPath, outBytes);
                if (res.ok) {
                  written++;
                  exportedRecords.push({
                    absPath: res.path || absPath,
                    relativeFolder: op.relativeFolder,
                    relativeOutputPath: op.relativeOutputPath,
                    outputFilename: op.outputFilename,
                    format: 'JPG',
                    size: outBytes.byteLength,
                    lastModified: Date.now(),
                    sourcePhoto: photo,
                    kind: op.kind,
                  });
                } else {
                  errors++;
                }
              }
            }
          } else {
            // Browser mode: write into picked DirectoryHandle or collect for ZIP download
            let outBlob: Blob | null = null;
            if (op.kind === 'convert_jpeg') {
              const sourceBlob = photo.nefFile || photo.jpgFile || photo.fullBlob || photo.thumbBlob;
              if (!sourceBlob) {
                errors++;
                continue;
              }
              const converted = await processRawBlobToJpeg(sourceBlob, 'embedded_auto', qLevel);
              outBlob = await resizeJpegBlobIfNeeded(converted.blob, resizeLongEdge, config.jpegQuality);
            } else {
              const targetFile =
                op.sourceFilename === photo.jpgFilename
                  ? photo.jpgFile || photo.fullBlob || photo.thumbBlob
                  : photo.nefFile || photo.jpgFile || photo.fullBlob || photo.thumbBlob;
              outBlob = targetFile || null;
            }

            if (!outBlob) {
              errors++;
              continue;
            }

            if (browserDirHandle && typeof browserDirHandle.getDirectoryHandle === 'function') {
              const folderHandle = await ensureSubdirHandle(browserDirHandle, op.relativeFolder);
              const fileHandle = await folderHandle.getFileHandle(op.outputFilename, { create: true });
              const writable = await fileHandle.createWritable();
              await writable.write(outBlob);
              await writable.close();
              written++;
            } else {
              const bytes = new Uint8Array(await outBlob.arrayBuffer());
              zipEntries.push({
                name: normalizeRelativePath(op.relativeOutputPath),
                content: bytes,
              });
              written++;
            }
          }
        } catch {
          errors++;
        }

        reportProgress(i + 1, op.outputFilename, i + 1 === plan.operations.length);
      }

      if (!native && !browserDirHandle && zipEntries.length > 0 && !controller.signal.aborted) {
        const zipBlob = createZipArchiveBlob(zipEntries);
        const url = URL.createObjectURL(zipBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `lumiraw_export_${new Date().toISOString().slice(0, 10)}.zip`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      }

      const insideProjectSource =
        native && destDir ? isDestinationInsideProjectSources(destDir, projectSources) : null;

      if (movedUpdates.length > 0) {
        onMovePathsUpdated?.(movedUpdates);
      }

      const cancelled = controller.signal.aborted;
      const summaryMsg = cancelled
        ? `Stopped after ${written} file${written === 1 ? '' : 's'}.`
        : `Exported ${written} file${written === 1 ? '' : 's'}${moved > 0 ? ` (${moved} moved)` : ''}${errors > 0 ? ` · ${errors} failed` : ''}.`;

      lastExportResultSummary = {
        jobId: job.id,
        written,
        moved,
        errors,
        cancelled,
        destinationLabel: destLabel,
        message: summaryMsg,
      };

      if (cancelled) {
        completeBackgroundJob(job.id, {
          status: 'cancelled',
          done: written + errors,
          writtenCount: written,
          movedCount: moved,
          errorCount: errors,
          message: summaryMsg,
        });
        pushHoverNotification({
          id: `done_${job.id}`,
          title: 'Export cancelled',
          message: summaryMsg,
          tone: 'warning',
          kind: 'export',
          durationMs: 4200,
          jobId: job.id,
          targetWorkspace: 'export-organize',
          targetProjectId: projectId,
          projectName,
        });
      } else {
        if (rememberExportDirectories && native && destDir) {
          saveLastExportDir(destDir);
        }
        const singleExportedFilePath =
          native && exportedRecords.length === 1 ? exportedRecords[0].absPath : undefined;
        onCompleted?.({
          createdFolderNames: Array.from(createdFolderNames),
          writtenCount: written,
          movedCount: moved,
          errorCount: errors,
          destinationDir: destLabel,
          insideProjectSource,
          exportedRecords,
        });
        completeBackgroundJob(job.id, {
          status: errors > 0 && written === 0 ? 'error' : 'completed',
          done: plan.totalFiles,
          writtenCount: written,
          movedCount: moved,
          errorCount: errors,
          outputDir: native && destDir ? destDir : undefined,
          exportedFilePath: singleExportedFilePath,
          projectName,
          message: summaryMsg,
        });
        pushHoverNotification({
          id: `done_${job.id}`,
          title: errors > 0 && written === 0 ? 'Export failed' : 'Export complete',
          message: summaryMsg,
          tone: errors > 0 && written === 0 ? 'error' : errors > 0 ? 'warning' : 'success',
          kind: 'export',
          durationMs: 6000,
          outputDir: native && destDir ? destDir : undefined,
          exportedFilePath: singleExportedFilePath,
          jobId: job.id,
          targetWorkspace: 'export-organize',
          targetProjectId: projectId,
          projectName,
          actionLabel: 'View Export',
        });
        notifyStatus?.(`Export & Organize complete: ${written} file(s) written.`);
      }
    } catch (err: any) {
      const msg = err?.message || 'Export failed unexpectedly.';
      failBackgroundJob(job.id, msg, { errorCount: Math.max(1, errors), projectName });
      pushHoverNotification({
        id: `err_${job.id}`,
        title: 'Export failed',
        message: msg,
        tone: 'error',
        kind: 'export',
        durationMs: 6000,
        jobId: job.id,
        targetWorkspace: 'export-organize',
        targetProjectId: projectId,
        projectName,
      });
    } finally {
      if (activeExportAbort === controller) {
        activeExportAbort = null;
      }
    }
  })();

  return job.id;
}

export interface PersistentContactSheetBatchParams {
  projectId?: string;
  projectName?: string;
  pages: ContactSheetPage[];
  globalAspectPreset: AspectRatioPreset;
  globalGridPreset: GridPreset;
  globalFitMode: FitMode;
  exportResolutionIdx: number;
  stampExactExtension: boolean;
  cellCrops: Record<string, ContactSheetCellCrop>;
  showFilenameOnSheet: boolean;
  filenameStyle: FilenameOverlayStyle;
  watermark: ContactSheetWatermarkConfig;
  borderConfig?: ContactSheetBorderConfig;
  saveInSubfolders: boolean;
  targetNativeDir: string;
  targetDirHandle: any;
  saveFileHandle?: any;
  sources: ProjectSource[];
  onSheetsExportedToDisk?: (info: ExportOrganizeCompletionInfo) => void;
}

let activeContactSheetAbort: AbortController | null = null;

export function isPersistentContactSheetRunning(): boolean {
  return activeContactSheetAbort !== null;
}

export function cancelActiveContactSheetJob(): void {
  activeContactSheetAbort?.abort();
}

export function startPersistentContactSheetJob(
  params: PersistentContactSheetBatchParams
): string | null {
  if (activeContactSheetAbort || params.pages.length === 0) return null;

  const {
    projectId,
    projectName,
    pages,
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
  } = params;

  const native = getLumiNative();
  const controller = new AbortController();
  activeContactSheetAbort = controller;

  const folderLabel = targetNativeDir
    ? targetNativeDir
    : saveFileHandle?.name
    ? saveFileHandle.name
    : targetDirHandle
    ? `${targetDirHandle.name}/`
    : 'Browser Downloads/';

  const isSingle = pages.length === 1;
  const savedToDisk = Boolean(targetNativeDir || targetDirHandle || saveFileHandle);

  const job = createBackgroundJob({
    kind: 'contact-sheet',
    title: isSingle ? 'Contact Sheet Export' : 'Contact Sheets Export',
    subtitle: projectName || folderLabel,
    total: pages.length,
    done: 0,
    currentFile: pages[0]?.outputFilename,
    savedToDisk,
    savedPathLabel: folderLabel,
    savedFolderPath: targetNativeDir || undefined,
    outputDir: targetNativeDir || undefined,
    targetWorkspace: 'contact-sheet',
    targetProjectId: projectId,
    projectName,
    cancellable: true,
    onCancel: () => controller.abort(),
  });

  if (!isSingle) {
    pushHoverNotification({
      id: `start_${job.id}`,
      title: 'Rendering Contact Sheets',
      message: `Saving ${pages.length} sheet${pages.length === 1 ? '' : 's'}…`,
      tone: 'info',
      kind: 'contact-sheet',
      durationMs: 3200,
      jobId: job.id,
      targetWorkspace: 'contact-sheet',
      targetProjectId: projectId,
      projectName,
    });
  }

  const getScopeSubfolderName = (page: ContactSheetPage): string => {
    if (!saveInSubfolders) return '';
    return sanitizeSegment(page.categoryName, 'Sheets');
  };

  const writeSheetToBrowserDir = async (
    baseDirHandle: any,
    subfolderName: string,
    filename: string,
    blob: Blob
  ): Promise<string> => {
    const targetSubHandle = subfolderName
      ? await baseDirHandle.getDirectoryHandle(subfolderName, { create: true })
      : baseDirHandle;
    const existingNames = await listDirectoryFilenames(targetSubHandle);
    const safeFilename = resolveNonCollidingFilename(filename, existingNames);
    const fh = await targetSubHandle.getFileHandle(safeFilename, { create: true });
    const writable = await fh.createWritable();
    await writable.write(blob);
    await writable.close();
    return subfolderName
      ? `${baseDirHandle.name}/${subfolderName}/${safeFilename}`
      : `${baseDirHandle.name}/${safeFilename}`;
  };

  void (async () => {
    let completed = 0;
    let savedLabel = folderLabel;
    let savedFolder = targetNativeDir || undefined;
    let singleExportedFilePath: string | undefined;
    try {
      const createdSubfolders = new Set<string>();
      const exportedRecords: ExportedFileRecord[] = [];
      const existingNamesByFolder = new Map<string, Set<string>>();
      const offscreenCanvas = document.createElement('canvas');

      await preloadContactSheetPageTiles(pages[0], true);

      for (let i = 0; i < pages.length; i++) {
        if (controller.signal.aborted) break;
        const page = pages[i];
        const nextPreload =
          i + 1 < pages.length
            ? preloadContactSheetPageTiles(pages[i + 1], true)
            : Promise.resolve();

        updateBackgroundJob(job.id, {
          done: completed,
          currentFile: page.outputFilename,
        });

        const baseExportAspect =
          page.layoutMode === 'justified' && !page.customAspect && page.photos.length > 0
            ? computeTightJustifiedAspectFromAspects(computePhotoAspectList(page.photos))
            : page.aspectPreset || globalAspectPreset;
        const exportDims = scalePresetToResolution(
          baseExportAspect.width,
          baseExportAspect.height,
          exportResolutionIdx
        );

        await renderContactSheetToCanvas(
          offscreenCanvas,
          page,
          { ...baseExportAspect, width: exportDims.width, height: exportDims.height },
          page.gridPreset || globalGridPreset,
          page.fitMode || globalFitMode,
          1,
          stampExactExtension,
          cellCrops,
          null,
          null,
          showFilenameOnSheet,
          undefined,
          filenameStyle,
          undefined,
          watermark,
          undefined,
          false,
          false,
          page.borderConfig || borderConfig
        );

        if (controller.signal.aborted) break;

        const [blob] = await Promise.all([
          canvasToJpegBlob(offscreenCanvas, 0.96),
          nextPreload,
        ]);

        const subFolder = getScopeSubfolderName(page);
        if (subFolder) createdSubfolders.add(subFolder);

        if (native?.fs?.writeFile && targetNativeDir) {
          let folderNames = existingNamesByFolder.get(subFolder);
          if (!folderNames) {
            folderNames = new Set<string>();
            existingNamesByFolder.set(subFolder, folderNames);
          }
          const safeFilename = resolveNonCollidingFilename(page.outputFilename, folderNames);
          folderNames.add(safeFilename.toLowerCase());
          const targetAbsPath = joinNativePath(targetNativeDir, subFolder, safeFilename);
          const ab = await blob.arrayBuffer();
          await native.fs.writeFile(targetAbsPath, new Uint8Array(ab));
          if (isSingle) {
            savedLabel = targetAbsPath;
            savedFolder = joinNativePath(targetNativeDir, subFolder);
            singleExportedFilePath = targetAbsPath;
          }
          if (page.photos[0]) {
            exportedRecords.push({
              kind: 'convert_jpeg',
              absPath: targetAbsPath,
              relativeFolder: subFolder,
              relativeOutputPath: subFolder ? `${subFolder}/${safeFilename}` : safeFilename,
              outputFilename: safeFilename,
              format: 'JPG',
              size: blob.size,
              lastModified: Date.now(),
              sourcePhoto: { ...page.photos[0], fullResUrl: buildLumiMediaUrl(targetAbsPath) },
            });
          }
        } else if (saveFileHandle && typeof saveFileHandle.createWritable === 'function') {
          const writable = await saveFileHandle.createWritable();
          await writable.write(blob);
          await writable.close();
          savedLabel = saveFileHandle.name || page.outputFilename;
        } else if (targetDirHandle && typeof targetDirHandle.getFileHandle === 'function') {
          const pathLabel = await writeSheetToBrowserDir(
            targetDirHandle,
            subFolder,
            page.outputFilename,
            blob
          );
          if (isSingle) savedLabel = pathLabel;
        } else {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = page.outputFilename;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(() => URL.revokeObjectURL(url), 6000);
          if (isSingle) savedLabel = `Downloads/${page.outputFilename}`;
          if (i < pages.length - 1) {
            await new Promise((r) => setTimeout(r, 120));
          }
        }

        completed++;
        updateBackgroundJob(job.id, {
          done: completed,
          writtenCount: completed,
          savedPathLabel: savedLabel,
          savedFolderPath: savedFolder,
          savedToDisk,
        });
      }

      if (
        !controller.signal.aborted &&
        native?.fs?.writeFile &&
        targetNativeDir &&
        exportedRecords.length > 0 &&
        onSheetsExportedToDisk
      ) {
        const insideSource = isDestinationInsideProjectSources(targetNativeDir, sources);
        if (insideSource) {
          onSheetsExportedToDisk({
            destinationDir: targetNativeDir,
            writtenCount: exportedRecords.length,
            movedCount: 0,
            errorCount: 0,
            createdFolderNames: Array.from(createdSubfolders),
            insideProjectSource: insideSource,
            exportedRecords,
          });
        }
      }

      const cancelled = controller.signal.aborted;
      const exportedSubfoldersList =
        native?.fs?.writeFile && targetNativeDir
          ? Array.from(createdSubfolders).map((sub) => joinNativePath(targetNativeDir, sub))
          : Array.from(createdSubfolders);
      if (cancelled) {
        completeBackgroundJob(job.id, {
          status: 'cancelled',
          done: completed,
          writtenCount: completed,
          savedPathLabel: savedLabel,
          savedFolderPath: savedFolder,
          exportedSubfolders: exportedSubfoldersList,
          message: `Cancelled after ${completed} / ${pages.length} sheets`,
        });
        pushHoverNotification({
          id: `done_${job.id}`,
          title: 'Contact Sheet export cancelled',
          message: `Saved ${completed} of ${pages.length} sheet${pages.length === 1 ? '' : 's'}.`,
          tone: 'warning',
          kind: 'contact-sheet',
          durationMs: 4200,
          jobId: job.id,
          targetWorkspace: 'contact-sheet',
          targetProjectId: projectId,
          projectName,
        });
      } else {
        completeBackgroundJob(job.id, {
          status: 'completed',
          done: completed,
          writtenCount: completed,
          savedToDisk,
          savedPathLabel: savedLabel,
          savedFolderPath: savedFolder,
          exportedSubfolders: exportedSubfoldersList,
          outputDir: savedFolder,
          exportedFilePath: singleExportedFilePath,
          projectName,
          message: `Saved ${completed} sheet${completed === 1 ? '' : 's'}`,
        });
        pushHoverNotification({
          id: `done_${job.id}`,
          title: isSingle ? 'Contact Sheet saved' : 'Contact Sheets saved',
          message: `${completed} sheet${completed === 1 ? '' : 's'} exported to ${savedLabel}`,
          tone: 'success',
          kind: 'contact-sheet',
          durationMs: 6000,
          outputDir: savedFolder,
          exportedFilePath: singleExportedFilePath,
          jobId: job.id,
          targetWorkspace: 'contact-sheet',
          targetProjectId: projectId,
          projectName,
          actionLabel: 'Open Sheets',
        });
      }
    } catch (err: any) {
      const msg = err?.message || 'Contact Sheet export failed.';
      failBackgroundJob(job.id, msg, { done: completed, errorCount: 1, projectName });
      pushHoverNotification({
        id: `err_${job.id}`,
        title: 'Contact Sheet export failed',
        message: msg,
        tone: 'error',
        kind: 'contact-sheet',
        durationMs: 6000,
        jobId: job.id,
        targetWorkspace: 'contact-sheet',
        targetProjectId: projectId,
        projectName,
      });
    } finally {
      if (activeContactSheetAbort === controller) {
        activeContactSheetAbort = null;
      }
    }
  })();

  return job.id;
}
