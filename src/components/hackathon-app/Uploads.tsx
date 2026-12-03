import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { ImageIcon, Loader2, Trash2 } from "lucide-react";
import { deleteProjectImage, useMyUploads } from "@/lib/hackathons/client";
import { when } from "@/lib/hackathons/format";
import { Loading } from "@/components/shared/Loading";

// "Your uploads" on the account page: every image the person uploaded
// (screenshots, images in descriptions, team logos, and ones uploaded while
// editing and never saved), newest first, each with a delete button, and how
// much of the account's quota they use.

const MB = 1024 * 1024;
const size = (bytes: number) =>
  bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export function Uploads() {
  const q = useMyUploads();
  const [busy, setBusy] = useState<string | null>(null);
  const first = q.data?.pages[0];
  const uploads = q.data?.pages.flatMap((p) => p.uploads) ?? [];

  const remove = async (url: string) => {
    if (!confirm("Delete this image? Anywhere it is shown, it will show as missing.")) return;
    setBusy(url);
    try {
      await deleteProjectImage(url);
      await q.refetch();
      toast.success("Image deleted");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-surface p-5 shadow-sm">
      <h2 className="flex items-center gap-2 font-semibold text-foreground">
        <ImageIcon className="h-4 w-4 text-primary" /> Your uploads
      </h2>
      <p className="text-sm text-muted-foreground">
        Images you uploaded to DevStation: screenshots, images in descriptions and team logos,
        including ones you uploaded but never saved. Deleting one removes it everywhere it is shown.
        {first && (
          <>
            {" "}
            You use {first.count} of {first.max.count} images and {size(first.bytes)} of{" "}
            {size(first.max.bytes)}.
          </>
        )}
      </p>
      {q.isLoading ? (
        <Loading label="Loading uploads" />
      ) : q.isError ? (
        <p className="text-sm text-danger" role="alert">
          Could not load your uploads.{" "}
          <button onClick={() => void q.refetch()} className="font-medium underline">
            Try again
          </button>
        </p>
      ) : uploads.length === 0 ? (
        <p className="text-sm text-meta">You have not uploaded any images.</p>
      ) : (
        <>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {uploads.map((u) => (
              <li key={u.id} className="overflow-hidden rounded-xl border border-border">
                <img
                  src={u.url}
                  alt=""
                  loading="lazy"
                  className="aspect-video w-full bg-surface-2 object-cover"
                />
                <div className="flex items-center justify-between gap-2 px-2.5 py-2 text-[11.5px] text-meta">
                  <span className="min-w-0 truncate">
                    {u.project ? (
                      <Link
                        to="/hackathons/p/$projectId"
                        params={{ projectId: u.project }}
                        className="hover:text-foreground hover:underline"
                      >
                        Project
                      </Link>
                    ) : (
                      "No project"
                    )}
                    {u.size > 0 && ` · ${size(u.size)}`}
                    {u.at > 0 && (
                      <span title={when(u.at)}> · {new Date(u.at).toLocaleDateString()}</span>
                    )}
                  </span>
                  <button
                    onClick={() => void remove(u.url)}
                    disabled={busy === u.url}
                    aria-label="Delete this image"
                    className="shrink-0 rounded p-1 text-danger hover:bg-danger/10 disabled:opacity-50"
                  >
                    {busy === u.url ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {q.hasNextPage && (
            <button
              onClick={() => void q.fetchNextPage()}
              disabled={q.isFetchingNextPage}
              className="rounded-md border border-border px-3 py-1.5 text-xs text-foreground hover:bg-surface-2 disabled:opacity-60"
            >
              {q.isFetchingNextPage ? "Loading…" : "Load more"}
            </button>
          )}
        </>
      )}
    </section>
  );
}
