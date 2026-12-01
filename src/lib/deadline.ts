/** The promise's result, or `fallback` once `ms` have passed. The work is not
 *  cancelled; the caller simply stops waiting for it. Server functions on
 *  Netlify are cut off at 30 s, so anything that reads a QIE node or explorer
 *  must give up well before then and report "unavailable" rather than fail
 *  the whole request. */
export function withDeadline<T, F>(work: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<F>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
