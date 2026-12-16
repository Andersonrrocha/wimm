import { descriptionShowsInstallment } from './installment-label'

describe('descriptionShowsInstallment', () => {
  it('detects an installment already written in the description', () => {
    expect(descriptionShowsInstallment('LOJA ELETRONICOS 03/10', 3, 10)).toBe(true)
    expect(descriptionShowsInstallment('LOJA 3 / 10 PARC', 3, 10)).toBe(true)
  })

  it('does not match a different installment or a longer number', () => {
    expect(descriptionShowsInstallment('LOJA 04/10', 3, 10)).toBe(false)
    expect(descriptionShowsInstallment('LOJA 13/10', 3, 10)).toBe(false)
    expect(descriptionShowsInstallment('LOJA 03/100', 3, 10)).toBe(false)
    expect(descriptionShowsInstallment('LOJA ELETRONICOS', 3, 10)).toBe(false)
  })

  it('returns false without a current installment', () => {
    expect(descriptionShowsInstallment('LOJA 03/10', undefined, 10)).toBe(false)
  })
})
