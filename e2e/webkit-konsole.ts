import type { ConsoleMessage } from '@playwright/test';

// Safari kennt `interactive-widget` im Viewport nicht und meldet das bei jedem Laden als Fehler. Bekannt und ohne Folge für
// die Tablets der Annahme (ADR 0047). Ausgenommen ist nur genau dieser Satz und nur in WebKit.
const VIEWPORT_NOTICE = 'Viewport argument key "interactive-widget" not recognized and ignored.';

export function isWebkitViewportNotice(browserName: string, message: ConsoleMessage): boolean {
  return browserName === 'webkit' && message.text() === VIEWPORT_NOTICE;
}
