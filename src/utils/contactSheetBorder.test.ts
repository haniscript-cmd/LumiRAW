import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSheetCellRects,
  DEFAULT_CONTACT_SHEET_BORDER,
  resolveBorderCornerRadiusPx,
  resolveBorderGapPx,
} from './contactSheetRenderer';
import { buildContactSheetPages } from './cullingLogic';
import { AspectRatioPreset, Category, GridPreset, PhotoAsset } from '../types/studio';

const GRID_2X2: GridPreset = {
  id: '2x2',
  label: '2×2',
  cols: 2,
  rows: 2,
  perSheet: 4,
};

const GRID_3X2: GridPreset = {
  id: '3x2',
  label: '3×2',
  cols: 3,
  rows: 2,
  perSheet: 5,
};

test('resolveBorderGapPx returns 0 when disabled or zero thickness and scales proportionally', () => {
  assert.equal(resolveBorderGapPx(1080, 1080, undefined), 0);
  assert.equal(
    resolveBorderGapPx(1080, 1080, { ...DEFAULT_CONTACT_SHEET_BORDER, enabled: false, thickness: 12 }),
    0
  );
  assert.equal(
    resolveBorderGapPx(1080, 1080, { ...DEFAULT_CONTACT_SHEET_BORDER, enabled: true, thickness: 0 }),
    0
  );
  assert.equal(
    resolveBorderGapPx(1080, 1350, { ...DEFAULT_CONTACT_SHEET_BORDER, enabled: true, thickness: 10 }),
    10
  );
  assert.equal(
    resolveBorderGapPx(2160, 2700, { ...DEFAULT_CONTACT_SHEET_BORDER, enabled: true, thickness: 10 }),
    20
  );
  assert.equal(
    resolveBorderGapPx(540, 675, { ...DEFAULT_CONTACT_SHEET_BORDER, enabled: true, thickness: 10 }),
    5
  );
});

test('resolveBorderCornerRadiusPx scales proportionally and returns 0 when disabled or zero', () => {
  assert.equal(resolveBorderCornerRadiusPx(1080, 1080, undefined), 0);
  assert.equal(
    resolveBorderCornerRadiusPx(1080, 1080, {
      ...DEFAULT_CONTACT_SHEET_BORDER,
      enabled: false,
      cornerRadius: 20,
    }),
    0
  );
  assert.equal(
    resolveBorderCornerRadiusPx(1080, 1080, {
      ...DEFAULT_CONTACT_SHEET_BORDER,
      enabled: true,
      cornerRadius: 0,
    }),
    0
  );
  assert.equal(
    resolveBorderCornerRadiusPx(1080, 1350, {
      ...DEFAULT_CONTACT_SHEET_BORDER,
      enabled: true,
      cornerRadius: 20,
    }),
    20
  );
  assert.equal(
    resolveBorderCornerRadiusPx(2160, 2700, {
      ...DEFAULT_CONTACT_SHEET_BORDER,
      enabled: true,
      cornerRadius: 20,
    }),
    40
  );
  assert.equal(
    resolveBorderCornerRadiusPx(540, 675, {
      ...DEFAULT_CONTACT_SHEET_BORDER,
      enabled: true,
      cornerRadius: 20,
    }),
    10
  );
  assert.equal(
    resolveBorderCornerRadiusPx(1080, 1080, {
      ...DEFAULT_CONTACT_SHEET_BORDER,
      enabled: true,
      cornerRadius: 120,
    }),
    64
  );
});

test('computeSheetCellRects shrinks cells proportionally for cells-only border with flush outer edges', () => {
  const rects = computeSheetCellRects(1000, 1000, GRID_2X2, false, 20, false);
  assert.equal(rects.length, 4);

  const [r0, r1, r2, r3] = rects;
  // Flush outer edges
  assert.equal(r0.cx, 0);
  assert.equal(r0.cy, 0);
  assert.equal(r1.cx + r1.cellW, 1000);
  assert.equal(r2.cy + r2.cellH, 1000);
  assert.equal(r3.cx + r3.cellW, 1000);
  assert.equal(r3.cy + r3.cellH, 1000);

  // Exact 20px non-overlaying gap between columns & rows
  assert.equal(r1.cx - (r0.cx + r0.cellW), 20);
  assert.equal(r2.cy - (r0.cy + r0.cellH), 20);
  assert.equal(r0.cellW, 490);
  assert.equal(r0.cellH, 490);
  assert.equal(r1.cellW, 490);
  assert.equal(r3.cellH, 490);
});

test('computeSheetCellRects applies exact outer margin and inner gaps when includeOuterBorder is true', () => {
  const rects = computeSheetCellRects(1000, 1000, GRID_2X2, false, 20, true);
  const [r0, r1, r2, r3] = rects;

  // 20px outer margin on all four edges
  assert.equal(r0.cx, 20);
  assert.equal(r0.cy, 20);
  assert.equal(1000 - (r1.cx + r1.cellW), 20);
  assert.equal(1000 - (r2.cy + r2.cellH), 20);
  assert.equal(1000 - (r3.cx + r3.cellW), 20);
  assert.equal(1000 - (r3.cy + r3.cellH), 20);

  // Exact 20px gap between adjacent cells
  assert.equal(r1.cx - (r0.cx + r0.cellW), 20);
  assert.equal(r2.cy - (r0.cy + r0.cellH), 20);

  // (1000 - 20*3) / 2 = 470
  assert.equal(r0.cellW, 470);
  assert.equal(r0.cellH, 470);
});

test('computeSheetCellRects autoPackRows preserves exact gaps and outer borders', () => {
  const rects = computeSheetCellRects(1000, 1000, GRID_3X2, true, 16, true);
  assert.equal(rects.length, 5);

  const row0 = rects.filter((r) => r.row === 0);
  const row1 = rects.filter((r) => r.row === 1);
  assert.equal(row0.length, 3);
  assert.equal(row1.length, 2);

  // Outer edges = 16
  assert.equal(row0[0].cx, 16);
  assert.equal(row0[0].cy, 16);
  assert.equal(1000 - (row0[2].cx + row0[2].cellW), 16);
  assert.equal(row1[0].cx, 16);
  assert.equal(1000 - (row1[1].cx + row1[1].cellW), 16);
  assert.equal(1000 - (row1[0].cy + row1[0].cellH), 16);

  // Inner gaps = 16
  assert.equal(row0[1].cx - (row0[0].cx + row0[0].cellW), 16);
  assert.equal(row0[2].cx - (row0[1].cx + row0[1].cellW), 16);
  assert.equal(row1[1].cx - (row1[0].cx + row1[0].cellW), 16);
  assert.equal(row1[0].cy - (row0[0].cy + row0[0].cellH), 16);
});

test('buildContactSheetPages threads per-slide borderConfig and customAspect independently', () => {
  const cat: Category = { id: 'cat1', name: 'Set', color: '#ffffff', createdAt: 0 };
  const mkPhoto = (id: string): PhotoAsset =>
    ({
      id,
      basename: id,
      displayFilename: `${id}.JPG`,
      rawPath: '',
      jpgPath: '',
      thumbnailUrl: '',
      fullUrl: '',
      categoryIds: ['cat1'],
      rating: 0,
      rejected: false,
      rotation: 0,
      hasRaw: false,
      hasJpg: true,
    }) as unknown as PhotoAsset;
  const photos = [mkPhoto('p1'), mkPhoto('p2'), mkPhoto('p3'), mkPhoto('p4'), mkPhoto('p5')];
  const customAspect: AspectRatioPreset = {
    id: '16:9',
    label: '16:9',
    subtitle: 'Widescreen',
    width: 1920,
    height: 1080,
  };
  const perSlideBorder = {
    enabled: true,
    thickness: 24,
    color: '#FFFFFF',
    scope: 'all' as const,
    cornerRadius: 18,
  };
  const pages = buildContactSheetPages(photos, [cat], ['cat1'], GRID_2X2, false, {
    applyLayoutGlobally: true,
    applyAspectGlobally: true,
    applyGridGlobally: true,
    slideOverrides: {
      cat1_sheet_1: {
        layoutMode: 'justified',
        aspectPreset: customAspect,
        customAspect: true,
        borderConfig: perSlideBorder,
      },
    },
  });
  assert.equal(pages.length, 2);
  assert.equal(pages[0].customAspect, true);
  assert.equal(pages[0].aspectPreset?.id, '16:9');
  assert.deepEqual(pages[0].borderConfig, perSlideBorder);
  assert.equal(pages[1].borderConfig, undefined);
  assert.equal(pages[1].customAspect, undefined);
});
