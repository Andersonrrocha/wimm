const isMac = /Mac/.test(navigator.userAgent)

/** The key combination as this computer's keyboard shows it. */
export function shortcut(key: string): string {
  return isMac ? `⌘ ${key}` : `Ctrl ${key}`
}
