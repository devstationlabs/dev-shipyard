import { useEffect, useState } from "react";
import { LogoAnimation } from "@/components/shared/LogoLoader";
import { cn } from "@/lib/utils";

// Module-level flag: the splash plays once per full page load (cold start / PWA
// launch), not on client-side navigations. A fresh server request / refresh
// starts a new load and shows it again.
let splashDone = false;

const FADE_MS = 400;
const MIN_VISIBLE_MS = 400;
// Hard cap: never block on slow cross-origin subresources (Google Fonts,
// PWA icons): window's "load" event waits for ALL of those and can stall
// for seconds on a slow connection even though the app itself is ready.
const MAX_WAIT_MS = 1200;

// Full-screen branded loading state shown while the app boots: especially as a
// PWA launch/splash. Fades out once the DOM is parsed (not full window load)
// and a minimum duration has passed so it never just flickers, with a hard
// cap so a slow subresource can never hold it open indefinitely.
export function SplashScreen() {
  const [visible, setVisible] = useState(!splashDone);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    if (splashDone) return;
    const start = Date.now();
    let hideTimer: ReturnType<typeof setTimeout>;
    let removeTimer: ReturnType<typeof setTimeout>;
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      const wait = Math.max(0, MIN_VISIBLE_MS - (Date.now() - start));
      hideTimer = setTimeout(() => {
        setFading(true);
        removeTimer = setTimeout(() => {
          splashDone = true;
          setVisible(false);
        }, FADE_MS);
      }, wait);
    };

    const capTimer = setTimeout(finish, MAX_WAIT_MS);
    if (document.readyState !== "loading") finish();
    else document.addEventListener("DOMContentLoaded", finish, { once: true });

    return () => {
      clearTimeout(capTimer);
      clearTimeout(hideTimer);
      clearTimeout(removeTimer);
      document.removeEventListener("DOMContentLoaded", finish);
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-label="Loading DevStation"
      className={cn(
        "fixed inset-0 z-[100] flex flex-col items-center justify-center bg-background transition-opacity ease-out",
        fading ? "pointer-events-none opacity-0" : "opacity-100",
      )}
      style={{ transitionDuration: `${FADE_MS}ms` }}
    >
      <LogoAnimation size="lg" />
      <div className="mt-5 font-mono text-base font-bold tracking-tight text-foreground">
        Dev<span className="text-primary">Station</span>
      </div>
      <div className="mt-1 font-mono text-[10.5px] uppercase tracking-wider text-meta">
        Loading console…
      </div>
    </div>
  );
}
