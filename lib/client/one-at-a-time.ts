/**
 * One piece of work at a time, taken before anything is awaited, so a second
 * press finds it taken even before React has drawn the first. `forGood`:
 * after this result nothing may follow.
 */
export function oneAtATime() {
  let taken = false;
  return async function run<T>(work: () => Promise<T>, forGood: (result: T) => boolean = () => false): Promise<T | 'busy'> {
    if (taken) return 'busy';
    taken = true;
    try {
      const result = await work();
      taken = forGood(result);
      return result;
    } catch (error) {
      taken = false;
      throw error;
    }
  };
}
