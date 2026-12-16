/**
 * Banks such as Banrisul already write the installment into the description
 * ("STORE 03/10"); repeating it as a tag would read "03/10 3/10".
 */
export function descriptionShowsInstallment(
  description: string,
  current: number | undefined,
  total: number,
): boolean {
  if (current == null) return false
  return new RegExp(`(^|\\D)0*${current}\\s*/\\s*0*${total}(\\D|$)`).test(description)
}
