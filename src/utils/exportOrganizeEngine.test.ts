import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMovedPhotoPathUpdates,
  buildExportExecutionPlan,
  DEFAULT_EXPORT_ORGANIZE_CONFIG,
  isDestinationInsideProjectSources,
  resolveRenameStem,
} from './exportOrganizeEngine';
import type { Category, PhotoAsset, ProjectSource } from '../types/studio';

const cats: Category[] = [
  { id: 'c_sel', name: 'Selects', color: '#A3E635', createdAt: 1 },
  { id: 'c_vip', name: 'VIP', color: '#38BDF8', createdAt: 2 },
];

const sources: ProjectSource[] = [
  {
    id: 'src_1',
    name: 'Shoot',
    kind: 'folder',
    enabled: true,
    photoCount: 2,
    addedAt: 1,
    diskPath: 'D:\\Shoots\\Wedding',
    rootPath: 'D:\\Shoots\\Wedding',
  },
];

const photos: PhotoAsset[] = [
  {
    id: 'p1',
    basename: 'DSC_0001',
    displayFilename: 'DSC_0001.NEF',
    nefFilename: 'DSC_0001.NEF',
    format: 'RAW',
    filePath: 'D:\\Shoots\\Wedding\\Day1\\DSC_0001.NEF',
    relativePath: 'Day1/DSC_0001.NEF',
    sourceId: 'src_1',
    fileSize: 20_000_000,
    lastModified: Date.UTC(2026, 4, 15, 12, 0, 0),
    thumbnailUrl: '',
    categoryIds: ['c_sel', 'c_vip'],
    rejected: false,
    rating: 5,
    exif: {
      camera: 'Nikon Z8',
      lens: '50mm',
      focalLength: '50mm',
      aperture: 'f/2',
      shutterSpeed: '1/250',
      iso: 100,
      dimensions: '8256x5504',
    },
  },
  {
    id: 'p2',
    basename: 'DSC_0002',
    displayFilename: 'DSC_0002.JPG',
    jpgFilename: 'DSC_0002.JPG',
    format: 'JPG',
    filePath: 'D:\\Shoots\\Wedding\\Day1\\DSC_0002.JPG',
    relativePath: 'Day1/DSC_0002.JPG',
    sourceId: 'src_1',
    fileSize: 5_000_000,
    lastModified: Date.UTC(2026, 4, 16, 12, 0, 0),
    thumbnailUrl: '',
    categoryIds: [],
    rejected: false,
    rating: 0,
    exif: {
      camera: 'Nikon Z8',
      lens: '85mm',
      focalLength: '85mm',
      aperture: 'f/1.8',
      shutterSpeed: '1/400',
      iso: 200,
      dimensions: '6000x4000',
    },
  },
];

test('resolveRenameStem expands all clickable tokens cleanly', () => {
  const stem = resolveRenameStem(
    '{Category}_{Rating}_{Date}_{Camera}_{Original}_{Seq:001}',
    photos[0],
    'Selects',
    7,
    'DSC_0001'
  );
  assert.equal(stem, 'Selects_5star_2026-05-15_Nikon Z8_DSC_0001_007');
});

test('buildExportExecutionPlan supports multi-tag copy mode safely with Move action', () => {
  const plan = buildExportExecutionPlan(photos, cats, sources, {
    ...DEFAULT_EXPORT_ORGANIZE_CONFIG,
    outputFormat: 'originals',
    fileAction: 'move',
    orgMode: 'rules',
    ruleLevels: ['tag', 'rating'],
    multiTagMode: 'each',
    untaggedFolderName: 'Needs Review',
    renameMode: 'pattern',
    renamePattern: '{Category}_{Seq:001}',
    sequenceStart: 1,
  });

  // p1 has 2 tags -> copy into VIP/5 Stars MUST execute BEFORE move into Selects/5 Stars
  // so the source file still exists on disk when copying/converting; p2 -> 1 move into Needs Review/Unrated
  assert.equal(plan.totalFiles, 3);
  const p1Ops = plan.operations.filter((o) => o.photo.id === 'p1');
  assert.equal(p1Ops[0].kind, 'copy_original'); // extra tag copy runs FIRST before original moves
  assert.equal(p1Ops[0].relativeOutputPath, 'VIP/5 Stars/VIP_002.NEF');
  assert.equal(p1Ops[1].kind, 'move_original'); // primary move runs LAST
  assert.equal(p1Ops[1].relativeOutputPath, 'Selects/5 Stars/Selects_001.NEF');

  const p2Ops = plan.operations.filter((o) => o.photo.id === 'p2');
  assert.equal(p2Ops[0].relativeOutputPath, 'Needs Review/Unrated/Needs Review_003.JPG');
});

test('buildExportExecutionPlan places JPEGs in /JPEG subfolder for RAW + JPEG mode', () => {
  const plan = buildExportExecutionPlan([photos[0]], cats, sources, {
    ...DEFAULT_EXPORT_ORGANIZE_CONFIG,
    outputFormat: 'raw_plus_jpeg',
    jpegPlacement: 'subfolder',
    orgMode: 'rules',
    ruleLevels: ['tag'],
    multiTagMode: 'primary',
    renameMode: 'keep',
  });

  assert.equal(plan.originalOpsCount, 1);
  assert.equal(plan.convertOpsCount, 1);
  assert.equal(plan.operations[0].kind, 'convert_jpeg');
  assert.equal(plan.operations[0].relativeOutputPath, 'Selects/JPEG/DSC_0001.jpg');
  assert.equal(plan.operations[1].relativeOutputPath, 'Selects/DSC_0001.NEF');
});

test('isDestinationInsideProjectSources and applyMovedPhotoPathUpdates work accurately', () => {
  const match = isDestinationInsideProjectSources('D:\\Shoots\\Wedding\\Exported', sources);
  assert.equal(match?.id, 'src_1');
  assert.equal(isDestinationInsideProjectSources('E:\\External\\Backup', sources), null);

  const updated = applyMovedPhotoPathUpdates(photos, [
    {
      photoId: 'p1',
      newFilePath: 'D:\\Shoots\\Wedding\\Selects\\DSC_0001.NEF',
      newNefPath: 'D:\\Shoots\\Wedding\\Selects\\DSC_0001.NEF',
      newRelativePath: 'Selects/DSC_0001.NEF',
      newSourceId: 'src_exp_selects',
      newSourceLabel: 'Selects',
    },
  ]);
  assert.equal(updated[0].filePath, 'D:\\Shoots\\Wedding\\Selects\\DSC_0001.NEF');
  assert.equal(updated[0].relativePath, 'Selects/DSC_0001.NEF');
  assert.equal(updated[0].sourceId, 'src_exp_selects');
  assert.equal(updated[0].sourceLabel, 'Selects');
  assert.equal(updated[1].filePath, 'D:\\Shoots\\Wedding\\Day1\\DSC_0002.JPG');
});

test('DEFAULT_EXPORT_ORGANIZE_CONFIG defaults sourceScope to all', () => {
  assert.equal(DEFAULT_EXPORT_ORGANIZE_CONFIG.sourceScope, 'all');
});

test('Mirror Project Folders mirrors nested virtual folder paths and falls back to real subfolder', async () => {
  const { resolveScopedPhotos } = await import('./exportOrganizeEngine');
  const vParent: ProjectSource = {
    id: 'v_parent',
    name: 'Client Selects',
    kind: 'virtual',
    enabled: true,
    photoCount: 0,
    addedAt: 2,
    relativePath: 'Client Selects',
  };
  const vChild: ProjectSource = {
    id: 'v_child',
    name: 'Hero Shots',
    kind: 'virtual',
    enabled: true,
    photoCount: 0,
    addedAt: 3,
    parentSourceId: 'v_parent',
    relativePath: 'Client Selects/Hero Shots',
  };
  const allSources = [...sources, vParent, vChild];
  const mixedPhotos: PhotoAsset[] = [
    { ...photos[0], virtualFolderIds: ['v_child'] },
    photos[1], // not in any virtual folder -> falls back to Day1
  ];

  // Scoping to parent virtual folder includes descendant virtual folder photos
  const scoped = resolveScopedPhotos('folder', mixedPhotos, new Set(), mixedPhotos, '', 'v_parent', allSources);
  assert.equal(scoped.length, 1);
  assert.equal(scoped[0].id, 'p1');

  // Mirror across All Project Photos mirrors nested virtual path for p1 and real Day1 for p2
  const plan = buildExportExecutionPlan(mixedPhotos, cats, allSources, {
    ...DEFAULT_EXPORT_ORGANIZE_CONFIG,
    sourceScope: 'all',
    orgMode: 'mirror',
    renameMode: 'keep',
  });
  const op1 = plan.operations.find((o) => o.photo.id === 'p1');
  const op2 = plan.operations.find((o) => o.photo.id === 'p2');
  assert.equal(op1?.relativeOutputPath, 'Client Selects/Hero Shots/DSC_0001.NEF');
  assert.equal(op2?.relativeOutputPath, 'Day1/DSC_0002.JPG');
});

test('Phase 5: DEFAULT_EXPORT_ORGANIZE_CONFIG defaults multiTagMode to each and includes untagged in subfolder', () => {
  assert.equal(DEFAULT_EXPORT_ORGANIZE_CONFIG.multiTagMode, 'each');
  assert.equal(DEFAULT_EXPORT_ORGANIZE_CONFIG.includeUntagged, true);
  assert.equal(DEFAULT_EXPORT_ORGANIZE_CONFIG.untaggedInRoot, false);
  assert.deepEqual(DEFAULT_EXPORT_ORGANIZE_CONFIG.excludedFolders, []);
});

test('Phase 5: includeUntagged false skips untagged photos when tag rule is active', () => {
  const plan = buildExportExecutionPlan(photos, cats, sources, {
    ...DEFAULT_EXPORT_ORGANIZE_CONFIG,
    orgMode: 'rules',
    ruleLevels: ['tag'],
    includeUntagged: false,
    renameMode: 'keep',
  });

  // Only p1 (Selects + VIP) is included; untagged p2 is skipped completely
  assert.equal(plan.operations.some((o) => o.photo.id === 'p2'), false);
  assert.equal(plan.operations.filter((o) => o.photo.id === 'p1').length, 2);
});

test('Phase 5: untaggedInRoot true places untagged photos in root folder instead of Untagged/', () => {
  const plan = buildExportExecutionPlan(photos, cats, sources, {
    ...DEFAULT_EXPORT_ORGANIZE_CONFIG,
    orgMode: 'rules',
    ruleLevels: ['tag'],
    includeUntagged: true,
    untaggedInRoot: true,
    renameMode: 'keep',
  });

  const p2Op = plan.operations.find((o) => o.photo.id === 'p2');
  assert.ok(p2Op);
  assert.equal(p2Op.relativeFolder, '');
  assert.equal(p2Op.relativeOutputPath, 'DSC_0002.JPG');
});

test('Phase 5: excludedFolders keeps nodes visible as excluded while omitting operations and createdFolders', () => {
  const plan = buildExportExecutionPlan(photos, cats, sources, {
    ...DEFAULT_EXPORT_ORGANIZE_CONFIG,
    outputFormat: 'originals',
    orgMode: 'rules',
    ruleLevels: ['tag', 'rating'],
    multiTagMode: 'each',
    excludedFolders: ['VIP'],
    renameMode: 'keep',
  });

  // VIP and nested VIP/5 Stars operations must be excluded
  assert.equal(
    plan.operations.some((o) => o.relativeFolder === 'VIP' || o.relativeFolder.startsWith('VIP/')),
    false
  );
  assert.equal(
    plan.createdFolders.some((f) => f === 'VIP' || f.startsWith('VIP/')),
    false
  );
  // Selects and Untagged remain active
  assert.equal(plan.totalFiles, 2);
  // Tree still exposes VIP marked excluded: true so user can restore it
  const vipNode = plan.tree.find((n) => n.path === 'VIP');
  assert.ok(vipNode);
  assert.equal(vipNode.excluded, true);
});

test('Phase 5: resolveRemainingExifRotation avoids double-rotating and fixes ignored EXIF orientation', async () => {
  const { resolveRemainingExifRotation } = await import('./contactSheetRenderer');

  // Embedded EXIF 6 stayed landscape after from-image decode -> rotate 90 deg
  assert.equal(
    resolveRemainingExifRotation({
      decodedWidth: 6000,
      decodedHeight: 4000,
      embeddedExifTag: 6,
      photoExifOrientation: 6,
      isBakedThumb: false,
      fromImageRequested: true,
    }),
    90
  );

  // Embedded EXIF 6 already rotated portrait by browser -> 0 deg (no double-rotation)
  assert.equal(
    resolveRemainingExifRotation({
      decodedWidth: 4000,
      decodedHeight: 6000,
      embeddedExifTag: 6,
      photoExifOrientation: 6,
      isBakedThumb: false,
      fromImageRequested: true,
    }),
    0
  );

  // Stripped EXIF on unbaked landscape buffer with outer TIFF orientation 6 -> 90 deg
  assert.equal(
    resolveRemainingExifRotation({
      decodedWidth: 6000,
      decodedHeight: 4000,
      embeddedExifTag: 1,
      photoExifOrientation: 6,
      isBakedThumb: false,
      fromImageRequested: true,
    }),
    90
  );

  // Baked upright thumbnail -> never rotate again
  assert.equal(
    resolveRemainingExifRotation({
      decodedWidth: 280,
      decodedHeight: 420,
      embeddedExifTag: 1,
      photoExifOrientation: 6,
      isBakedThumb: true,
      fromImageRequested: true,
    }),
    0
  );

  // Embedded EXIF 8 stayed landscape -> 270 deg
  assert.equal(
    resolveRemainingExifRotation({
      decodedWidth: 6000,
      decodedHeight: 4000,
      embeddedExifTag: 8,
      photoExifOrientation: 8,
      isBakedThumb: false,
      fromImageRequested: true,
    }),
    270
  );
});

test('Phase 5: readJpegExifOrientationTag handles standalone markers, endianness, and shadowed orientation=1 APP1 segments', async () => {
  const { readJpegExifOrientationTag } = await import('./imageBaking');

  const makeApp1 = (orientation: number, bigEndian: boolean): Uint8Array => {
    const buf = new Uint8Array(36);
    const view = new DataView(buf.buffer);
    buf[0] = 0xff;
    buf[1] = 0xe1;
    view.setUint16(2, 34, false);
    // "Exif\0\0"
    buf.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 4);
    if (bigEndian) {
      buf[10] = 0x4d;
      buf[11] = 0x4d;
      view.setUint16(12, 42, false);
      view.setUint32(14, 8, false);
      view.setUint16(18, 1, false);
      view.setUint16(20, 0x0112, false);
      view.setUint16(22, 3, false);
      view.setUint32(24, 1, false);
      view.setUint16(28, orientation, false);
    } else {
      buf[10] = 0x49;
      buf[11] = 0x49;
      view.setUint16(12, 42, true);
      view.setUint32(14, 8, true);
      view.setUint16(18, 1, true);
      view.setUint16(20, 0x0112, true);
      view.setUint16(22, 3, true);
      view.setUint32(24, 1, true);
      view.setUint16(28, orientation, true);
    }
    return buf;
  };

  // SOI + standalone RST0 (0xFF 0xD0) + big-endian APP1 orientation=8 + SOS
  const beJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd0, ...makeApp1(8, true), 0xff, 0xda]);
  assert.equal(readJpegExifOrientationTag(beJpeg), 8);

  // SOI + APP1(orientation=1) + APP1(orientation=6) + SOS -> picks non-1 tag 6
  const shadowedJpeg = new Uint8Array([
    0xff,
    0xd8,
    ...makeApp1(1, false),
    ...makeApp1(6, false),
    0xff,
    0xda,
  ]);
  assert.equal(readJpegExifOrientationTag(shadowedJpeg), 6);
});

test('Phase 5: resolveEffectiveExifTagForDecodedBitmap and exifOrientationTagToTransform handle all portrait/mirror cases safely', async () => {
  const { resolveEffectiveExifTagForDecodedBitmap, exifOrientationTagToTransform } = await import(
    './contactSheetRenderer'
  );

  // Raw unrotated landscape bitmap with embedded tag 6 -> apply 6 (90 deg CW)
  assert.equal(
    resolveEffectiveExifTagForDecodedBitmap({
      decodedWidth: 6000,
      decodedHeight: 4000,
      embeddedExifTag: 6,
      photoExifOrientation: 6,
      isBakedThumb: false,
      decodedWithNoneOption: true,
    }),
    6
  );

  // Already-portrait bitmap (e.g., legacy decoder ignored imageOrientation:'none') -> 1 (no double-rotate)
  assert.equal(
    resolveEffectiveExifTagForDecodedBitmap({
      decodedWidth: 4000,
      decodedHeight: 6000,
      embeddedExifTag: 6,
      photoExifOrientation: 6,
      isBakedThumb: false,
      decodedWithNoneOption: true,
    }),
    1
  );

  // Baked thumb with EXIF=1 and photoExifOrientation=6 -> 1 (never double-rotate baked thumb)
  assert.equal(
    resolveEffectiveExifTagForDecodedBitmap({
      decodedWidth: 280,
      decodedHeight: 420,
      embeddedExifTag: 1,
      photoExifOrientation: 6,
      isBakedThumb: true,
      decodedWithNoneOption: true,
    }),
    1
  );

  // Unbaked landscape blob with stripped EXIF=1 and photoExifOrientation=8 -> 8 (270 deg CW)
  assert.equal(
    resolveEffectiveExifTagForDecodedBitmap({
      decodedWidth: 6000,
      decodedHeight: 4000,
      embeddedExifTag: 1,
      photoExifOrientation: 8,
      isBakedThumb: false,
      decodedWithNoneOption: true,
    }),
    8
  );

  assert.deepEqual(exifOrientationTagToTransform(5), {
    tag: 5,
    rotateDeg: 90,
    flipX: true,
    flipY: false,
    swapAxes: true,
  });
  assert.deepEqual(exifOrientationTagToTransform(7), {
    tag: 7,
    rotateDeg: 270,
    flipX: true,
    flipY: false,
    swapAxes: true,
  });
});

