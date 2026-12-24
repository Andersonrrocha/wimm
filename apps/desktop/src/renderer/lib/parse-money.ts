/**
 * Reads an amount the way people type it, in either convention: "1.200",
 * "1,200.50", "1200,5". A last separator followed by one or two digits is the
 * decimal one; any other separates thousands. Null when it is not an amount.
 */
export function parseMoney(text: string): number | null {
  const clean = text.replace(/^\s*R\$/i, '').replace(/\s/g, '')
  if (!/^\d[\d.,]*$/.test(clean)) return null
  const [, whole, decimals = ''] = /^(.*?)(?:[.,](\d{0,2}))?$/.exec(clean)!
  // Thousands come in threes; "1.2.3" is a typo, not 123.
  if (!/^\d+$|^\d{1,3}(?:[.,]\d{3})+$/.test(whole!)) return null
  return Number(`${whole!.replace(/[.,]/g, '')}.${decimals || '0'}`)
}
