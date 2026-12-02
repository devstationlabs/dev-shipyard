import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { ImagePlus, Loader2, Plus, X } from "lucide-react";
import { Field, buttonCls, ghostCls, inputCls } from "@/components/hackathons/bits";
import { projectAction, useRefreshProjects, type ProjectView } from "@/lib/hackathons/client";
import { PROJECT_IMAGES_MAX, projectInputSchema } from "@/lib/hackathons/projects";
import { card } from "./summit-styles";
import { cn } from "@/lib/utils";

// Creating or editing a project: what it is, how it was built, where to see
// it, screenshots and the contract. Saved as a draft until published.

export function ProjectEditor({ project }: { project?: ProjectView }) {
  const navigate = useNavigate();
  const refresh = useRefreshProjects();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: project?.title ?? "",
    tagline: project?.tagline ?? "",
    description: project?.description ?? "",
    builtWith: project?.builtWith ?? [],
    appUrl: project?.appUrl ?? "",
    repoUrl: project?.repoUrl ?? "",
    videoUrl: project?.videoUrl ?? "",
    images: project?.images ?? [],
    chainId: (project?.chainId ?? 0) as 0 | 1983 | 1990,
    contract: project?.contract ?? "",
  });
  const [tag, setTag] = useState("");
  const [image, setImage] = useState("");
  const set =
    <K extends keyof typeof form>(k: K) =>
    (v: (typeof form)[K]) =>
      setForm((f) => ({ ...f, [k]: v }));

  const addTag = () => {
    const t = tag.trim().replace(/,$/, "");
    if (t && !form.builtWith.includes(t) && form.builtWith.length < 12)
      set("builtWith")([...form.builtWith, t]);
    setTag("");
  };
  const addImage = () => {
    const u = image.trim();
    if (!u) return;
    if (!u.startsWith("https://")) return setError("Image links must start with https://");
    if (form.images.length >= PROJECT_IMAGES_MAX) return;
    set("images")([...form.images, u]);
    setImage("");
    setError(null);
  };

  const save = async () => {
    setError(null);
    const parsed = projectInputSchema.safeParse(form);
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      return setError(`${i.path.join(".") || "project"}: ${i.message}`);
    }
    setBusy(true);
    try {
      const saved = await projectAction(
        project
          ? { action: "update", id: project.id, project: parsed.data }
          : { action: "create", project: parsed.data },
      );
      refresh(saved?.id);
      toast.success(project ? "Project saved" : "Project created as a draft");
      if (saved) void navigate({ to: "/hackathons/p/$projectId", params: { projectId: saved.id } });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className={cn(card, "space-y-5 p-6")}>
        <h2 className="text-lg font-medium text-foreground">The basics</h2>
        <Field label="Project name">
          <input
            className={inputCls}
            value={form.title}
            onChange={(e) => set("title")(e.target.value)}
            maxLength={120}
            placeholder="Orbit Pay"
          />
        </Field>
        <Field label="Tagline" hint="One line: what it does, for whom.">
          <input
            className={inputCls}
            value={form.tagline}
            onChange={(e) => set("tagline")(e.target.value)}
            maxLength={200}
            placeholder="Payroll streamed in QUSDC on QIE"
          />
        </Field>
        <Field
          label="About the project"
          hint="The problem, what you built, how it works, what's next. At least a couple of sentences to publish."
        >
          <textarea
            className={cn(inputCls, "min-h-[180px] leading-relaxed")}
            value={form.description}
            onChange={(e) => set("description")(e.target.value)}
            maxLength={8000}
          />
        </Field>
        <Field label="Built with" hint="Press Enter after each one." group>
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-surface p-2">
            {form.builtWith.map((t) => (
              <span
                key={t}
                className="inline-flex items-center gap-1 rounded-full bg-surface-2 py-0.5 pl-2.5 pr-1 text-xs text-foreground"
              >
                {t}
                <button
                  type="button"
                  aria-label={`Remove ${t}`}
                  onClick={() => set("builtWith")(form.builtWith.filter((x) => x !== t))}
                  className="rounded-full p-0.5 text-meta hover:bg-border hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            <input
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  addTag();
                }
              }}
              onBlur={addTag}
              maxLength={30}
              placeholder={form.builtWith.length ? "" : "Solidity, React, QIEDEX…"}
              className="min-w-[140px] flex-1 bg-transparent px-1.5 py-1 text-sm text-foreground placeholder:text-meta focus:outline-none"
              aria-label="Add a technology"
            />
          </div>
        </Field>
      </section>

      <section className={cn(card, "space-y-5 p-6")}>
        <h2 className="text-lg font-medium text-foreground">Links</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Live app">
            <input
              className={inputCls}
              value={form.appUrl}
              onChange={(e) => set("appUrl")(e.target.value)}
              placeholder="https://"
            />
          </Field>
          <Field label="Code repository">
            <input
              className={inputCls}
              value={form.repoUrl}
              onChange={(e) => set("repoUrl")(e.target.value)}
              placeholder="https://github.com/…"
            />
          </Field>
          <Field label="Demo video">
            <input
              className={inputCls}
              value={form.videoUrl}
              onChange={(e) => set("videoUrl")(e.target.value)}
              placeholder="https://youtube.com/…"
            />
          </Field>
        </div>
      </section>

      <section className={cn(card, "space-y-5 p-6")}>
        <h2 className="text-lg font-medium text-foreground">Screenshots</h2>
        <p className="-mt-3 text-sm text-muted-foreground">
          Links to images (https), up to {PROJECT_IMAGES_MAX}. The first one is the cover.
        </p>
        {form.images.length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {form.images.map((u, i) => (
              <div
                key={u}
                className="group relative aspect-video overflow-hidden rounded-xl bg-surface-2"
              >
                <img
                  src={u}
                  alt=""
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
                {i === 0 && (
                  <span className="absolute left-2 top-2 rounded-full bg-foreground px-2 py-0.5 text-[10.5px] font-medium text-background">
                    Cover
                  </span>
                )}
                <button
                  type="button"
                  aria-label="Remove image"
                  onClick={() => set("images")(form.images.filter((x) => x !== u))}
                  className="absolute right-2 top-2 rounded-full bg-white/90 p-1 text-foreground shadow hover:bg-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        {form.images.length < PROJECT_IMAGES_MAX && (
          <div className="flex gap-2">
            <input
              className={inputCls}
              value={image}
              onChange={(e) => setImage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addImage();
                }
              }}
              placeholder="https://…/screenshot.png"
              aria-label="Image link"
            />
            <button type="button" onClick={addImage} className={cn(ghostCls, "shrink-0")}>
              <ImagePlus className="h-4 w-4" /> Add
            </button>
          </div>
        )}
      </section>

      <section className={cn(card, "space-y-5 p-6")}>
        <h2 className="text-lg font-medium text-foreground">On QIE</h2>
        <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
          <Field label="Network">
            <select
              className={inputCls}
              value={form.chainId}
              onChange={(e) => set("chainId")(Number(e.target.value) as 0 | 1983 | 1990)}
            >
              <option value={0}>Not deployed yet</option>
              <option value={1990}>QIE Mainnet</option>
              <option value={1983}>QIE Testnet</option>
            </select>
          </Field>
          <Field label="Main contract address">
            <input
              className={cn(inputCls, "font-mono")}
              value={form.contract}
              disabled={!form.chainId}
              onChange={(e) => set("contract")(e.target.value.trim())}
              placeholder="0x…"
            />
          </Field>
        </div>
      </section>

      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={save} disabled={busy} className={buttonCls}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          {project ? "Save changes" : "Create project"}
        </button>
        <button type="button" onClick={() => history.back()} className={ghostCls}>
          Cancel
        </button>
      </div>
    </div>
  );
}
