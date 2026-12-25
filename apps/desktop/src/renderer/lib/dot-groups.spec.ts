import { assignDots, dotUnit, layoutDots } from './dot-groups'

const inGroup = (dots: Array<{ group: string }>, group: string) =>
  dots.filter((d) => d.group === group)

describe('layoutDots', () => {
  it('picks a round worth per dot and never draws a flood of them', () => {
    expect(dotUnit(80)).toBe(10)
    expect(dotUnit(7_500)).toBe(50)
    expect(dotUnit(900_000)).toBe(10_000)
  })

  it('gives each group its share, five to a column', () => {
    const { unit, spots } = layoutDots(
      [
        { key: 'free', value: 4_000 },
        { key: 'bill', value: 1_500 },
      ],
      900,
    )
    expect(unit).toBe(50)
    expect(inGroup(spots, 'free')).toHaveLength(80)
    expect(inGroup(spots, 'bill')).toHaveLength(30)
    const free = inGroup(spots, 'free') as typeof spots
    expect(free[5]!.y).toBe(free[0]!.y)
    expect(free[5]!.x).toBeGreaterThan(free[4]!.x)
  })

  it('tightens everything before starting a second row', () => {
    const bills = ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key, value: 500 }))
    const { groups } = layoutDots([...bills, { key: 'trial', value: 4_000 }], 858)
    expect(new Set(groups.map((g) => g.y))).toEqual(new Set([0]))
  })

  it('makes each dot worth more when one huge group would push the others down', () => {
    const others = ['b', 'c', 'd', 'e'].map((key) => ({ key, value: 1_000 }))
    const { groups, unit } = layoutDots([{ key: 'trial', value: 990_000 }, ...others], 660)
    expect(new Set(groups.map((g) => g.y))).toEqual(new Set([0]))
    expect(unit).toBeGreaterThan(dotUnit(994_000))
  })

  it('shows a tiny bill as one dot and an empty group as none', () => {
    const { spots, groups } = layoutDots(
      [
        { key: 'free', value: 0 },
        { key: 'bill', value: 3 },
        { key: 'other', value: 9_000 },
      ],
      900,
    )
    expect(inGroup(spots, 'free')).toHaveLength(0)
    expect(inGroup(spots, 'bill')).toHaveLength(1)
    expect(groups.map((g) => g.key)).toEqual(['free', 'bill', 'other'])
  })

  it('marks the end of what is owed when the money does not reach it', () => {
    const { spots } = layoutDots(
      [
        { key: 'a', value: 500 },
        { key: 'b', value: 500 },
      ],
      900,
      200,
    )
    expect(spots.filter((s) => s.uncovered)).toHaveLength(20)
    expect(spots.filter((s) => s.uncovered).every((s) => s.group === 'b')).toBe(true)
  })

  it('stays inside the width it is given, breaking into rows', () => {
    const groups = ['a', 'b', 'c', 'd'].map((key) => ({ key, value: 1_000 }))
    const wide = layoutDots(groups, 900)
    const narrow = layoutDots(groups, 300)
    expect(narrow.height).toBeGreaterThan(wide.height)
    expect(Math.max(...narrow.spots.map((s) => s.x)) + narrow.size).toBeLessThanOrEqual(300)
  })
})

describe('assignDots', () => {
  const place = (free: number, bill: number) =>
    layoutDots(
      [
        { key: 'free', value: free },
        { key: 'bill', value: bill },
      ],
      900,
    ).spots

  it('moves only the dots that change owner', () => {
    const before = assignDots([], place(1_000, 400))
    const after = assignDots(before, place(900, 500))
    expect(after.map((d) => d.id)).toEqual(before.map((d) => d.id))
    expect(after.filter((d) => d.moved)).toHaveLength(10)
    expect(after.filter((d) => d.moved).every((d) => d.group === 'bill')).toBe(true)
  })

  it('adds and removes dots when the total changes', () => {
    const before = assignDots([], place(1_000, 400))
    expect(assignDots(before, place(1_100, 400))).toHaveLength(150)
    expect(assignDots(before, place(700, 400))).toHaveLength(110)
  })
})
