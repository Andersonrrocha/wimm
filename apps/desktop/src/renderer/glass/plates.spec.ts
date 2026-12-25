import { gooAt, hull, MORPH_MS, pairPlates, platesAt, type Rect } from './plates'

const rect = (x: number, y: number, w = 100, h = 100): Rect => ({ x, y, w, h })

describe('pairPlates', () => {
  it('brings each new plate out of the old one that held most of its place', () => {
    const from = [rect(0, 0), rect(200, 0)]
    const pairs = pairPlates(from, [rect(190, 0), rect(10, 0)])
    expect(pairs).toEqual([
      { from: from[1], to: 0 },
      { from: from[0], to: 1 },
    ])
  })

  it('uses the closest one when none overlaps', () => {
    const from = [rect(0, 0), rect(0, 500)]
    expect(pairPlates(from, [rect(0, 900)])[0]!.from).toBe(from[1])
  })

  it('sends every leftover plate into a neighbour', () => {
    const from = [rect(0, 0), rect(200, 0), rect(400, 0)]
    const pairs = pairPlates(from, [rect(0, 0)])
    expect(pairs).toHaveLength(3)
    expect(pairs.map((p) => p.to)).toEqual([0, 0, 0])
  })

  it('has nothing to do without plates on both sides', () => {
    expect(pairPlates([], [rect(0, 0)])).toEqual([])
    expect(pairPlates([rect(0, 0)], [])).toEqual([])
  })
})

describe('platesAt', () => {
  const to = [rect(300, 40, 200, 80), rect(0, 40, 200, 80)]
  const pairs = pairPlates([rect(0, 0)], to)

  it('starts where the old plates were', () => {
    expect(platesAt(pairs, to, 0)).toEqual([rect(0, 0), rect(0, 0)])
  })

  it('ends exactly on the new ones', () => {
    expect(platesAt(pairs, to, MORPH_MS)).toEqual(to)
  })

  it('follows a target that moves on the way', () => {
    const moved = [rect(300, 90, 200, 80), to[1]!]
    expect(platesAt(pairs, moved, MORPH_MS)[0]).toEqual(moved[0])
  })
})

describe('gooAt', () => {
  it('is zero at rest and high in the middle', () => {
    expect(gooAt(0)).toBe(0)
    expect(gooAt(MORPH_MS)).toBe(0)
    expect(gooAt(MORPH_MS * 0.4)).toBeGreaterThan(18)
  })
})

describe('hull', () => {
  it('covers every plate', () => {
    expect(hull([rect(10, 20), rect(300, 200)])).toEqual([rect(10, 20, 390, 280)])
    expect(hull([])).toEqual([])
  })
})
