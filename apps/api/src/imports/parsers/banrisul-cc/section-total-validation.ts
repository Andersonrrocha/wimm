/**
 * Validate summed transaction amounts per card section against declared TOTAL DE GASTOS.
 */

export const SECTION_TOTAL_TOLERANCE = 0.01

export type BanrisulSectionTotalInput = {
  cardLast4: string
  declaredTotal?: number
}

export type BanrisulSectionTotalWarning = {
  code: 'missing_declared_total' | 'section_total_mismatch'
  message: string
  cardLast4: string
  expectedTotal?: number
  actualTotal?: number
  delta?: number
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100
}

function totalsMatch(expected: number, actual: number): boolean {
  return Math.abs(expected - actual) <= SECTION_TOTAL_TOLERANCE
}

/**
 * Checks each card's parsed sum against its declared TOTAL DE GASTOS.
 *
 * Compared per card, not per section: a card's list can break across pages
 * (a section without a total, then one with it), and one statement can hold
 * two lists for the same last four digits, each with its own total. The
 * expected sum is then the sum of that card's declared totals.
 */
export function validateBanrisulSectionTotals(
  sections: BanrisulSectionTotalInput[],
  transactions: Array<{ cardLast4: string; amount: number }>,
): BanrisulSectionTotalWarning[] {
  const sumByCard = new Map<string, number>()
  for (const t of transactions) {
    const prev = sumByCard.get(t.cardLast4) ?? 0
    sumByCard.set(t.cardLast4, prev + t.amount)
  }

  const declaredByCard = new Map<string, number | undefined>()
  for (const section of sections) {
    const prev = declaredByCard.get(section.cardLast4)
    if (section.declaredTotal === undefined) {
      if (!declaredByCard.has(section.cardLast4)) {
        declaredByCard.set(section.cardLast4, undefined)
      }
      continue
    }
    declaredByCard.set(section.cardLast4, (prev ?? 0) + section.declaredTotal)
  }

  const out: BanrisulSectionTotalWarning[] = []

  for (const [cardLast4, declared] of declaredByCard) {
    const actual = roundMoney(sumByCard.get(cardLast4) ?? 0)

    if (declared === undefined) {
      out.push({
        code: 'missing_declared_total',
        message: `No declared TOTAL DE GASTOS for card ending ${cardLast4}; cannot validate section sum (${actual.toFixed(2)} BRL parsed)`,
        cardLast4,
        actualTotal: actual,
      })
      continue
    }

    const expected = roundMoney(declared)
    if (!totalsMatch(expected, actual)) {
      const delta = roundMoney(actual - expected)
      out.push({
        code: 'section_total_mismatch',
        message: `Section total for card ${cardLast4}: expected ${expected.toFixed(2)} BRL, actual ${actual.toFixed(2)} BRL, delta ${delta >= 0 ? '+' : ''}${delta.toFixed(2)} BRL`,
        cardLast4,
        expectedTotal: expected,
        actualTotal: actual,
        delta,
      })
    }
  }

  return out
}
