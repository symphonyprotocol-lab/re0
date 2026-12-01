/**
 * Saves the language, then waits for the page to be in it. Run with
 * `oneAtATime`, so the presses a held arrow key repeats do nothing until
 * then. A save that fails says so and can be tried again at once.
 */
export async function changeLanguage({ save, refresh, failed }: { save: () => Promise<boolean>; refresh: () => Promise<void>; failed: () => void }): Promise<void> {
  if (await save()) await refresh();
  else failed();
}
