import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  __resetBackgroundJobsForTest,
  cancelBackgroundJob,
  clearFinishedBackgroundJobs,
  completeBackgroundJob,
  createBackgroundJob,
  dismissHoverNotification,
  failBackgroundJob,
  formatEditorLaunchToast,
  getBackgroundJobsSnapshot,
  invokeHoverNotificationAction,
  openBackgroundJobTarget,
  pushHoverNotification,
  subscribeBackgroundJobs,
  updateBackgroundJob,
  HOVER_NOTIFICATION_EXIT_MS,
} from './backgroundJobs';
import { getActiveThemeAccentHex } from './themeSystem';
import { computeOptimalRawWorkerCount } from './rawConverter';

describe('backgroundJobs store', () => {
  beforeEach(() => {
    __resetBackgroundJobsForTest();
  });

  it('tracks lifecycle from running to completed and notifies subscribers', () => {
    let calls = 0;
    const unsub = subscribeBackgroundJobs(() => calls++);

    const job = createBackgroundJob({
      kind: 'export',
      title: 'Export & Organize',
      total: 10,
      done: 0,
      targetWorkspace: 'export-organize',
    });

    assert.equal(getBackgroundJobsSnapshot().activeCount, 1);
    assert.equal(getBackgroundJobsSnapshot().runningByKind.export?.id, job.id);

    updateBackgroundJob(job.id, { done: 5, currentFile: 'DSC_0005.JPG' });
    assert.equal(getBackgroundJobsSnapshot().runningByKind.export?.done, 5);
    assert.equal(getBackgroundJobsSnapshot().runningByKind.export?.currentFile, 'DSC_0005.JPG');

    completeBackgroundJob(job.id, { writtenCount: 10, message: 'Exported 10 files' });
    const snap = getBackgroundJobsSnapshot();
    assert.equal(snap.activeCount, 0);
    assert.equal(snap.runningByKind.export, null);
    assert.equal(snap.latestByKind.export?.status, 'completed');
    assert.equal(snap.latestByKind.export?.done, 10);
    assert.ok(calls >= 3);
    unsub();
  });

  it('invokes cancel handler and preserves running jobs when clearing finished ones', () => {
    let cancelledFlag = false;
    const job1 = createBackgroundJob({
      kind: 'contact-sheet',
      title: 'Contact Sheets Export',
      total: 6,
      onCancel: () => {
        cancelledFlag = true;
      },
    });
    const job2 = createBackgroundJob({
      kind: 'raw-convert',
      title: 'RAW Convert',
      total: 4,
    });

    const didCancel = cancelBackgroundJob(job1.id);
    assert.equal(didCancel, true);
    assert.equal(cancelledFlag, true);
    assert.equal(getBackgroundJobsSnapshot().jobs.find((j) => j.id === job1.id)?.status, 'cancelled');

    clearFinishedBackgroundJobs();
    const snap = getBackgroundJobsSnapshot();
    assert.equal(snap.jobs.length, 1);
    assert.equal(snap.jobs[0].id, job2.id);
  });

  it('records failed jobs and invokes open target handler', () => {
    let opened = false;
    const job = createBackgroundJob({
      kind: 'preview-extract',
      title: 'Preview Extraction',
      total: 3,
      onOpen: () => {
        opened = true;
      },
    });

    openBackgroundJobTarget(job.id);
    assert.equal(opened, true);

    failBackgroundJob(job.id, 'Disk full');
    const latest = getBackgroundJobsSnapshot().latestByKind['preview-extract'];
    assert.equal(latest?.status, 'error');
    assert.equal(latest?.message, 'Disk full');
  });

  it('caps hover notifications at 4, dedupes by id, invokes action, and dismisses', () => {
    let actionCalls = 0;
    for (let i = 1; i <= 6; i++) {
      pushHoverNotification({
        id: `n_${i}`,
        title: `Toast ${i}`,
        durationMs: 10000,
        onAction: i === 6 ? () => actionCalls++ : undefined,
      });
    }

    const snap = getBackgroundJobsSnapshot();
    assert.equal(snap.notifications.length, 4);
    assert.equal(snap.notifications[0].id, 'n_6');

    invokeHoverNotificationAction('n_6');
    assert.equal(actionCalls, 1);

    // Dedupe replaces existing entry instead of duplicating
    pushHoverNotification({ id: 'n_6', title: 'Updated Toast 6', durationMs: 10000 });
    assert.equal(getBackgroundJobsSnapshot().notifications.length, 4);
    assert.equal(getBackgroundJobsSnapshot().notifications[0].title, 'Updated Toast 6');

    dismissHoverNotification('n_6', true);
    assert.equal(getBackgroundJobsSnapshot().notifications.length, 3);
  });

  it('transitions hover notification through exiting=true before removing for smooth exit animation', async () => {
    pushHoverNotification({
      id: 'n_exit_test',
      title: 'Export Finished',
      tone: 'success',
      durationMs: 10000,
    });
    assert.equal(getBackgroundJobsSnapshot().notifications[0].exiting, false);

    dismissHoverNotification('n_exit_test');
    const duringExit = getBackgroundJobsSnapshot().notifications;
    assert.equal(duringExit.length, 1);
    assert.equal(duringExit[0].exiting, true);

    await new Promise((resolve) => setTimeout(resolve, HOVER_NOTIFICATION_EXIT_MS + 40));
    assert.equal(getBackgroundJobsSnapshot().notifications.length, 0);
  });

  it('formats External Editor launch notifications cleanly', () => {
    assert.equal(
      formatEditorLaunchToast('Adobe Photoshop', 24, 'files'),
      'Opening 24 files in Adobe Photoshop...'
    );
    assert.equal(
      formatEditorLaunchToast('Adobe Photoshop', 1, 'files'),
      'Opening 1 file in Adobe Photoshop...'
    );
    assert.equal(
      formatEditorLaunchToast('Lightroom Classic', 2, 'folders'),
      'Opening 2 folders in Lightroom Classic...'
    );
  });
});

describe('Phase 6 theme accent & RAW worker pool sizing', () => {
  it('resolves active theme accent hex for preset and custom themes', () => {
    const custom = [
      {
        id: 'custom-coral',
        name: 'Coral',
        primaryHex: '#ff6b6b',
        secondaryHex: '#4ecdc4',
        createdAt: Date.now(),
      },
    ];
    assert.equal(getActiveThemeAccentHex('custom-coral', custom), '#4ECDC4');
    const presetHex = getActiveThemeAccentHex('dark-lime', []);
    assert.equal(presetHex, '#94BA46');
  });

  it('bounds optimal RAW worker count to [2, 4]', () => {
    assert.equal(computeOptimalRawWorkerCount(1), 2);
    assert.equal(computeOptimalRawWorkerCount(2), 2);
    assert.equal(computeOptimalRawWorkerCount(3), 2);
    assert.equal(computeOptimalRawWorkerCount(4), 3);
    assert.equal(computeOptimalRawWorkerCount(5), 4);
    assert.equal(computeOptimalRawWorkerCount(16), 4);
  });

  it('stores projectName and exportedFilePath on jobs and hover notifications', () => {
    const job = createBackgroundJob({
      kind: 'contact-sheet',
      title: 'Contact Sheet Export',
      projectName: 'Winter Shoot',
      total: 1,
      outputDir: 'C:\\Exports\\Winter',
      exportedFilePath: 'C:\\Exports\\Winter\\Sheet_01.jpg',
    });

    assert.equal(job.projectName, 'Winter Shoot');
    assert.equal(job.exportedFilePath, 'C:\\Exports\\Winter\\Sheet_01.jpg');

    completeBackgroundJob(job.id, {
      status: 'completed',
      projectName: 'Winter Shoot',
      exportedFilePath: 'C:\\Exports\\Winter\\Sheet_01.jpg',
      outputDir: 'C:\\Exports\\Winter',
    });
    const completed = getBackgroundJobsSnapshot().latestByKind['contact-sheet'];
    assert.equal(completed?.projectName, 'Winter Shoot');
    assert.equal(completed?.exportedFilePath, 'C:\\Exports\\Winter\\Sheet_01.jpg');

    const notif = pushHoverNotification({
      id: 'n_proj_file',
      title: 'Contact Sheet saved',
      projectName: 'Winter Shoot',
      outputDir: 'C:\\Exports\\Winter',
      exportedFilePath: 'C:\\Exports\\Winter\\Sheet_01.jpg',
      durationMs: 10000,
    });
    assert.equal(notif.projectName, 'Winter Shoot');
    assert.equal(notif.exportedFilePath, 'C:\\Exports\\Winter\\Sheet_01.jpg');
    assert.equal(getBackgroundJobsSnapshot().notifications[0].projectName, 'Winter Shoot');
    assert.equal(
      getBackgroundJobsSnapshot().notifications[0].exportedFilePath,
      'C:\\Exports\\Winter\\Sheet_01.jpg'
    );
  });
});
