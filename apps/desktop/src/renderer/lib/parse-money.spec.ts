import { parseMoney } from './parse-money'

describe('parseMoney', () => {
  it.each([
    ['1200', 1200],
    ['1.200', 1200],
    ['1,200', 1200],
    ['1.200,50', 1200.5],
    ['1,200.50', 1200.5],
    ['1200,5', 1200.5],
    ['12,', 12],
    ['0,99', 0.99],
    ['R$ 1.234.567,89', 1234567.89],
  ])('reads %s', (text, amount) => expect(parseMoney(text)).toBe(amount))

  it.each(['', 'abc', '-5', '20 mil', '1.2.3', '1200.500', ','])('refuses "%s"', (text) =>
    expect(parseMoney(text)).toBeNull(),
  )
})
