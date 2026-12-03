import { useEffect, useState } from "react";

/** True from the second frame after mount: the rail's saved state is applied
 *  on mount, and that first change must not play as an animation. */
export function useAnimateAfterMount() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setOn(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, []);
  return on;
}
