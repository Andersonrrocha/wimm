import { COMMITMENTS_GROUP, dotUnit, FREE_GROUP, forecastDots } from './forecast-dots'

const bill = (remaining: string) =>
  ({ sourceId: 'card', dueDate: '2026-06-28', remaining }) as never

const count = (dots: Array<{ group: string }>, group: string) =>
  dots.filter((d) => d.group === group).length

describe('forecastDots', () => {
  it('picks a round worth per dot and never draws a flood of them', () => {
    expect(dotUnit(80)).toBe(1)
    expect(dotUnit(4_300)).toBe(50)
    expect(dotUnit(900_000)).toBe(10_000)
  })

  it('splits the balance between what is free and what is taken', () => {
    const { unit, dots } = forecastDots({
      free: '2500.00',
      bills: [bill('1500.00')],
      commitmentsTotal: '500.00',
    })
    expect(unit).toBe(50)
    expect(count(dots, FREE_GROUP)).toBe(50)
    expect(count(dots, 'card:2026-06-28')).toBe(30)
    expect(count(dots, COMMITMENTS_GROUP)).toBe(10)
    expect(dots.some((d) => d.uncovered)).toBe(false)
  })

  it('shows a tiny bill as one dot and a settled one as none', () => {
    const { dots } = forecastDots({
      free: '9000.00',
      bills: [bill('3.00')],
      commitmentsTotal: '0.00',
    })
    expect(count(dots, 'card:2026-06-28')).toBe(1)
    expect(
      forecastDots({ free: '10.00', bills: [bill('0.00')], commitmentsTotal: '0.00' }).dots,
    ).toHaveLength(10)
  })

  it('marks what the balance does not reach', () => {
    const { dots } = forecastDots({
      free: '-20.00',
      bills: [bill('80.00')],
      commitmentsTotal: '0.00',
    })
    expect(count(dots, FREE_GROUP)).toBe(0)
    expect(dots).toHaveLength(80)
    expect(dots.filter((d) => d.uncovered)).toHaveLength(20)
  })

  it('draws nothing without a balance or without money', () => {
    expect(forecastDots({ free: null, bills: [], commitmentsTotal: '10.00' }).dots).toEqual([])
    expect(forecastDots({ free: '0.00', bills: [], commitmentsTotal: '0.00' }).dots).toEqual([])
  })
})
