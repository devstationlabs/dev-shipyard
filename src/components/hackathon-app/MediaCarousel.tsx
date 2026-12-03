import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Play } from "lucide-react";
import { cn } from "@/lib/utils";

// A project's demo video and screenshots in one frame: arrows, swipe and the
// keyboard step between them, and a strip of thumbnails jumps to any one.
// The video's player is only mounted while it is the slide on screen, so
// moving on stops it.

type Slide = { kind: "video"; src: string; thumb: string | null } | { kind: "image"; src: string };

/** The still YouTube serves for a video, from our embed URL. Vimeo has no
 *  keyless still, so it gets a drawn play tile. */
function videoThumb(embed: string): string | null {
  const m = embed.match(/youtube-nocookie\.com\/embed\/([A-Za-z0-9_-]{6,20})/);
  return m ? `https://i.ytimg.com/vi/${m[1]}/mqdefault.jpg` : null;
}

export function MediaCarousel({
  title,
  video,
  images,
}: {
  title: string;
  video: string | null;
  images: string[];
}) {
  const slides: Slide[] = [
    ...(video ? [{ kind: "video" as const, src: video, thumb: videoThumb(video) }] : []),
    ...images.map((src) => ({ kind: "image" as const, src })),
  ];
  const [at, setAt] = useState(0);
  const touch = useRef<number | null>(null);
  const count = slides.length;
  const go = (n: number) => setAt(((n % count) + count) % count);

  useEffect(() => {
    if (at >= count) setAt(0);
  }, [at, count]);

  if (count === 0) return null;
  const slide = slides[Math.min(at, count - 1)];
  const many = count > 1;

  return (
    <div className="rounded-3xl border border-border bg-surface p-2">
      <div
        tabIndex={many ? 0 : -1}
        role="region"
        aria-roledescription="carousel"
        aria-label={`${title} media`}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") go(at - 1);
          if (e.key === "ArrowRight") go(at + 1);
        }}
        onTouchStart={(e) => (touch.current = e.touches[0]?.clientX ?? null)}
        onTouchEnd={(e) => {
          const start = touch.current;
          touch.current = null;
          const end = e.changedTouches[0]?.clientX;
          if (start === null || end === undefined || Math.abs(end - start) < 40) return;
          go(end < start ? at + 1 : at - 1);
        }}
        className="group relative aspect-video overflow-hidden rounded-2xl bg-black outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        {slide.kind === "video" ? (
          <iframe
            key={slide.src}
            src={slide.src}
            title={`${title} demo video`}
            className="h-full w-full"
            allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            loading="lazy"
          />
        ) : (
          <img
            key={slide.src}
            src={slide.src}
            alt={`${title} screenshot`}
            referrerPolicy="no-referrer"
            className="h-full w-full animate-in fade-in object-cover duration-300"
          />
        )}

        {many && (
          <>
            <Arrow side="left" onClick={() => go(at - 1)} />
            <Arrow side="right" onClick={() => go(at + 1)} />
            <span className="pointer-events-none absolute bottom-3 right-3 rounded-full bg-black/60 px-2.5 py-1 font-mono text-[11.5px] text-white backdrop-blur">
              {at + 1} / {count}
            </span>
          </>
        )}
      </div>

      {many && (
        <div className="mt-2 flex gap-2 overflow-x-auto pb-0.5">
          {slides.map((s, i) => (
            <button
              key={`${s.kind}:${s.src}`}
              onClick={() => go(i)}
              aria-label={s.kind === "video" ? "Demo video" : `Screenshot ${i + (video ? 0 : 1)}`}
              aria-current={i === at}
              className={cn(
                "relative h-14 w-24 shrink-0 overflow-hidden rounded-lg bg-surface-2 ring-2 ring-offset-2 ring-offset-surface transition sm:h-16 sm:w-28",
                i === at ? "ring-primary" : "ring-transparent opacity-70 hover:opacity-100",
              )}
            >
              {s.kind === "image" ? (
                <img
                  src={s.src}
                  alt=""
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              ) : s.thumb ? (
                <img
                  src={s.thumb}
                  alt=""
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="block h-full w-full bg-neutral-900" />
              )}
              {s.kind === "video" && (
                <span className="absolute inset-0 grid place-items-center bg-black/30">
                  <Play className="h-5 w-5 fill-white text-white" />
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Arrow({ side, onClick }: { side: "left" | "right"; onClick: () => void }) {
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      onClick={onClick}
      aria-label={side === "left" ? "Previous" : "Next"}
      className={cn(
        "absolute top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-neutral-900 shadow-lg backdrop-blur transition hover:bg-white sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100",
        side === "left" ? "left-3" : "right-3",
      )}
    >
      <Icon className="h-5 w-5" />
    </button>
  );
}
