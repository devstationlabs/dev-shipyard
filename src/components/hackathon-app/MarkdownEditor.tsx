import { useRef, useState } from "react";
import {
  Bold,
  Code,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Loader2,
  Minus,
  Quote,
  SquareCode,
  Strikethrough,
  Table,
} from "lucide-react";
import { Markdown } from "./Markdown";
import { uploadProjectImage } from "@/lib/hackathons/client";
import { imageFileProblem } from "@/lib/hackathons/projects";
import { cn } from "@/lib/utils";

// A Markdown editor in the style of DoraHacks' description field: a toolbar
// that inserts the syntax around the selection, Write and Preview tabs, and
// images uploaded straight into the text.

type Edit = { before: string; after?: string; placeholder?: string; block?: boolean };

const TOOLS: Array<{ icon: typeof Bold; label: string; edit: Edit; key?: string }> = [
  {
    icon: Heading2,
    label: "Heading",
    edit: { before: "## ", placeholder: "Heading", block: true },
  },
  {
    icon: Heading3,
    label: "Subheading",
    edit: { before: "### ", placeholder: "Subheading", block: true },
  },
  {
    icon: Bold,
    label: "Bold",
    key: "b",
    edit: { before: "**", after: "**", placeholder: "bold text" },
  },
  {
    icon: Italic,
    label: "Italic",
    key: "i",
    edit: { before: "_", after: "_", placeholder: "italic text" },
  },
  {
    icon: Strikethrough,
    label: "Strikethrough",
    edit: { before: "~~", after: "~~", placeholder: "text" },
  },
  { icon: Quote, label: "Quote", edit: { before: "> ", placeholder: "Quote", block: true } },
  { icon: Code, label: "Inline code", edit: { before: "`", after: "`", placeholder: "code" } },
  {
    icon: SquareCode,
    label: "Code block",
    edit: { before: "```solidity\n", after: "\n```", placeholder: "// code", block: true },
  },
  { icon: List, label: "Bulleted list", edit: { before: "- ", placeholder: "Item", block: true } },
  {
    icon: ListOrdered,
    label: "Numbered list",
    edit: { before: "1. ", placeholder: "Item", block: true },
  },
  {
    icon: ListChecks,
    label: "Task list",
    edit: { before: "- [ ] ", placeholder: "Task", block: true },
  },
  {
    icon: Link2,
    label: "Link",
    key: "k",
    edit: { before: "[", after: "](https://)", placeholder: "link text" },
  },
  {
    icon: Table,
    label: "Table",
    edit: {
      before: "| Column | Column |\n| --- | --- |\n| ",
      after: " | |\n",
      placeholder: "Cell",
      block: true,
    },
  },
  { icon: Minus, label: "Divider", edit: { before: "\n---\n", block: true } },
];

export function MarkdownEditor({
  value,
  onChange,
  maxLength,
  projectId,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  maxLength: number;
  projectId?: string;
  placeholder?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = ({ before, after = "", placeholder: ph = "", block }: Edit) => {
    const el = ref.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end) || ph;
    // Block syntax starts on its own line.
    const lead = block && start > 0 && value[start - 1] !== "\n" ? "\n" : "";
    const next = value.slice(0, start) + lead + before + selected + after + value.slice(end);
    if (next.length > maxLength) return;
    onChange(next);
    const from = start + lead.length + before.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(from, from + selected.length);
    });
  };

  const insertImage = async (file: File) => {
    // The same checks as the screenshot uploader (ProjectEditor): type and
    // size, before anything is sent.
    const problem = imageFileProblem(file);
    setError(problem);
    if (problem) return;
    setUploading(true);
    try {
      const url = await uploadProjectImage(file, projectId);
      apply({ before: "![", after: `](${url})`, placeholder: file.name.replace(/\.[^.]+$/, "") });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15">
      <div className="flex flex-wrap items-center gap-0.5 border-b border-border bg-surface-2/50 px-1.5 py-1">
        <div className="mr-1 flex rounded-lg bg-surface p-0.5 ring-1 ring-inset ring-border">
          {(["write", "preview"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={cn(
                "rounded-md px-3 py-1 text-xs font-medium capitalize transition",
                tab === t
                  ? "bg-surface-2 text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t}
            </button>
          ))}
        </div>
        {tab === "write" &&
          TOOLS.map((t) => (
            <button
              key={t.label}
              type="button"
              title={t.key ? `${t.label} (Ctrl+${t.key.toUpperCase()})` : t.label}
              aria-label={t.label}
              onClick={() => apply(t.edit)}
              className="rounded-md p-1.5 text-muted-foreground transition hover:bg-surface hover:text-foreground"
            >
              <t.icon className="h-4 w-4" />
            </button>
          ))}
        {tab === "write" && (
          <label
            title="Image"
            aria-label="Insert an image"
            className="cursor-pointer rounded-md p-1.5 text-muted-foreground transition hover:bg-surface hover:text-foreground"
          >
            {uploading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ImageIcon className="h-4 w-4" />
            )}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void insertImage(f);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
      {tab === "write" ? (
        <textarea
          ref={ref}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (!(e.metaKey || e.ctrlKey)) return;
            const tool = TOOLS.find((t) => t.key === e.key.toLowerCase());
            if (tool) {
              e.preventDefault();
              apply(tool.edit);
            }
          }}
          onPaste={(e) => {
            const file = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
            if (file) {
              e.preventDefault();
              void insertImage(file);
            }
          }}
          onDrop={(e) => {
            const file = [...e.dataTransfer.files].find((f) => f.type.startsWith("image/"));
            if (file) {
              e.preventDefault();
              void insertImage(file);
            }
          }}
          maxLength={maxLength}
          placeholder={placeholder}
          className="block min-h-[280px] w-full resize-y bg-transparent px-4 py-3 font-mono text-[13.5px] leading-relaxed text-foreground placeholder:font-sans placeholder:text-meta focus:outline-none"
        />
      ) : (
        <div className="min-h-[280px] px-5 py-4">
          {value.trim() ? (
            <Markdown text={value} />
          ) : (
            <p className="text-sm text-meta">Nothing to preview yet.</p>
          )}
        </div>
      )}
      <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-1.5 text-[11.5px] text-meta">
        <span>
          Markdown supported. Paste or drop images.
          {error && <span className="ml-2 text-danger">{error}</span>}
        </span>
        <span className="tabular-nums">
          {value.length.toLocaleString()}/{maxLength.toLocaleString()}
        </span>
      </div>
    </div>
  );
}
