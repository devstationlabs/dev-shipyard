import { ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** A project's logo: its initial on a tile until one is uploaded (an image
 *  icon while it has no name either). */
export function ProjectLogo({
  logo,
  title,
  className,
}: {
  logo?: string;
  title: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-surface-2 font-semibold text-muted-foreground",
        className,
      )}
    >
      {logo ? (
        <img src={logo} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : title.trim() ? (
        title.trim()[0].toUpperCase()
      ) : (
        <ImageIcon className="h-1/3 w-1/3" aria-hidden />
      )}
    </span>
  );
}
