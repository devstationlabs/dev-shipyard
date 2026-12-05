import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { CornerDownRight, Loader2, MessageSquare, Trash2 } from "lucide-react";
import { Avatar } from "./AppFrame";
import { Person } from "./Person";
import { card, pill } from "./summit-styles";
import { inputCls } from "@/components/hackathons/bits";
import { commentAction, type ProjectComment, type ProjectView } from "@/lib/hackathons/client";
import { relative, when } from "@/lib/hackathons/format";
import { useMe } from "@/lib/users/client";
import { usePerson } from "@/lib/hackathons/people-client";
import { cn } from "@/lib/utils";
import { useDraft } from "@/hooks/useDraft";

// Comments on a project: questions and feedback from other builders, one
// level of replies. Authors remove their own; the project's owner can remove
// any. Text only: nothing typed here is rendered as HTML or links.

export function Comments({
  project: p,
  comments,
}: {
  project: ProjectView;
  comments: ProjectComment[];
}) {
  const me = useMe();
  const qc = useQueryClient();
  const viewer = me.data?.user?.id ?? null;
  const [busy, setBusy] = useState(false);
  const [replyTo, setReplyTo] = useState<string | null>(null);

  const send = async (body: Record<string, unknown>, done?: string) => {
    setBusy(true);
    try {
      const next = await commentAction({ id: p.id, ...body });
      qc.setQueryData(["project", p.id], (old: unknown) =>
        old && typeof old === "object" ? { ...(old as object), comments: next } : old,
      );
      if (done) toast.success(done);
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const top = comments.filter((c) => !c.parentId);
  const repliesTo = (id: string) => comments.filter((c) => c.parentId === id);
  const count = comments.filter((c) => !c.deleted).length;

  return (
    <section className={cn(card, "p-6 sm:p-8")} id="comments">
      <h2 className="flex items-center gap-2 text-lg font-medium text-foreground">
        <MessageSquare className="h-5 w-5 text-meta" />
        {count === 0 ? "Comments" : `${count} ${count === 1 ? "comment" : "comments"}`}
      </h2>

      {!p.published ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Comments open once the project is published.
        </p>
      ) : viewer ? (
        <Composer
          draftKey={`hackathon-comment:${p.id}`}
          busy={busy}
          placeholder="Ask a question or leave feedback"
          onSend={(body) => send({ action: "comment", comment: { body } })}
        />
      ) : (
        <p className="mt-4 rounded-xl bg-surface-2/70 p-4 text-sm text-muted-foreground">
          <Link
            to="/hackathons/signin"
            search={{ next: `/hackathons/p/${p.id}` }}
            className="font-medium text-primary hover:underline"
          >
            Sign in
          </Link>{" "}
          to comment.
        </p>
      )}

      {top.length > 0 && (
        <ol className="mt-6 space-y-5">
          {top.map((c) => (
            <li key={c.id}>
              <Comment
                c={c}
                mayDelete={!!viewer && (c.by === viewer || p.owner === viewer)}
                busy={busy}
                onReply={viewer && p.published ? () => setReplyTo(c.id) : undefined}
                onDelete={() =>
                  send({ action: "delete-comment", commentId: c.id }, "Comment removed")
                }
              />
              {(repliesTo(c.id).length > 0 || replyTo === c.id) && (
                <ol className="ml-11 mt-3 space-y-3 border-l-2 border-border pl-4">
                  {repliesTo(c.id).map((r) => (
                    <li key={r.id}>
                      <Comment
                        c={r}
                        small
                        mayDelete={!!viewer && (r.by === viewer || p.owner === viewer)}
                        busy={busy}
                        onDelete={() =>
                          send({ action: "delete-comment", commentId: r.id }, "Reply removed")
                        }
                      />
                    </li>
                  ))}
                  {replyTo === c.id && (
                    <li>
                      <Composer
                        draftKey={`hackathon-comment:${p.id}:${c.id}`}
                        busy={busy}
                        autoFocus
                        placeholder="Write a reply"
                        onCancel={() => setReplyTo(null)}
                        onSend={async (body) => {
                          const ok = await send({
                            action: "comment",
                            comment: { body, parentId: c.id },
                          });
                          if (ok) setReplyTo(null);
                          return ok;
                        }}
                      />
                    </li>
                  )}
                </ol>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Comment({
  c,
  small,
  mayDelete,
  busy,
  onReply,
  onDelete,
}: {
  c: ProjectComment;
  small?: boolean;
  mayDelete: boolean;
  busy: boolean;
  onReply?: () => void;
  onDelete: () => void;
}) {
  const author = usePerson(c.by);
  if (c.deleted) return <p className="py-1 text-sm italic text-meta">This comment was removed.</p>;
  return (
    <div className="flex gap-3">
      <Avatar name={author.data?.name ?? "?"} className={small ? "h-7 w-7" : "h-8 w-8"} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <Person address={c.by} className="font-medium text-foreground" />
          <span className="text-xs text-meta" title={when(c.at)}>
            {relative(c.at)}
          </span>
        </div>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
          {c.body}
        </p>
        <div className="mt-1.5 flex gap-4 text-xs">
          {onReply && (
            <button
              onClick={onReply}
              className="inline-flex items-center gap-1 font-medium text-muted-foreground hover:text-foreground"
            >
              <CornerDownRight className="h-3.5 w-3.5" /> Reply
            </button>
          )}
          {mayDelete && (
            <button
              disabled={busy}
              onClick={() => {
                if (confirm("Remove this comment?")) onDelete();
              }}
              className="inline-flex items-center gap-1 text-muted-foreground hover:text-danger"
            >
              <Trash2 className="h-3.5 w-3.5" /> Remove
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Composer({
  draftKey,
  busy,
  placeholder,
  autoFocus,
  onSend,
  onCancel,
}: {
  /** Where the text being written is kept, so a reload does not lose it. */
  draftKey: string;
  busy: boolean;
  placeholder: string;
  autoFocus?: boolean;
  onSend: (body: string) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [text, setText, clearDraft] = useDraft(draftKey, "");
  const submit = async () => {
    if (!text.trim()) return;
    if (await onSend(text.trim())) {
      clearDraft();
      setText("");
    }
  };
  const cancel =
    onCancel &&
    (() => {
      clearDraft();
      setText("");
      onCancel();
    });
  return (
    <div className="mt-4">
      <textarea
        className={cn(inputCls, "min-h-[80px]")}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void submit();
          }
        }}
        maxLength={2000}
        placeholder={placeholder}
        aria-label={placeholder}
        autoFocus={autoFocus}
      />
      <div className="mt-2 flex items-center gap-2">
        <button
          disabled={busy || !text.trim()}
          onClick={submit}
          className={cn(pill.primary, "px-4 py-2 disabled:opacity-50")}
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Post
        </button>
        {cancel && (
          <button onClick={cancel} className={cn(pill.light, "px-4 py-2")}>
            Cancel
          </button>
        )}
        <span className="ml-auto text-[11.5px] text-meta">{text.length}/2000</span>
      </div>
    </div>
  );
}
