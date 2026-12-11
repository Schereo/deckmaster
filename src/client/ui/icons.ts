/**
 * Decktron's own icon set: 24px grid, 1.75 stroke, round caps and joins.
 * Every icon inherits `currentColor`, so buttons control the tint.
 */
const PATHS = {
  x: `<path d="M6 6l12 12M18 6L6 18"/>`,
  plus: `<path d="M12 5v14M5 12h14"/>`,
  check: `<path d="M5 12.5l4.5 4.5L19 7.5"/>`,
  search: `<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>`,
  "chevron-left": `<path d="M14.5 6l-6 6 6 6"/>`,
  "chevron-right": `<path d="M9.5 6l6 6-6 6"/>`,
  "chevron-down": `<path d="M6 9.5l6 6 6-6"/>`,
  "arrow-left": `<path d="M19 12H5M11 6l-6 6 6 6"/>`,
  home: `<path d="M4 11.5l8-7 8 7"/><path d="M6.5 10v9.5h11V10"/>`,
  grid: `<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>`,
  play: `<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>`,
  pencil: `<path d="M4 20l.9-4.4L16.6 3.9a2.05 2.05 0 0 1 2.9 2.9L7.8 18.5 4 20z"/><path d="M14.3 6.2l2.9 2.9"/>`,
  trash: `<path d="M4.5 7h15"/><path d="M9.5 7V5.2a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7"/><path d="M6.5 7l.8 11.1a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9L17.5 7"/><path d="M10 11v5M14 11v5"/>`,
  copy: `<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>`,
  dots: `<circle cx="5.5" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor" stroke="none"/>`,
  sun: `<circle cx="12" cy="12" r="3.75"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>`,
  moon: `<path d="M20.5 12.8A8.5 8.5 0 1 1 11.2 3.5a6.6 6.6 0 0 0 9.3 9.3z"/>`,
  monitor: `<rect x="3.5" y="5" width="17" height="11.5" rx="2"/><path d="M9 20h6M12 16.5V20"/>`,
  notes: `<rect x="4.5" y="4.5" width="15" height="15" rx="2.5"/><path d="M8 9h8M8 12.5h8M8 16h4.5"/>`,
  presenter: `<rect x="2.5" y="5" width="11" height="8" rx="1.5"/><path d="M6 17h4M8 13v4"/><path d="M16.5 7.5h5M16.5 11h5M16.5 14.5h3.5"/>`,
  laser: `<circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2 2M16 16l2 2M6 18l2-2M16 8l2-2"/>`,
  comment: `<path d="M5 6.5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-5.5L8 20v-3.5H7a2 2 0 0 1-2-2z"/>`,
  share: `<path d="M12 15V3.8M8 7.6l4-3.9 4 3.9"/><path d="M7.5 11.5H6A1.5 1.5 0 0 0 4.5 13v5.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V13a1.5 1.5 0 0 0-1.5-1.5h-1.5"/>`,
  download: `<path d="M12 4v11M8 11.2l4 3.9 4-3.9"/><path d="M5 19.5h14"/>`,
  upload: `<path d="M12 15.5v-11M8 8.4l4-3.9 4 3.9"/><path d="M5 19.5h14"/>`,
  external: `<path d="M13.5 5H19v5.5M19 5l-8 8"/><path d="M17.5 14v3.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2H10"/>`,
  link: `<path d="M10.5 13.5a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2"/><path d="M13.5 10.5a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/>`,
  code: `<path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5"/>`,
  "eye-off": `<path d="M4 4l16 16"/><path d="M10 6.2A9.4 9.4 0 0 1 12 6c5 0 8.4 4.1 9.5 6a14 14 0 0 1-2.7 3.4M6.4 7.8A14.2 14.2 0 0 0 2.5 12c1.1 1.9 4.5 6 9.5 6a9.3 9.3 0 0 0 3.7-.8"/><path d="M10 10.2a3 3 0 0 0 4 4"/>`,
  image: `<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M4.5 17l4.6-4.1a1.5 1.5 0 0 1 2 0l3.9 3.5M13.7 14.5l1.4-1.3a1.5 1.5 0 0 1 2 0l3 2.8"/>`,
  sidebar: `<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M9.5 5v14"/>`,
  "sidebar-right": `<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M14.5 5v14"/>`,
  stack: `<rect x="5" y="4" width="14" height="6.5" rx="1.5"/><rect x="5" y="13.5" width="14" height="6.5" rx="1.5"/>`,
  expand: `<path d="M9 4.5H5.5a1 1 0 0 0-1 1V9M15 4.5h3.5a1 1 0 0 1 1 1V9M9 19.5H5.5a1 1 0 0 1-1-1V15M15 19.5h3.5a1 1 0 0 0 1-1V15"/>`,
  file: `<path d="M7 3.5h6.5l5 5V19a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z"/><path d="M13 3.5V9h5.5"/>`,
  tag: `<path d="M4.7 5.5a1 1 0 0 1 1-1h5.9a1.5 1.5 0 0 1 1.06.44l6.9 6.9a1.5 1.5 0 0 1 0 2.12l-5.4 5.4a1.5 1.5 0 0 1-2.12 0l-6.9-6.9a1.5 1.5 0 0 1-.44-1.06z"/><circle cx="8.7" cy="8.7" r="1.2" fill="currentColor" stroke="none"/>`,
  lock: `<rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>`,
  alert: `<circle cx="12" cy="12" r="8.5"/><path d="M12 7.8v5"/><circle cx="12" cy="16.2" r="0.7" fill="currentColor"/>`,
  info: `<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.2"/><circle cx="12" cy="7.8" r="0.7" fill="currentColor"/>`,
  sparkle: `<path d="M12 4l1.8 5.2L19 11l-5.2 1.8L12 18l-1.8-5.2L5 11l5.2-1.8z"/>`,
  decktron: `<path d="M3.5 5l5.5 2.8L12 3.5l3 4.3L20.5 5 18.8 13.5 12 20.5 5.2 13.5z"/><path d="M8 11.4l3 1.2M16 11.4l-3 1.2"/><path d="M12 13.8v4.2"/>`,
  "clear-format": `<path d="M6 5h11M11.5 5L9 19"/><path d="M14.5 14.5l5 5M19.5 14.5l-5 5"/>`,
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, size = 16): string {
  return `<svg class="dm-ui-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;
}

/** Brand mark: Decktron Apex Wing — angular mecha crest with violet wings, steel crown, and ember visor. */
export function brandMark(size = 24): string {
  return `<svg class="dm-ui-brand-mark" width="${size}" height="${size}" viewBox="0 0 128 128" fill="none" aria-hidden="true" focusable="false"><path d="M12 16L48 30L64 12L80 30L116 16L106 68L64 120L22 68L12 16Z" fill="#0d0e15"/><path d="M16 21L47 34L44 54L24 44L16 21Z" fill="#818cf8"/><path d="M112 21L81 34L84 54L104 44L112 21Z" fill="#818cf8"/><path d="M64 15L75 31L71 48H57L53 31L64 15Z" fill="#e2e8f0"/><path d="M27 51L60 61V70L34 64L27 51Z" fill="#ee7b4a"/><path d="M101 51L68 61V70L94 64L101 51Z" fill="#ee7b4a"/><path d="M26 68L57 76L57 104L32 82L26 68Z" fill="#cbd5e1"/><path d="M102 68L71 76L71 104L96 82L102 68Z" fill="#cbd5e1"/><path d="M64 74L70 84L64 115L58 84L64 74Z" fill="#818cf8"/><path d="M64 26L68 34L64 41L60 34L64 26Z" fill="#38bdf8"/></svg>`;
}
