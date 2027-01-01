import type { HelpLanguage, WorkspaceId } from '../types/studio';

/**
 * Rich inline text segment for bilingual quick-help content.
 * - `key` renders inside a `<kbd dir="ltr">` shortcut pill
 * - `code` renders inside an inline LTR UI-label/token pill
 * - `bold` renders emphasized prose (inline, preserving parent dir)
 * - `string` renders natural body prose
 */
export type HelpSegment =
  | string
  | { kind: 'key'; label: string }
  | { kind: 'code'; label: string }
  | { kind: 'bold'; label: string };

export interface HelpBullet {
  segments: HelpSegment[];
  subItems?: HelpSegment[][];
}

export interface HelpSection {
  id: string;
  title: string;
  items: HelpBullet[];
}

export interface TabHelpEntry {
  tabLabel: string;
  subtitle: string;
  sections: HelpSection[];
}

export const HELP_TABS: readonly WorkspaceId[] = [
  'catalog',
  'contact-sheet',
  'export-organize',
] as const;

export const k = (label: string): HelpSegment => ({ kind: 'key', label });
export const c = (label: string): HelpSegment => ({ kind: 'code', label });
export const b = (label: string): HelpSegment => ({ kind: 'bold', label });

export const HELP_UI_CHROME: Record<
  HelpLanguage,
  {
    triggerTitle: string;
    triggerAriaLabel: string;
    closeAriaLabel: string;
    tabsAriaLabel: string;
    langAriaLabel: string;
    shortcutHint: string;
  }
> = {
  en: {
    triggerTitle: 'Quick Help & Guide (?)',
    triggerAriaLabel: 'Quick Help and Guide',
    closeAriaLabel: 'Close Quick Help',
    tabsAriaLabel: 'Help guide sections',
    langAriaLabel: 'Help language',
    shortcutHint: 'Press ? or F1 anytime',
  },
  fa: {
    triggerTitle: 'راهنمای سریع و میانبرها (?)',
    triggerAriaLabel: 'راهنمای سریع و میانبرها',
    closeAriaLabel: 'بستن راهنما',
    tabsAriaLabel: 'تب‌های راهنما',
    langAriaLabel: 'زبان راهنما',
    shortcutHint: 'هر وقت خواستی ? یا F1 بزن',
  },
};

export const TAB_HELP_CONTENT: Record<WorkspaceId, Record<HelpLanguage, TabHelpEntry>> = {
  catalog: {
    en: {
      tabLabel: 'Catalog',
      subtitle: 'Organize with tags, manage folders, and cull photos fast',
      sections: [
        {
          id: 'onboarding',
          title: '1. Adding Photo Folders (Getting Started)',
          items: [
            {
              segments: [
                'When a project is empty, click the button in the center of the Grid to import your first photo folder.',
              ],
            },
            {
              segments: [
                'Anytime later, add more folders or sources to the same project using the ',
                k('+'),
                ' button in the ',
                c('Folders'),
                ' panel on the left sidebar.',
              ],
            },
          ],
        },
        {
          id: 'tagging',
          title: '2. Tagging & Organization Philosophy',
          items: [
            {
              segments: [
                'Instead of manually duplicating photos into folders, attach tags—like people, locations, or themes. Each photo can hold multiple tags at once, making Contact Sheets and auto-organized Exports take seconds.',
              ],
            },
            {
              segments: [
                'Press ',
                k('T'),
                ' to jump straight into the new tag box on the left sidebar; type a name and press ',
                k('Enter'),
                ' (pressing ',
                k('Enter'),
                ' on an empty box auto-creates sequential tags like ',
                c('Tag #1'),
                '). Press left ',
                k('Alt + Ctrl'),
                ' to create a tag and apply it to the current photo immediately.',
              ],
            },
            {
              segments: [
                'Use ',
                k('1'),
                ' through ',
                k('0'),
                ' to toggle tags directly. Hold ',
                k('Alt'),
                ' to open ',
                c('Rapid Tag'),
                ', where you can search, sweep-select multiple rows, or reorder tags by dragging their number badge (or ',
                k('Alt + Drag'),
                ').',
              ],
            },
            {
              segments: [
                'Inside ',
                c('Rapid Tag'),
                ', press ',
                k('Tab'),
                ' or ',
                k('F'),
                ' to pin the window open; ',
                k('Space'),
                ' applies tags and stays on the same photo, while ',
                k('Enter'),
                ' applies and advances to the next. Use ',
                c('Remove All'),
                ' or the right-click menu to clear every tag from a photo.',
              ],
            },
          ],
        },
        {
          id: 'folders',
          title: '3. Working with Folders',
          items: [
            {
              segments: [
                'Switch to the ',
                c('Folders'),
                ' tab in the left sidebar to browse your project’s nested folder tree.',
              ],
            },
            {
              segments: [
                'You can create ',
                b('Virtual Folders'),
                ' and drag-and-drop folders inside one another to organize your project layout—these changes stay strictly inside your project and never touch the original folders on disk.',
              ],
            },
            {
              segments: [
                'Hover any folder and click the eye icon to temporarily hide it from the Catalog, Contact Sheets, and Exports (click again to bring it back).',
              ],
            },
            {
              segments: [
                'Whenever you add or remove files on disk, click ',
                c('Resync'),
                ' to scan only what changed—it asks for confirmation before importing brand-new subfolders.',
              ],
            },
            {
              segments: [
                'Drag any folder onto another project tab in the top bar to move it straight into that project.',
              ],
            },
          ],
        },
        {
          id: 'views',
          title: '4. Views, Zoom & Comparison',
          items: [
            {
              segments: [
                'Press ',
                k('G'),
                ' for Grid (overview of all photos), ',
                k('L'),
                ' for Loupe (large single view), ',
                k('S'),
                ' for Split (filmstrip beside large preview), and ',
                k('C'),
                ' for Compare (side-by-side or overlay). Press the same key again to return to your previous mode.',
              ],
            },
            {
              segments: ['Press ', k('M'), ' to cycle Grid layouts:'],
              subItems: [
                [b('Justified (un-cropped): '), 'Packs portrait and landscape photos edge-to-edge in their true aspect ratios.'],
                [b('Grid (uniform): '), 'Displays every photo inside clean, equal-sized tiles.'],
                [b('List (details): '), 'Shows photos in rows alongside filename and file details.'],
              ],
            },
            {
              segments: [
                'Adjust column count with ',
                k('+ / -'),
                ' or ',
                k('Ctrl + Wheel'),
                '. Hold ',
                k('Z'),
                ' for a momentary 100% sharpness check under your cursor, and press ',
                k('Shift + F'),
                ' for Fullscreen. Right-click any photo or selection to use ',
                c('Edit In'),
                '—send files to Photoshop, Camera Raw Filter, or Lightroom in one batched handoff with live launch updates in hover notifications and ',
                c('Activity & Jobs'),
                '.',
              ],
            },
          ],
        },
        {
          id: 'culling',
          title: '5. Ratings, Culling, Search & Multi-Select',
          items: [
            {
              segments: [
                'Hold ',
                k('Shift'),
                ' + ',
                k('1..5'),
                ' to rate stars (',
                k('Shift + 0'),
                ' or repeating the same number clears it). ',
                k('X'),
                ' toggles Reject, ',
                k('Q / E'),
                ' rotates 90°, ',
                k('F'),
                ' toggles Auto-Advance, and ',
                k('Del'),
                ' removes (everything can be undone with ',
                k('Ctrl + Z'),
                ').',
              ],
            },
            {
              segments: [
                'Press ',
                k('Ctrl + F'),
                ' to search this project (you can even paste a list of photo numbers—a paste button appears on hover). Press ',
                k('Ctrl + K'),
                ' or ',
                k('/'),
                ' to search across all open projects.',
              ],
            },
            {
              segments: [
                'In the left tag sidebar, a plain click filters to just that tag; use ',
                k('Ctrl'),
                ' or ',
                k('Shift'),
                ' to combine multiple tags, and click empty space to clear (or use ',
                k('Ctrl + 1..9'),
                ' and ',
                k('Ctrl + 0'),
                ').',
              ],
            },
            {
              segments: [
                'Select multiple photos with ',
                k('Ctrl + Click'),
                ', ',
                k('Shift + Click'),
                ', or by dragging a box on empty space—then switch directly to Contact Sheets or Export (your selection carries over), copy with ',
                k('Ctrl + C'),
                ', or drag photos out to other apps.',
              ],
            },
            {
              segments: [
                'Press ',
                k('O / Shift + O'),
                ' to cycle or reverse sort order (right-click Camera sort for lens, ISO, shutter, and aperture). Toggle side panels with ',
                k('['),
                ' (',
                k('Ctrl + B'),
                ') and ',
                k(']'),
                ' (',
                k('Ctrl + \\'),
                ').',
              ],
            },
          ],
        },
      ],
    },
    fa: {
      tabLabel: 'کاتالوگ',
      subtitle: 'دسته‌بندی با تگ‌ها، مدیریت پوشه‌ها و گلچین سریع عکس‌ها',
      sections: [
        {
          id: 'onboarding',
          title: '۱. اضافه کردن پوشه عکس‌ها (شروع کار)',
          items: [
            {
              segments: [
                'وقتی پروژه خالیه و هنوز عکسی اضافه نکردی، مستقیماً از دکمه وسط صفحه گرید می‌تونی اولین پوشه عکس‌هات رو وارد کنی.',
              ],
            },
            {
              segments: [
                'هر وقت بعداً خواستی پوشه یا منبع جدیدی به همین پروژه اضافه کنی، از علامت ',
                k('+'),
                ' در بخش ',
                c('Folders'),
                ' (ستون سمت چپ) استفاده کن.',
              ],
            },
          ],
        },
        {
          id: 'tagging',
          title: '۲. فلسفه تگ‌گذاری و دسته‌بندی',
          items: [
            {
              segments: [
                'به‌جای اینکه عکس‌ها رو دستی کپی و پوشه‌بندی کنی، به هر عکس برچسب (تگ) بزن—مثلاً اسم آدم‌ها، لوکیشن یا موضوع عکاسی. هر عکس می‌تونه هم‌زمان چند تگ داشته باشه، و بعداً با همین تگ‌ها در چند ثانیه کانتکت‌شیت می‌سازی یا خودکار پوشه‌بندی و اکسپورت می‌گیری.',
              ],
            },
            {
              segments: [
                'با کلید ',
                k('T'),
                ' سریع می‌ری توی کادر ساخت تگ در ستون سمت چپ؛ اسم رو بنویس و ',
                k('Enter'),
                ' بزن (اگه خالی ',
                k('Enter'),
                ' بزنی، خودش تگ‌های پشت‌سرهم مثل ',
                c('Tag #1'),
                ' می‌سازه). با ',
                k('Alt + Ctrl'),
                ' چپ هم می‌تونی تگ جدید بسازی و همون لحظه روی عکس فعلی بزنی.',
              ],
            },
            {
              segments: [
                'با کلیدهای ',
                k('1'),
                ' تا ',
                k('0'),
                ' مستقیم به عکس‌ها تگ بزن. اگه ',
                k('Alt'),
                ' رو نگه داری، پنجره تگ‌گذاری سریع (',
                c('Rapid Tag'),
                ') باز می‌شه که می‌تونی توش سرچ کنی، با کشیدن ماوس روی ردیف‌ها چند تگ رو یک‌جا انتخاب کنی، یا با کشیدن عدد کنار هر تگ (یا ',
                k('Alt + Drag'),
                ') ترتیبشون رو عوض کنی.',
              ],
            },
            {
              segments: [
                'توی پنجره تگ‌گذاری سریع با ',
                k('Tab'),
                ' یا ',
                k('F'),
                ' پنجره رو ثابت (پین) کن؛ ',
                k('Space'),
                ' تگ‌ها رو اعمال می‌کنه و روی همین عکس می‌مونه، و ',
                k('Enter'),
                ' اعمال می‌کنه و می‌ره عکس بعدی. برای پاک کردن همه تگ‌های یک عکس هم از دکمه ',
                c('Remove All'),
                ' یا راست‌کلیک استفاده کن.',
              ],
            },
          ],
        },
        {
          id: 'folders',
          title: '۳. کار با پوشه‌ها (Folders)',
          items: [
            {
              segments: [
                'از تب ',
                c('Folders'),
                ' در ستون سمت چپ، ساختار درختی پوشه‌های پروژه‌ات رو می‌بینی.',
              ],
            },
            {
              segments: [
                'می‌تونی اینجا ',
                b('پوشه مجازی'),
                ' بسازی و با درگ کردن، پوشه‌ها رو داخل همدیگه بندازی و چیدمان دلخواهت رو بسازی—این جابه‌جایی‌ها فقط توی فضای پروژه انجام می‌شن و هیچ تغییری روی پوشه‌های اصلی هاردت نمی‌دن.',
              ],
            },
            {
              segments: [
                'اگه ماوس رو روی هر پوشه ببری و روی آیکون «چشم» کلیک کنی، اون پوشه موقتاً از نمایش، کانتکت‌شیت و اکسپورت کنار گذاشته می‌شه (با کلیک دوباره برمی‌گرده).',
              ],
            },
            {
              segments: [
                'هر وقت توی ویندوز فایلی به پوشه اضافه یا کم کردی، دکمه همگام‌سازی (',
                c('Resync'),
                ') فقط تغییرات جدید رو بررسی می‌کنه و قبل از اضافه کردن پوشه‌های تازه ازت تأیید می‌گیره.',
              ],
            },
            {
              segments: [
                'می‌تونی پوشه‌ها رو بگیری و بندازی روی تب پروژه‌های دیگه در نوار بالا تا به اون پروژه منتقل بشن.',
              ],
            },
          ],
        },
        {
          id: 'views',
          title: '۴. نماهای نمایش، زوم و مقایسه',
          items: [
            {
              segments: [
                'با کلید ',
                k('G'),
                ' نمای شبکه‌ای (دیدن هم‌زمان عکس‌ها)، با ',
                k('L'),
                ' نمای تکی و بزرگ، با ',
                k('S'),
                ' نمای دوتایی (لیست عکس‌ها کنار تصویر بزرگ) و با ',
                k('C'),
                ' نمای مقایسه (دیدن چند عکس کنار هم یا روی هم) باز می‌شه. زدن دوباره هر کلید، برت می‌گردونه به حالت قبلی.',
              ],
            },
            {
              segments: ['کلید ', k('M'), ' چیدمان عکس‌ها در نمای شبکه‌ای رو عوض می‌کنه:'],
              subItems: [
                [b('Justified (هم‌تراز بدون برش): '), 'عکس‌های عمودی و افقی رو با نسبت واقعی خودشون و بدون برش کنار هم می‌چینه.'],
                [b('Grid (شبکه منظم): '), 'همه عکس‌ها رو توی کادرهای هم‌اندازه نمایش می‌ده.'],
                [b('List (فهرست): '), 'عکس‌ها رو ردیفی همراه با مشخصات فایل نشون می‌ده.'],
              ],
            },
            {
              segments: [
                'تعداد ستون‌ها رو با ',
                k('+ / -'),
                ' یا ',
                k('Ctrl + Wheel'),
                ' تنظیم کن. برای چک کردن فوکوس، ',
                k('Z'),
                ' رو نگه دار تا عکس موقتاً ۱۰۰٪ روی مکان ماوس زوم بشه، و با ',
                k('Shift + F'),
                ' تمام‌صفحه شو. با راست‌کلیک روی یک عکس یا چند عکس انتخاب‌شده، از گزینه ',
                c('Edit In'),
                ' فایل‌ها رو یک‌جا به Photoshop، Camera Raw Filter یا Lightroom بفرست—وضعیت ارسال هم توی اعلان‌های شناور و بخش ',
                c('Activity & Jobs'),
                ' نشون داده می‌شه.',
              ],
            },
          ],
        },
        {
          id: 'culling',
          title: '۵. امتیاز، گلچین، جستجو و انتخاب چندتایی',
          items: [
            {
              segments: [
                'با نگه داشتن ',
                k('Shift'),
                ' و زدن اعداد ',
                k('1..5'),
                ' به عکس‌ها امتیاز بده (',
                k('Shift + 0'),
                ' یا تکرار همون عدد امتیاز رو پاک می‌کنه). کلید ',
                k('X'),
                ' عکس رو رد (ریجکت) می‌کنه، ',
                k('Q / E'),
                ' عکس رو ۹۰ درجه می‌چرخونه، ',
                k('F'),
                ' حرکت خودکار به عکس بعدی رو روشن/خاموش می‌کنه و ',
                k('Del'),
                ' حذف می‌کنه (همه‌چیز با ',
                k('Ctrl + Z'),
                ' برمی‌گرده).',
              ],
            },
            {
              segments: [
                'با ',
                k('Ctrl + F'),
                ' توی همین پروژه بگرد (حتی می‌تونی لیست شماره عکس‌ها رو پیست کنی؛ با بردن ماوس روی کادر جستجو دکمه پیست هم ظاهر می‌شه). با ',
                k('Ctrl + K'),
                ' یا ',
                k('/'),
                ' توی همه پروژه‌های باز جستجو کن.',
              ],
            },
            {
              segments: [
                'توی ستون تگ‌های سمت چپ، کلیک ساده فقط همون تگ رو فیلتر می‌کنه؛ برای انتخاب هم‌زمان چند تگ از ',
                k('Ctrl'),
                ' یا ',
                k('Shift'),
                ' استفاده کن، و با کلیک روی فضای خالی هم فیلترها پاک می‌شن (یا سریع با ',
                k('Ctrl + 1..9'),
                ' و پاک‌سازی با ',
                k('Ctrl + 0'),
                ').',
              ],
            },
            {
              segments: [
                'با ',
                k('Ctrl + Click'),
                '، ',
                k('Shift + Click'),
                ' یا کشیدن کادر انتخاب روی فضای خالی چند عکس انتخاب کن؛ بعدش کافیه مستقیم بری به تب کانتکت‌شیت یا اکسپورت (خودش انتخاب‌هات رو می‌شناسه) یا با ',
                k('Ctrl + C'),
                ' کپی کنی و بکشیشون بیرون برنامه.',
              ],
            },
            {
              segments: [
                'با ',
                k('O / Shift + O'),
                ' ترتیب نمایش رو عوض و برعکس کن (روی مرتب‌سازی دوربین کلیک راست کن تا بر اساس لنز، ISO، شاتر و دیافراگم مرتب بشه). پنل‌های کنار هم با ',
                k('['),
                ' (',
                k('Ctrl + B'),
                ') و ',
                k(']'),
                ' (',
                k('Ctrl + \\'),
                ') جمع یا باز می‌شن.',
              ],
            },
          ],
        },
      ],
    },
  },
  'contact-sheet': {
    en: {
      tabLabel: 'Contact Sheets',
      subtitle: 'Build client proof sheets with borders, watermarks, and fast export',
      sections: [
        {
          id: 'scope',
          title: '1. Choosing Photos (Scope)',
          items: [
            {
              segments: [
                c('Rules'),
                ': Splits photos by tag, camera, or rating so you can generate separate sheets for each group.',
              ],
            },
            {
              segments: [
                c('Folder'),
                ': Shows only folders containing photos so you can build sheets from the folders you pick.',
              ],
            },
            {
              segments: [
                c('All'),
                ': Pulls every active photo in the project into one set of sheets.',
              ],
            },
            {
              segments: [
                c('Selected'),
                ': Appears automatically when you select photos in the Catalog (or drag them onto this tab); click ',
                c('Clear Selected'),
                ' anytime to reset.',
              ],
            },
          ],
        },
        {
          id: 'layouts',
          title: '2. Layout Modes',
          items: [
            {
              segments: [
                b('Matrix: '),
                'Fixed rows and columns (like 3×3 or 4×4) where every photo sits in an equal-sized cell.',
              ],
            },
            {
              segments: [
                b('Smart Grid: '),
                'Set the maximum photos per sheet (default 6) and let the app pick the cleanest grid for each page.',
              ],
            },
            {
              segments: [
                b('Justified: '),
                'Packs portrait and landscape photos edge-to-edge without cropping, with optional min/max photos per sheet.',
              ],
            },
            {
              segments: [
                'Aspect ratio and layout can be tuned per slide or pushed everywhere with ',
                c('Apply globally'),
                ' / ',
                c('Apply to all slides'),
                '. Use ',
                c('Cell Fit Mode'),
                ' to choose between filling the cell (',
                c('Fit'),
                ') or showing the whole frame uncropped (',
                c('Contain'),
                ').',
              ],
            },
          ],
        },
        {
          id: 'styling',
          title: '3. Borders, Filenames & Watermark',
          items: [
            {
              segments: [
                'Open ',
                c('Border'),
                ' for real non-overlapping gaps (cells only or around the full sheet), custom color, thickness, and ',
                c('Round Edges'),
                '—for just the active slide or all slides.',
              ],
            },
            {
              segments: [
                'Toggle ',
                c('Show filename'),
                ' to stamp each photo’s name/number (blur pill or outline) so clients can easily pick their favorites.',
              ],
            },
            {
              segments: [
                'In ',
                c('Watermark'),
                ', add your name or studio signature and customize font, placement (tiled, centered on each cell, sheet center, or bottom-right), opacity, and size.',
              ],
            },
          ],
        },
        {
          id: 'controls',
          title: '4. Mouse Controls & Shortcuts',
          items: [
            {
              segments: [
                b('Click: '),
                'Select a cell (even while zoomed)  ·  ',
                k('Ctrl + Click'),
                ': Multi-select cells.',
              ],
            },
            {
              segments: [
                b('Drag (when zoomed): '),
                'Pan around the zoomed contact sheet.',
              ],
            },
            {
              segments: [
                k('Shift + Drag'),
                ': Pan and reframe the photo inside its own cell.',
              ],
            },
            {
              segments: [
                k('Alt + Drag'),
                ': Swap any two cells—hover a slide in the right sidebar to jump straight to it and drop your photo onto the exact cell you want.',
              ],
            },
            {
              segments: [
                b('Mouse Wheel: '),
                'Zoom the sheet  ·  ',
                k('Shift + Wheel'),
                ': Zoom inside the hovered cell  ·  ',
                b('Double-Click: '),
                'Reset sheet zoom or cell crop.',
              ],
            },
            {
              segments: [
                'Press ',
                k('← / →'),
                ' to switch slides, ',
                k('Q / E'),
                ' to rotate the active cell 90°, ',
                k('Del'),
                ' to remove it, and ',
                k('Ctrl + Z'),
                ' / ',
                k('Ctrl + Y'),
                ' to undo or redo.',
              ],
            },
          ],
        },
        {
          id: 'output',
          title: '5. Quality & Saving Sheets',
          items: [
            {
              segments: [
                'Choose resolution from ',
                c('480p'),
                ' up to ',
                c('8K'),
                ' under ',
                c('Output & Resolution'),
                ' and pick your destination folder (remembered automatically).',
              ],
            },
            {
              segments: [
                'Check ',
                c('Save in folder per scope'),
                ' to organize each tag or group into its own subfolder.',
              ],
            },
            {
              segments: [
                'Use the right-sidebar checkboxes (or ',
                k('Shift + Click'),
                ' / drag across them) to choose which sheets to export. Afterward, dashed cards appear for the saved folders so you can drag them directly into chat apps or file windows.',
              ],
            },
          ],
        },
      ],
    },
    fa: {
      tabLabel: 'کانتکت‌شیت',
      subtitle: 'ساخت برگه‌های چیدمان برای انتخاب مشتری، حاشیه، واترمارک و خروجی',
      sections: [
        {
          id: 'scope',
          title: '۱. انتخاب عکس‌ها (بخش Scope)',
          items: [
            {
              segments: [
                b('Rules (بر اساس قانون): '),
                'عکس‌ها رو بر اساس تگ، دوربین یا امتیاز جدا می‌کنه تا برای هر دسته برگه‌های مستقل بسازی.',
              ],
            },
            {
              segments: [
                b('Folder (بر اساس پوشه): '),
                'فقط پوشه‌هایی که عکس دارن رو نشون می‌ده تا از پوشه‌های دلخواهت برگه بسازی.',
              ],
            },
            {
              segments: [
                b('All (همه): '),
                'کل عکس‌های تاییدشده پروژه رو یک‌جا میاره.',
              ],
            },
            {
              segments: [
                b('Selected (انتخاب‌شده‌ها): '),
                'اگه توی کاتالوگ چند عکس انتخاب کرده باشی (یا بکشیشون روی این تب)، خودکار اینجا ظاهر می‌شه و هر وقت خواستی با ',
                c('Clear Selected'),
                ' پاکش می‌کنی.',
              ],
            },
          ],
        },
        {
          id: 'layouts',
          title: '۲. حالت‌های چیدمان عکس‌ها',
          items: [
            {
              segments: [
                b('Matrix (جدول ثابت): '),
                'تعداد سطر و ستون ثابت (مثل ۳×۳ یا ۴×۴) تعیین می‌کنی و همه عکس‌ها توی خانه‌های هم‌اندازه قرار می‌گیرن.',
              ],
            },
            {
              segments: [
                b('Smart Grid (چیدمان هوشمند): '),
                'حداکثر تعداد عکس در هر برگه (پیش‌فرض ۶) رو مشخص می‌کنی و برنامه خودش بهترین شبکه‌بندی رو برای هر برگه می‌چینه.',
              ],
            },
            {
              segments: [
                b('Justified (هم‌تراز بدون برش): '),
                'عکس‌های عمودی و افقی رو بدون اینکه کادرشون بریده بشه، کاملاً لبه-به-لبه کنار هم می‌چینه و می‌تونی حداقل و حداکثر تعداد عکس در هر برگه رو تعیین کنی.',
              ],
            },
            {
              segments: [
                'نسبت تصویر و چیدمان هر برگه می‌تونه جداگانه تنظیم بشه، یا با کلید اعمال سراسری (',
                c('Apply globally'),
                ' / ',
                c('Apply to all slides'),
                ') روی همه برگه‌ها اعمال بشه. توی بخش ',
                c('Cell Fit Mode'),
                ' هم مشخص کن عکس‌ها کادر رو کامل پر کنن (',
                c('Fit'),
                ') یا تمام عکس بدون برش دیده بشه (',
                c('Contain'),
                ').',
              ],
            },
          ],
        },
        {
          id: 'styling',
          title: '۳. حاشیه (Border)، نام فایل و واترمارک',
          items: [
            {
              segments: [
                'توی پنل ',
                c('Border'),
                ' می‌تونی فاصله واقعی بین عکس‌ها (فقط بین خانه‌ها یا دور تا دور کل برگه)، رنگ حاشیه، ضخامت و گردی گوشه‌ها (',
                c('Round Edges'),
                ') رو تنظیم کنی—چه فقط برای همین برگه و چه برای همه برگه‌ها.',
              ],
            },
            {
              segments: [
                'با روشن کردن ',
                c('Show filename'),
                ' شماره و اسم هر عکس روش نوشته می‌شه (با پس‌زمینه محو یا حاشیه‌دار) تا مشتری راحت عکس‌های دلخواهش رو انتخاب کنه.',
              ],
            },
            {
              segments: [
                'توی بخش ',
                c('Watermark'),
                ' اسم یا امضای خودت رو بنویس و فونت، جایگاه (تکرار روی کل برگه، وسط هر عکس، وسط صفحه یا پایین-راست)، میزان شفافیت و اندازه‌اش رو تنظیم کن.',
              ],
            },
          ],
        },
        {
          id: 'controls',
          title: '۴. کنترل‌های ماوس و میانبرها روی برگه',
          items: [
            {
              segments: [
                b('کلیک ساده: '),
                'انتخاب یک خانه (حتی وقتی زوم کردی) | ',
                k('Ctrl + Click'),
                ': انتخاب چند خانه.',
              ],
            },
            {
              segments: [
                b('درگ ساده (در حالت زوم): '),
                'جابه‌جا کردن صفحه برای دیدن بخش‌های مختلف برگه.',
              ],
            },
            {
              segments: [
                k('Shift + Drag'),
                ': جابه‌جا کردن خودِ عکس داخل کادرش برای میزان کردن کادربندی.',
              ],
            },
            {
              segments: [
                k('Alt + Drag'),
                ': عوض کردن جای دو عکس با هم؛ اگه عکس رو بکشی روی برگه‌های ستون سمت راست، خودکار می‌ره روی اون برگه تا عکس رو دقیقاً روی خانه دلخواهت بندازی.',
              ],
            },
            {
              segments: [
                b('اسکرول ماوس: '),
                'زوم روی کل برگه | ',
                k('Shift + Wheel'),
                ': زوم روی عکس داخل خانه زیر ماوس | ',
                b('دابل‌کلیک: '),
                'برگردوندن زوم و کادر به حالت اول.',
              ],
            },
            {
              segments: [
                'با ',
                k('← / →'),
                ' بین برگه‌ها جابه‌جا شو، با ',
                k('Q / E'),
                ' عکس انتخاب‌شده رو ۹۰ درجه بچرخون، با ',
                k('Del'),
                ' حذفش کن و با ',
                k('Ctrl + Z'),
                ' / ',
                k('Ctrl + Y'),
                ' تغییرات رو برگردون.',
              ],
            },
          ],
        },
        {
          id: 'output',
          title: '۵. کیفیت و خروجی گرفتن',
          items: [
            {
              segments: [
                'از بخش ',
                c('Output & Resolution'),
                ' کیفیت خروجی رو از ',
                c('480p'),
                ' تا ',
                c('8K'),
                ' تنظیم کن و پوشه مقصد رو انتخاب کن (برنامه پوشه انتخابیت رو یادش می‌مونه).',
              ],
            },
            {
              segments: [
                'اگه تیک ',
                c('Save in folder per scope'),
                ' رو بزنی، برگه‌های هر تگ یا دسته توی پوشه اختصاصی خودش ذخیره می‌شه.',
              ],
            },
            {
              segments: [
                'توی ستون سمت راست با تیک زدن (یا ',
                k('Shift + Click'),
                ' و کشیدن روی چک‌باکس‌ها) انتخاب کن کدوم برگه‌ها خروجی بگیرن. بعد از ذخیره، کارت‌های خط‌چین پوشه‌های ساخته‌شده ظاهر می‌شن که می‌تونی مستقیم بکشیشون توی تلگرام یا پوشه‌های ویندوز.',
              ],
            },
          ],
        },
      ],
    },
  },
  'export-organize': {
    en: {
      tabLabel: 'Export',
      subtitle: 'Auto-organize folders, convert to JPEG, rename, and move files',
      sections: [
        {
          id: 'source',
          title: '1. Source Photos & Output Action',
          items: [
            {
              segments: [
                'In ',
                c('Source Scope'),
                ', pick what to export: ',
                c('All'),
                ', ',
                c('Filtered'),
                ', ',
                c('Selected'),
                ' from the Catalog, or specific tags and folders—then pick a destination folder.',
              ],
            },
            {
              segments: [
                b('Copy vs Move ('),
                c('Copy'),
                b(' / '),
                c('Move'),
                b('): '),
                c('Copy'),
                ' creates fresh files in the destination while leaving originals untouched. ',
                c('Move'),
                ' relocates originals on disk and updates catalog paths—for multi-tag photos, the first copy moves and extra tag folders are safely copied so no file is ever lost.',
              ],
            },
            {
              segments: [b('Output format:')],
              subItems: [
                [c('Originals Only'), ': Copies or moves original RAW/JPEG files unchanged.'],
                [c('Convert to JPEG'), ': Fast-converts RAW files to ', c('JPEG'), ' with quality (60–100%), resize, and preserved ', c('EXIF'), ' / dates.'],
                [c('RAW + JPEG'), ': Keeps each original RAW and adds a matching ', c('JPEG'), ' (alongside or inside a ', c('/JPEG'), ' subfolder).'],
              ],
            },
          ],
        },
        {
          id: 'folders',
          title: '2. Smart Folders & Auto-Renaming',
          items: [
            {
              segments: [
                b('Flat: '),
                'Places every exported photo directly into a single folder with no subfolders.',
              ],
            },
            {
              segments: [
                b('By Category / Rules: '),
                'Click criteria—Tag, Rating, Date, Camera, Lens, or File Type—in order to build nested subfolders. For ',
                c('Untagged'),
                ' photos, choose whether to skip them or place them right in the root folder.',
              ],
            },
            {
              segments: [
                b('Mirror Project Folders: '),
                'Reproduces your project’s exact folder hierarchy at the destination.',
              ],
            },
            {
              segments: [
                'Enable pattern renaming and click tokens like ',
                c('{Tag}'),
                ', ',
                c('{Date}'),
                ', ',
                c('{Original}'),
                ', or ',
                c('{Seq:001}'),
                ' to build clean filenames with a live preview.',
              ],
            },
          ],
        },
        {
          id: 'preview',
          title: '3. Preview Tree & Background Jobs',
          items: [
            {
              segments: [
                'Before exporting, expand folders in the right-hand preview tree to double-check filenames. Click ',
                k('−'),
                ' next to any folder to skip it with one click (click ',
                k('+'),
                ' to include it again).',
              ],
            },
            {
              segments: [
                'You can freely switch tabs or projects while an export runs in the background. Track progress in ',
                c('Activity & Jobs'),
                ' (top-right icon), then open finished folders or drag their dashed cards straight out of the app.',
              ],
            },
          ],
        },
      ],
    },
    fa: {
      tabLabel: 'اکسپورت',
      subtitle: 'پوشه‌بندی خودکار، تبدیل به JPEG، تغییر نام و انتقال فایل‌ها',
      sections: [
        {
          id: 'source',
          title: '۱. انتخاب عکس‌ها و نوع عملیات',
          items: [
            {
              segments: [
                'اول توی ',
                c('Source Scope'),
                ' مشخص کن کدوم عکس‌ها خروجی بگیرن: کل پروژه (',
                c('All'),
                ')، عکس‌های فیلترشده (',
                c('Filtered'),
                ')، عکس‌های انتخاب‌شده در کاتالوگ (',
                c('Selected'),
                ')، یا تگ‌ها و پوشه‌های دلخواه، و بعد پوشه مقصد رو انتخاب کن.',
              ],
            },
            {
              segments: [
                b('کپی در برابر جابه‌جایی ('),
                c('Copy'),
                b(' / '),
                c('Move'),
                b('): '),
                'حالت ',
                c('Copy'),
                ' یک نسخه جدید در مقصد می‌سازه و به فایل‌های اصلی دست نمی‌زنه. حالت ',
                c('Move'),
                ' فایل‌های اصلی رو واقعاً روی هارد جابه‌جا می‌کنه و آدرسشون رو توی برنامه هم آپدیت می‌کنه—اما برای عکس‌هایی که چند تگ دارن، نسخه اول جابه‌جا و نسخه‌های اضافه در بقیه پوشه‌ها امن کپی می‌شن تا هیچ فایلی گم نشه.',
              ],
            },
            {
              segments: [b('نوع فایل خروجی:')],
              subItems: [
                [c('Originals Only'), ': همون فایل‌های اصلی (خام یا JPEG) بدون تغییر کپی یا جابه‌جا می‌شن.'],
                [c('Convert to JPEG'), ': فایل‌های خام رو با سرعت بالا به عکس ', c('JPEG'), ' تبدیل می‌کنه (با امکان تنظیم کیفیت از ۶۰ تا ۱۰۰٪، تغییر سایز و حفظ اطلاعات دوربین و تاریخ ', c('EXIF'), ').'],
                [c('RAW + JPEG'), ': هم فایل خام اصلی رو می‌ذاره و هم نسخه ', c('JPEG'), ' می‌سازه (کنار فایل اصلی یا داخل زیرپوشه جداگانه ', c('/JPEG'), ').'],
              ],
            },
          ],
        },
        {
          id: 'folders',
          title: '۲. پوشه‌بندی هوشمند و تغییر نام خودکار',
          items: [
            {
              segments: [
                b('Flat (یک‌جا): '),
                'همه عکس‌ها رو مستقیم توی یک پوشه می‌ریزه بدون ساخت زیرپوشه.',
              ],
            },
            {
              segments: [
                b('By Category / Rules (قانون‌مند): '),
                'به ترتیب روی معیارهایی مثل تگ، امتیاز، تاریخ، دوربین، لنز یا نوع فایل کلیک کن تا پوشه‌های تو در تو بسازه. برای عکس‌های بدون تگ (',
                c('Untagged'),
                ') هم می‌تونی انتخاب کنی که اصلاً خروجی نگیرن یا مستقیم توی پوشه اصلی ذخیره بشن.',
              ],
            },
            {
              segments: [
                b('Mirror Project Folders (آینه پوشه‌ها): '),
                'دقیقاً همون ساختار پوشه‌بندی فعلی پروژه‌ات رو در مقصد بازسازی می‌کنه.',
              ],
            },
            {
              segments: [
                'برای مرتب کردن اسم فایل‌ها، تغییر نام خودکار رو روشن کن و با کلیک روی الگوهایی مثل ',
                c('{Tag}'),
                '، ',
                c('{Date}'),
                '، ',
                c('{Original}'),
                ' یا شمارنده ',
                c('{Seq:001}'),
                '، قالب دلخواهت رو بساز و نتیجه رو زنده ببین.',
              ],
            },
          ],
        },
        {
          id: 'preview',
          title: '۳. بررسی پیش‌نمایش و مدیریت پس‌زمینه',
          items: [
            {
              segments: [
                'قبل از شروع، توی درخت پیش‌نمایش سمت راست پوشه‌ها رو باز کن تا اسم فایل‌ها رو چک کنی. کنار هر پوشه دکمه ',
                k('−'),
                ' هست که هر پوشه‌ای رو نمی‌خوای با یک کلیک از خروجی خط بزنی (با ',
                k('+'),
                ' برمی‌گرده).',
              ],
            },
            {
              segments: [
                'هنگام اکسپورت می‌تونی راحت به تب‌ها یا پروژه‌های دیگه بری و عملیات توی پس‌زمینه ادامه پیدا می‌کنه؛ وضعیتش رو از آیکون فعالیت بالا-راست (',
                c('Activity & Jobs'),
                ') ببین و بعد از اتمام، پوشه‌های ساخته‌شده رو مستقیم باز کن یا از کارت‌های خط‌چین بکش بیرون برنامه.',
              ],
            },
          ],
        },
      ],
    },
  },
};
