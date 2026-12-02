/** A project's cover: its first screenshot, or a tinted panel with its
 *  initials. Sits in a `group` so it zooms a little on hover. */
export function Cover({ image, title }: { image?: string; title: string }) {
  if (image)
    return (
      <div className="aspect-[16/9] overflow-hidden bg-surface-2">
        <img
          src={image}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
        />
      </div>
    );
  // No screenshot: a tinted panel with the project's initials.
  const hue = [...title].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <div
      className="flex aspect-[16/9] items-center justify-center text-3xl font-medium text-white/90"
      style={{
        background: `linear-gradient(135deg, hsl(${hue} 70% 55%), hsl(${(hue + 40) % 360} 75% 45%))`,
      }}
      aria-hidden
    >
      {title
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase())
        .join("")}
    </div>
  );
}
