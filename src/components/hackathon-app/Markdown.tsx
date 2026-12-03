import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

// A project's description, written in Markdown (GitHub flavour: tables, task
// lists, strikethrough, autolinks). Raw HTML is never rendered, links open in
// a new tab without passing on who sent them, and only https images (or ones
// uploaded to DevStation) are shown.

const UPLOADED = /^\/api\/project-images\?id=img-[a-z0-9]{16,40}$/;

function safeUrl(url: string, key: string): string {
  if (key === "src") return url.startsWith("https://") || UPLOADED.test(url) ? url : "";
  return defaultUrlTransform(url);
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("md text-[15.5px] leading-relaxed text-foreground", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={safeUrl}
        components={{
          h1: ({ children }) => (
            <h2 className="mb-3 mt-8 text-2xl font-medium tracking-tight first:mt-0">{children}</h2>
          ),
          h2: ({ children }) => (
            <h3 className="mb-2 mt-7 text-xl font-medium tracking-tight first:mt-0">{children}</h3>
          ),
          h3: ({ children }) => (
            <h4 className="mb-2 mt-6 text-lg font-medium first:mt-0">{children}</h4>
          ),
          h4: ({ children }) => <h5 className="mb-2 mt-5 font-medium first:mt-0">{children}</h5>,
          p: ({ children }) => <p className="my-3 first:mt-0 last:mb-0">{children}</p>,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
              className="font-medium text-primary underline-offset-2 hover:underline"
            >
              {children}
            </a>
          ),
          ul: ({ children, className: c }) => (
            <ul
              className={cn(
                "my-3 space-y-1 pl-6",
                c?.includes("contains-task-list") ? "list-none pl-1" : "list-disc",
              )}
            >
              {children}
            </ul>
          ),
          ol: ({ children }) => <ol className="my-3 list-decimal space-y-1 pl-6">{children}</ol>,
          li: ({ children }) => <li className="pl-1 marker:text-meta">{children}</li>,
          input: ({ checked }) => (
            <input
              type="checkbox"
              checked={!!checked}
              readOnly
              disabled
              className="mr-2 h-3.5 w-3.5 translate-y-0.5 accent-[var(--color-primary)]"
            />
          ),
          blockquote: ({ children }) => (
            <blockquote className="my-4 border-l-[3px] border-primary/40 bg-surface-2/50 py-2 pl-4 pr-3 text-muted-foreground">
              {children}
            </blockquote>
          ),
          code: ({ className: c, children }) =>
            c?.startsWith("language-") || String(children).includes("\n") ? (
              <code className="font-mono text-[13.5px]">{children}</code>
            ) : (
              <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[13.5px]">
                {children}
              </code>
            ),
          pre: ({ children }) => (
            <pre className="my-4 overflow-x-auto rounded-xl bg-[#191919] p-4 text-[13.5px] leading-relaxed text-white/90">
              {children}
            </pre>
          ),
          hr: () => <hr className="my-6 border-border" />,
          img: ({ src, alt }) =>
            src ? (
              <img
                src={String(src)}
                alt={alt ?? ""}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="my-4 max-h-[480px] rounded-xl border border-border"
              />
            ) : null,
          table: ({ children }) => (
            <div className="my-4 overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-surface-2/60">{children}</thead>,
          th: ({ children }) => (
            <th className="border-b border-border px-3 py-2 text-left font-medium">{children}</th>
          ),
          td: ({ children }) => (
            <td className="border-b border-border/60 px-3 py-2 align-top">{children}</td>
          ),
          del: ({ children }) => <del className="text-muted-foreground">{children}</del>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
