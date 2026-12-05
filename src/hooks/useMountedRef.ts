import { useEffect, useRef } from "react";

/** A ref that is true while the component is mounted. For async work that
 *  finishes after the user may have left the page: navigating from there
 *  would pull them back to a page they chose to leave. */
export function useMountedRef() {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
