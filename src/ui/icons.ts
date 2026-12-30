export type IconName =
  | 'brandLogo'
  | 'search'
  | 'boxSelect'
  | 'penTrace'
  | 'zoomIn'
  | 'undo'
  | 'close'
  | 'lock'
  | 'unlock'
  | 'pin'
  | 'reset'
  | 'swap'
  | 'mapPin'
  | 'layers'
  | 'info'
  | 'save'
  | 'download'
  | 'upload'
  | 'trash'
  | 'copy'
  | 'chevronDown'
  | 'externalLink'
  | 'warning'
  | 'check'
  | 'route'
  | 'user'
  | 'gauge'
  | 'target'
  | 'compass'
  | 'sliders'
  | 'list'
  | 'database'
  | 'bike'
  | 'eye'
  | 'edit'
  | 'plus'
  | 'redo'
  | 'helpCircle'
  | 'cursor'
  | 'cloud'
  | 'refresh'
  | 'logOut';

const ICON_BODIES: Record<IconName, string> = {
  brandLogo:
    '<path d="M4 18a10 10 0 0 1 10-10h6" /><path d="M8.5 18a5.5 5.5 0 0 1 5.5-5.5h6" stroke-opacity="0.45" /><circle cx="14" cy="8" r="2.2" fill="currentColor" stroke="none" /><path d="M14 18h6" />',
  search:
    '<circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" />',
  boxSelect:
    '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" /><rect x="8.5" y="8.5" width="7" height="7" rx="1" stroke-dasharray="2 2" />',
  penTrace:
    '<path d="M4 19.5c3.5-1 5-6.5 8-9s5.5-2 8-5" /><circle cx="4.5" cy="19.5" r="1.5" fill="currentColor" stroke="none" /><circle cx="12" cy="10.5" r="1.8" /><circle cx="19.5" cy="5.5" r="1.5" fill="currentColor" stroke="none" />',
  zoomIn:
    '<circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 5 5M10.5 7.5v6M7.5 10.5h6" />',
  undo:
    '<path d="M8 7H4v4" /><path d="M4 11a8 8 0 1 0 2.3-5.6L4 7" />',
  close:
    '<path d="M6 6l12 12M18 6 6 18" />',
  lock:
    '<rect x="5" y="10.5" width="14" height="9.5" rx="1.5" /><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" /><circle cx="12" cy="15.2" r="1" fill="currentColor" stroke="none" />',
  unlock:
    '<rect x="5" y="10.5" width="14" height="9.5" rx="1.5" /><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 6.6-1.5" /><circle cx="12" cy="15.2" r="1" fill="currentColor" stroke="none" />',
  pin:
    '<path d="m14.5 4.5 5 5-2 1.5-3.2-1-3.8 3.8 1 3.2L10 19l-3.8-3.8L3 18.5 5.5 16l-1.5-1.5 3.3-3.2-1-3.2 1.5-2z" />',
  reset:
    '<path d="M20 7v5h-5" /><path d="M18.5 16A7.5 7.5 0 1 1 19 8.5L20 12" />',
  swap:
    '<path d="M4 8h15l-3.5-3.5M20 16H5l3.5 3.5" />',
  mapPin:
    '<path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0c0 5.4 6.5 11 6.5 11z" /><circle cx="12" cy="10" r="2.2" />',
  layers:
    '<path d="m12 4 8.5 4.5L12 13 3.5 8.5 12 4z" /><path d="m3.5 12.5 8.5 4.5 8.5-4.5" /><path d="m3.5 16.5 8.5 4.5 8.5-4.5" />',
  info:
    '<circle cx="12" cy="12" r="8.5" /><path d="M12 11v5" /><circle cx="12" cy="7.8" r="0.9" fill="currentColor" stroke="none" />',
  save:
    '<path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4z" /><path d="M8.5 4v4.5h6.5V4M8 20v-6h8v6" />',
  download:
    '<path d="M12 4v11m0 0-4-4m4 4 4-4" /><path d="M4.5 16.5V19a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-2.5" />',
  upload:
    '<path d="M12 15V4m0 0-4 4m4-4 4 4" /><path d="M4.5 16.5V19a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-2.5" />',
  trash:
    '<path d="M4.5 7h15M9.5 7V4.5h5V7M7 7l1 12.5a1 1 0 0 0 1 .9h6a1 1 0 0 0 1-.9L17 7" /><path d="M10.5 11v5.5M13.5 11v5.5" />',
  copy:
    '<rect x="9" y="9" width="10.5" height="10.5" rx="1.2" /><path d="M6.5 15H5.5a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1H14a1 1 0 0 1 1 1v1" />',
  chevronDown:
    '<path d="m6 9 6 6 6-6" />',
  externalLink:
    '<path d="M14 5h5v5M19 5l-8.5 8.5" /><path d="M18 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />',
  warning:
    '<path d="M12 4 3 19.5h18L12 4z" /><path d="M12 10v4" /><circle cx="12" cy="16.6" r="0.9" fill="currentColor" stroke="none" />',
  check:
    '<path d="m5 12.5 4.5 4.5L19 7.5" />',
  route:
    '<circle cx="6.5" cy="18" r="2.2" /><circle cx="17.5" cy="6" r="2.2" /><path d="M8.7 18H13a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h4.3" />',
  user:
    '<circle cx="12" cy="8" r="3.5" /><path d="M5 19.5c1-3.5 3.6-5.5 7-5.5s6 2 7 5.5" />',
  gauge:
    '<path d="M4.5 16.5a8.5 8.5 0 1 1 15 0" /><path d="m12 13.5 4-4.5" /><circle cx="12" cy="14" r="1.4" fill="currentColor" stroke="none" />',
  target:
    '<circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="4" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" />',
  compass:
    '<circle cx="12" cy="12" r="8.5" /><path d="m15.5 8.5-2.2 5.2-5.2 2.2 2.2-5.2 5.2-2.2z" />',
  sliders:
    '<path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="17" r="2" />',
  list:
    '<path d="M8 6.5h12M8 12h12M8 17.5h12" /><circle cx="4.5" cy="6.5" r="0.9" fill="currentColor" stroke="none" /><circle cx="4.5" cy="12" r="0.9" fill="currentColor" stroke="none" /><circle cx="4.5" cy="17.5" r="0.9" fill="currentColor" stroke="none" />',
  database:
    '<ellipse cx="12" cy="6.5" rx="7" ry="2.8" /><path d="M5 6.5v5.5c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6.5" /><path d="M5 12v5.5c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V12" />',
  bike:
    '<circle cx="6.2" cy="16.2" r="3.2" /><circle cx="17.8" cy="16.2" r="3.2" /><path d="M6.2 16.2 10 9.5h4.5l3.3 6.7M10 9.5 8.2 7H6.5M12.8 9.5l3.2 1.2 1.8 5.5" />',
  eye:
    '<path d="M2.8 12S6.5 6.5 12 6.5 21.2 12 21.2 12 17.5 17.5 12 17.5 2.8 12 2.8 12z" /><circle cx="12" cy="12" r="2.6" />',
  edit:
    '<path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" /><path d="m13.5 6.5 4 4" />',
  plus:
    '<path d="M12 5v14M5 12h14" />',
  redo:
    '<path d="M16 7h4v4" /><path d="M20 11a8 8 0 1 0-2.3 5.6L20 17" />',
  helpCircle:
    '<circle cx="12" cy="12" r="9" /><path d="M9.4 9.3a2.7 2.7 0 0 1 5.2.9c0 1.8-2.6 2.2-2.6 4" /><circle cx="12" cy="17.2" r="0.8" fill="currentColor" stroke="none" />',
  cursor:
    '<path d="m5 3 14 7.2-6.2 1.8L11 18.2 5 3z" />',
  cloud:
    '<path d="M6.5 19h11a4.5 4.5 0 0 0 .9-8.9A6 6 0 0 0 7 8.5 4 4 0 0 0 6.5 19z" />',
  refresh:
    '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8m0-4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16m0 4v-4h-4" />',
  logOut:
    '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />',
};

export function icon(name: IconName, size = 16, className = ''): string {
  const cls = className ? `cl-icon ${className}` : 'cl-icon';
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_BODIES[name]}</svg>`;
}

export function iconBrandLogo(size = 20, className = ''): string {
  return icon('brandLogo', size, className);
}
export function iconSearch(size = 16, className = ''): string {
  return icon('search', size, className);
}
export function iconBoxSelect(size = 16, className = ''): string {
  return icon('boxSelect', size, className);
}
export function iconPenTrace(size = 16, className = ''): string {
  return icon('penTrace', size, className);
}
export function iconZoomIn(size = 16, className = ''): string {
  return icon('zoomIn', size, className);
}
export function iconUndo(size = 16, className = ''): string {
  return icon('undo', size, className);
}
export function iconClose(size = 16, className = ''): string {
  return icon('close', size, className);
}
export function iconLock(size = 16, className = ''): string {
  return icon('lock', size, className);
}
export function iconUnlock(size = 16, className = ''): string {
  return icon('unlock', size, className);
}
export function iconPin(size = 16, className = ''): string {
  return icon('pin', size, className);
}
export function iconReset(size = 16, className = ''): string {
  return icon('reset', size, className);
}
export function iconSwap(size = 16, className = ''): string {
  return icon('swap', size, className);
}
export function iconMapPin(size = 16, className = ''): string {
  return icon('mapPin', size, className);
}
export function iconLayers(size = 16, className = ''): string {
  return icon('layers', size, className);
}
export function iconInfo(size = 16, className = ''): string {
  return icon('info', size, className);
}
export function iconSave(size = 16, className = ''): string {
  return icon('save', size, className);
}
export function iconDownload(size = 16, className = ''): string {
  return icon('download', size, className);
}
export function iconUpload(size = 16, className = ''): string {
  return icon('upload', size, className);
}
export function iconTrash(size = 16, className = ''): string {
  return icon('trash', size, className);
}
export function iconCopy(size = 16, className = ''): string {
  return icon('copy', size, className);
}
export function iconChevronDown(size = 16, className = ''): string {
  return icon('chevronDown', size, className);
}
export function iconExternalLink(size = 16, className = ''): string {
  return icon('externalLink', size, className);
}
export function iconWarning(size = 16, className = ''): string {
  return icon('warning', size, className);
}
export function iconCheck(size = 16, className = ''): string {
  return icon('check', size, className);
}
export function iconRoute(size = 16, className = ''): string {
  return icon('route', size, className);
}
export function iconUser(size = 16, className = ''): string {
  return icon('user', size, className);
}
export function iconGauge(size = 16, className = ''): string {
  return icon('gauge', size, className);
}
export function iconTarget(size = 16, className = ''): string {
  return icon('target', size, className);
}
export function iconCompass(size = 16, className = ''): string {
  return icon('compass', size, className);
}
export function iconSliders(size = 16, className = ''): string {
  return icon('sliders', size, className);
}
export function iconList(size = 16, className = ''): string {
  return icon('list', size, className);
}
export function iconDatabase(size = 16, className = ''): string {
  return icon('database', size, className);
}
export function iconBike(size = 16, className = ''): string {
  return icon('bike', size, className);
}
export function iconEye(size = 16, className = ''): string {
  return icon('eye', size, className);
}
