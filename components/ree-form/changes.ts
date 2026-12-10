/** How many of a form's fields differ from what is saved. `NaN` (a number field left empty) equals itself. */
export function changeCount<T extends object>(form: T, saved: T): number {
  const keys = new Set([...Object.keys(form), ...Object.keys(saved)]) as Set<keyof T>;
  return [...keys].filter((key) => JSON.stringify(form[key]) !== JSON.stringify(saved[key])).length;
}
