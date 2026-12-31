/**
 * electron-builder afterPack hook:
 * 1. Ensures only `en-US.pak` remains inside Chromium `locales/` (~30–35 MB saved).
 * 2. Strips any non-win32-x64 `@img/sharp-*` prebuilds if `sharp` is ever installed.
 */
const fs = require('node:fs');
const path = require('node:path');

const KEEP_LOCALES = new Set(['en-US.pak']);

function getDirSize(dirPath) {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += getDirSize(full);
      } else {
        total += fs.statSync(full).size;
      }
    }
  } catch {
    // ignore missing or unreadable paths
  }
  return total;
}

exports.default = async function afterPack(context) {
  const appOutDir = context && context.appOutDir;
  if (!appOutDir || !fs.existsSync(appOutDir)) return;

  // 1. Prune unused Chromium locale .pak files
  const localesDir = path.join(appOutDir, 'locales');
  if (fs.existsSync(localesDir)) {
    let removedCount = 0;
    let removedBytes = 0;
    for (const file of fs.readdirSync(localesDir)) {
      if (!file.endsWith('.pak') || KEEP_LOCALES.has(file)) continue;
      const fullPath = path.join(localesDir, file);
      try {
        removedBytes += fs.statSync(fullPath).size;
        fs.unlinkSync(fullPath);
        removedCount += 1;
      } catch {
        // non-fatal
      }
    }
    if (removedCount > 0) {
      const mb = (removedBytes / (1024 * 1024)).toFixed(1);
      console.log(`[afterPack] Removed ${removedCount} unused Chromium locales (${mb} MB saved)`);
    }
  }

  // 2. Defensive strip of non-win32-x64 sharp prebuilds when building Windows x64
  if (context.electronPlatformName === 'win32') {
    const imgDir = path.join(appOutDir, 'resources', 'app.asar.unpacked', 'node_modules', '@img');
    if (fs.existsSync(imgDir)) {
      for (const entry of fs.readdirSync(imgDir)) {
        const keep =
          entry === 'sharp-win32-x64' || entry === 'sharp-libvips-win32-x64';
        if (keep) continue;
        if (!entry.startsWith('sharp-')) continue;
        const full = path.join(imgDir, entry);
        try {
          const bytes = getDirSize(full);
          fs.rmSync(full, { recursive: true, force: true });
          const mb = (bytes / (1024 * 1024)).toFixed(1);
          console.log(`[afterPack] Removed unused sharp prebuild ${entry} (${mb} MB saved)`);
        } catch {
          // non-fatal
        }
      }
    }
  }
};
