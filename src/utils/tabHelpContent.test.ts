import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HELP_TABS,
  TAB_HELP_CONTENT,
  type HelpBullet,
  type HelpSegment,
} from './tabHelpContent';
import { DEFAULT_STUDIO_SETTINGS } from './settingsStore';

function flattenBullets(items: HelpBullet[]): string {
  const parts: string[] = [];
  for (const item of items) {
    parts.push(item.segments.map((s) => (typeof s === 'string' ? s : s.label)).join(''));
    if (item.subItems) {
      for (const sub of item.subItems) {
        parts.push(sub.map((s) => (typeof s === 'string' ? s : s.label)).join(''));
      }
    }
  }
  return parts.join('\n');
}

function collectPills(items: HelpBullet[]): Array<{ kind: 'key' | 'code'; label: string }> {
  const pills: Array<{ kind: 'key' | 'code'; label: string }> = [];
  const visit = (segs: HelpSegment[]) => {
    for (const s of segs) {
      if (typeof s !== 'string' && (s.kind === 'key' || s.kind === 'code')) {
        pills.push(s);
      }
    }
  };
  for (const item of items) {
    visit(item.segments);
    if (item.subItems) {
      for (const sub of item.subItems) visit(sub);
    }
  }
  return pills;
}

describe('tabHelpContent', () => {
  it('defaults studioSettings.helpLanguage to en', () => {
    assert.equal(DEFAULT_STUDIO_SETTINGS.helpLanguage, 'en');
  });

  it('defines expected tab labels in EN and FA for all 3 workspaces', () => {
    assert.deepEqual([...HELP_TABS], ['catalog', 'contact-sheet', 'export-organize']);
    assert.equal(TAB_HELP_CONTENT.catalog.en.tabLabel, 'Catalog');
    assert.equal(TAB_HELP_CONTENT['contact-sheet'].en.tabLabel, 'Contact Sheets');
    assert.equal(TAB_HELP_CONTENT['export-organize'].en.tabLabel, 'Export');
    assert.equal(TAB_HELP_CONTENT.catalog.fa.tabLabel, 'کاتالوگ');
    assert.equal(TAB_HELP_CONTENT['contact-sheet'].fa.tabLabel, 'کانتکت‌شیت');
    assert.equal(TAB_HELP_CONTENT['export-organize'].fa.tabLabel, 'اکسپورت');
  });

  it('provides balanced EN and FA sections, bullets, sub-items, and non-empty pills', () => {
    for (const tab of HELP_TABS) {
      const entry = TAB_HELP_CONTENT[tab];
      assert.ok(entry.en.subtitle.trim().length > 0);
      assert.ok(entry.fa.subtitle.trim().length > 0);
      assert.equal(
        entry.en.sections.length,
        entry.fa.sections.length,
        `section count mismatch for ${tab}`
      );
      for (let i = 0; i < entry.en.sections.length; i++) {
        const enSec = entry.en.sections[i];
        const faSec = entry.fa.sections[i];
        assert.equal(enSec.id, faSec.id, `section id mismatch in ${tab}[${i}]`);
        assert.ok(enSec.title.trim().length > 0);
        assert.ok(faSec.title.trim().length > 0);
        assert.equal(
          enSec.items.length,
          faSec.items.length,
          `item count mismatch in ${tab}.${enSec.id}`
        );
        for (let j = 0; j < enSec.items.length; j++) {
          assert.equal(
            enSec.items[j].subItems?.length ?? 0,
            faSec.items[j].subItems?.length ?? 0,
            `subItem count mismatch in ${tab}.${enSec.id}[${j}]`
          );
        }
        for (const pill of [...collectPills(enSec.items), ...collectPills(faSec.items)]) {
          assert.ok(pill.label.trim().length > 0, `empty pill label in ${tab}.${enSec.id}`);
        }
      }
    }
  });

  it('contains key concepts verbatim in both languages', () => {
    assert.equal(TAB_HELP_CONTENT.catalog.en.sections.length, 5);
    assert.equal(TAB_HELP_CONTENT.catalog.fa.sections.length, 5);
    assert.deepEqual(
      TAB_HELP_CONTENT.catalog.en.sections.map((s) => s.title.slice(0, 2)),
      ['1.', '2.', '3.', '4.', '5.']
    );
    assert.deepEqual(
      TAB_HELP_CONTENT.catalog.fa.sections.map((s) => s.title.slice(0, 2)),
      ['۱.', '۲.', '۳.', '۴.', '۵.']
    );

    const catEn = flattenBullets(TAB_HELP_CONTENT.catalog.en.sections.flatMap((s) => s.items));
    assert.match(catEn, /Virtual Folders/);
    assert.match(catEn, /\+/);
    assert.match(catEn, /Folders/);
    assert.match(catEn, /Edit In/);
    assert.doesNotMatch(catEn, /\bEdited\b|Before\/After|Before \/ After/);

    const catFa = flattenBullets(TAB_HELP_CONTENT.catalog.fa.sections.flatMap((s) => s.items));
    assert.match(catFa, /پوشه مجازی/);
    assert.match(catFa, /\+/);
    assert.match(catFa, /Tag #1/);
    assert.match(catFa, /Rapid Tag/);
    assert.match(catFa, /Remove All/);
    assert.match(catFa, /Resync/);
    assert.match(catFa, /Justified/);
    assert.match(catFa, /Alt \+ Ctrl/);
    assert.match(catFa, /Edit In/);
    assert.doesNotMatch(catFa, /\bEdited\b|قبل و بعد|Before\/After/);

    const csFa = flattenBullets(TAB_HELP_CONTENT['contact-sheet'].fa.sections.flatMap((s) => s.items));
    assert.match(csFa, /Matrix/);
    assert.match(csFa, /Smart Grid/);
    assert.match(csFa, /Watermark/);
    assert.match(csFa, /Round Edges/);
    assert.match(csFa, /Alt \+ Drag/);
    assert.match(csFa, /Shift \+ Drag/);
    assert.match(csFa, /Save in folder per scope/);

    const expFa = flattenBullets(TAB_HELP_CONTENT['export-organize'].fa.sections.flatMap((s) => s.items));
    assert.match(expFa, /Originals Only/);
    assert.match(expFa, /Convert to JPEG/);
    assert.match(expFa, /RAW \+ JPEG/);
    assert.match(expFa, /Mirror Project Folders/);
    assert.match(expFa, /Activity & Jobs/);
    assert.match(expFa, /\{Seq:001\}/);
  });
});
