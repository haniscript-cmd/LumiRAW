import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PhotoAsset } from '../types/studio';
import {
  buildDateHierarchyCounts,
  formatDateFilterLabel,
  matchesDateFilter,
} from './exifAndRating';
import { extractDateAndHourSearchTokens, matchesPhotoSmartSearch, parseSmartSearchQuery } from './smartSearch';
import { computeFilteredPhotos } from './cullingLogic';
import { computeIncrementalResyncDiff } from './projectSources';
import {
  isLegacyDuplicateFullBlob,
  shouldRejectSmallFullResCandidate,
} from './contactSheetRenderer';

function makePhoto(overrides: Partial<PhotoAsset> & { id: string }): PhotoAsset {
  return {
    basename: overrides.id,
    displayFilename: `${overrides.id}.NEF`,
    format: 'RAW',
    fileSize: 10_000_000,
    lastModified: Date.UTC(2025, 4, 10, 12, 0, 0),
    categoryIds: [],
    rating: 0,
    rotation: 0,
    rejected: false,
    thumbnailUrl: '',
    exif: {
      camera: 'Nikon Z8',
      lens: '50mm f/1.8',
      focalLength: '50mm',
      aperture: 'f/2.8',
      shutterSpeed: '1/250s',
      iso: 200,
      dimensions: '6000x4000',
    },
    ...overrides,
  };
}

describe('Date hierarchy & hour-range filtering', () => {
  const photos: PhotoAsset[] = [
    makePhoto({
      id: 'p1',
      exifDateTimeOriginal: '2025:05:10 08:15:00',
      displayFilename: 'DSC_0001.NEF',
    }),
    makePhoto({
      id: 'p2',
      exifDateTimeOriginal: '2025:05:10 18:45:00',
      displayFilename: 'DSC_0002.NEF',
    }),
    makePhoto({
      id: 'p3',
      exifDateTimeOriginal: '2025:06:02 10:00:00',
      displayFilename: 'DSC_0003.NEF',
    }),
    makePhoto({
      id: 'p4',
      exifDateTimeOriginal: '2024:12:25 22:10:00',
      displayFilename: 'DSC_0004.NEF',
    }),
    makePhoto({
      id: 'p5',
      exifDateTimeOriginal: '2025:05:10 09:00:00',
      rejected: true,
      displayFilename: 'DSC_0005.NEF',
    }),
  ];

  it('builds Year -> Month -> Day counts excluding rejected photos and empty buckets', () => {
    const hierarchy = buildDateHierarchyCounts(photos);
    assert.equal(hierarchy.totalWithDate, 4);
    assert.deepEqual(
      hierarchy.years.map((y) => [y.year, y.count]),
      [
        ['2025', 3],
        ['2024', 1],
      ]
    );
    const y2025 = hierarchy.years[0];
    assert.deepEqual(
      y2025.months.map((m) => [m.month, m.count]),
      [
        ['06', 1],
        ['05', 2],
      ]
    );
    const may10 = y2025.months[1].days[0];
    assert.equal(may10.dateKey, '2025-05-10');
    assert.equal(may10.count, 2);
    assert.deepEqual(may10.hours, { 8: 1, 18: 1 });
  });

  it('matches DateFilter and formats readable labels', () => {
    assert.equal(matchesDateFilter(photos[0], { year: '2025', month: '05', day: '10' }), true);
    assert.equal(matchesDateFilter(photos[0], { year: '2025', month: '05', day: '10', hourStart: 6, hourEnd: 12 }), true);
    assert.equal(matchesDateFilter(photos[1], { year: '2025', month: '05', day: '10', hourStart: 6, hourEnd: 12 }), false);
    assert.equal(formatDateFilterLabel({ year: '2025' }), '2025');
    assert.equal(formatDateFilterLabel({ year: '2025', month: '05' }), 'May 2025');
    assert.equal(formatDateFilterLabel({ year: '2025', month: '05', day: '10', hourStart: 8, hourEnd: 18 }), '2025-05-10 · 08–18h');
    assert.equal(formatDateFilterLabel({ year: '2025', month: '05', day: '10', hourStart: 8, hourEnd: 8 }), '2025-05-10 · 08:00');
  });

  it('extracts date:/hour: smart search tokens and applies them in computeFilteredPhotos', () => {
    const ext = extractDateAndHourSearchTokens('date:2025-05-10 hour:07-11 DSC');
    assert.deepEqual(ext.dateFilter, { year: '2025', month: '05', day: '10', hourStart: 7, hourEnd: 11 });
    assert.equal(ext.remainingQuery, 'DSC');

    const parsed = parseSmartSearchQuery('date:2025-05-10 hour:17-20');
    assert.equal(matchesPhotoSmartSearch(photos[0], parsed), false);
    assert.equal(matchesPhotoSmartSearch(photos[1], parsed), true);

    const viaArg = computeFilteredPhotos(photos, 'all', [], 'ALL', '', [], null, null, {
      year: '2025',
      month: '05',
      day: '10',
      hourStart: 17,
      hourEnd: 20,
    });
    assert.deepEqual(viaArg.map((p) => p.id), ['p2']);

    const viaSearch = computeFilteredPhotos(photos, 'all', [], 'ALL', 'date:2025-05-10 hour:07-09');
    assert.deepEqual(viaSearch.map((p) => p.id), ['p1']);
  });

  it('ignores non-matching legacy filterMode values gracefully', () => {
    const result = computeFilteredPhotos(photos, 'all', [], 'ALL', '');
    // All non-rejected photos remain visible
    assert.equal(result.length, 4);
  });
});

describe('computeIncrementalResyncDiff path-independent preview carry-over', () => {
  it('carries over cached thumbnailUrl and emits reboundCacheMappings when a photo moves', () => {
    const existing = [
      makePhoto({
        id: 'old-1',
        basename: 'DSC_7777',
        displayFilename: 'DSC_7777.NEF',
        filePath: 'D:/Shoot/Day1/DSC_7777.NEF',
        nefPath: 'D:/Shoot/Day1/DSC_7777.NEF',
        relativePath: 'Day1/DSC_7777.NEF',
        sourceId: 'src-1',
        fileSize: 24_500_000,
        lastModified: 1700000000000,
        fileFingerprint: 'fp-7777',
        thumbnailUrl: 'lumi-media://local/thumb?path=D%3A%2FShoot%2FDay1%2FDSC_7777.NEF&fp=fp-7777',
        fullResUrl: 'blob:existing-full',
        width: 6000,
        height: 4000,
        categoryIds: ['cat-portrait'],
        rating: 4,
      }),
    ];

    const incoming = [
      makePhoto({
        id: 'new-1',
        basename: 'DSC_7777',
        displayFilename: 'DSC_7777.NEF',
        filePath: 'D:/Shoot/Selects/DSC_7777.NEF',
        nefPath: 'D:/Shoot/Selects/DSC_7777.NEF',
        relativePath: 'Selects/DSC_7777.NEF',
        fileSize: 24_500_000,
        lastModified: 1700000000000,
        fileFingerprint: 'fp-7777',
      }),
    ];

    const diff = computeIncrementalResyncDiff(existing, incoming, 'src-1', 'Shoot', {
      rootDiskPath: 'D:/Shoot',
      pruneMissingInSource: true,
    });

    assert.equal(diff.newlyAdded.length, 1);
    const moved = diff.newlyAdded[0];
    assert.equal(moved.thumbnailUrl, existing[0].thumbnailUrl);
    assert.equal(moved.width, 6000);
    assert.equal(moved.height, 4000);
    assert.deepEqual(moved.categoryIds, ['cat-portrait']);
    assert.equal(moved.rating, 4);
    assert.ok(diff.reboundCacheMappings.length >= 1);
    assert.equal(diff.reboundCacheMappings[0].fileFingerprint, 'fp-7777');
    assert.equal(diff.reboundCacheMappings[0].newPath, 'D:/Shoot/Selects/DSC_7777.NEF');
  });
});

describe('Contact Sheet full-res thumbnail poisoning guards', () => {
  it('flags legacy duplicate fullBlob referencing or matching thumbBlob size on disk-backed photos', () => {
    const thumb = new Blob([new Uint8Array(1234)], { type: 'image/jpeg' });
    const sameSizeCopy = new Blob([new Uint8Array(1234)], { type: 'image/jpeg' });
    const realFull = new Blob([new Uint8Array(50_000)], { type: 'image/jpeg' });

    const sameRef = makePhoto({
      id: 'cs-1',
      filePath: 'I:/RAW/DSC_0760.NEF',
      thumbBlob: thumb,
      fullBlob: thumb,
    });
    assert.equal(isLegacyDuplicateFullBlob(sameRef), true);

    const sameBytesCopy = makePhoto({
      id: 'cs-2',
      filePath: 'I:/RAW/DSC_0761.NEF',
      thumbBlob: thumb,
      fullBlob: sameSizeCopy,
    });
    assert.equal(isLegacyDuplicateFullBlob(sameBytesCopy), true);

    const distinctReal = makePhoto({
      id: 'cs-3',
      filePath: 'I:/RAW/DSC_0762.NEF',
      thumbBlob: thumb,
      fullBlob: realFull,
    });
    assert.equal(isLegacyDuplicateFullBlob(distinctReal), false);
  });

  it('rejects <=520px decoded candidates on non-sample disk-backed photos', () => {
    const diskPhoto = makePhoto({
      id: 'cs-4',
      filePath: 'I:/RAW/DSC_0760.NEF',
    });
    assert.equal(shouldRejectSmallFullResCandidate(420, 280, diskPhoto), true);
    assert.equal(shouldRejectSmallFullResCandidate(280, 420, diskPhoto), true);
    assert.equal(shouldRejectSmallFullResCandidate(1400, 933, diskPhoto), false);
    assert.equal(shouldRejectSmallFullResCandidate(6016, 4016, diskPhoto), false);

    const samplePhoto = makePhoto({
      id: 'sample-1',
      isSample: true,
      filePath: 'I:/RAW/SAMPLE.NEF',
    });
    assert.equal(shouldRejectSmallFullResCandidate(420, 280, samplePhoto), false);
  });
});
