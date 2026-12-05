import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { ImagePlus, Loader2, Plus, Trash2, UploadCloud, User, Users, X } from "lucide-react";
import { useMe } from "@/lib/users/client";
import { fieldSetter, useDraft } from "@/hooks/useDraft";
import { useMountedRef } from "@/hooks/useMountedRef";
import { MarkdownEditor } from "./MarkdownEditor";
import { Field, buttonCls, ghostCls, inputCls } from "@/components/hackathons/bits";
import {
  deleteProjectImage,
  projectAction,
  uploadProjectImage,
  useMyTeams,
  useRefreshProjects,
  type ProjectView,
} from "@/lib/hackathons/client";
import { peopleOf } from "@/lib/hackathons/teams";
import {
  PROJECT_DESCRIPTION_MAX,
  PROJECT_IMAGES_MAX,
  imageFileProblem,
  projectInputSchema,
} from "@/lib/hackathons/projects";
import { card } from "./summit-styles";
import { TeamAvatar } from "./Teams";
import { ProjectLogo } from "./ProjectLogo";
import { cn } from "@/lib/utils";

// Creating or editing a project: what it is, how it was built, where to see
// it, screenshots and the contract. Saved as a draft until published.

export function ProjectEditor({ project }: { project?: ProjectView }) {
  const me = useMe();
  const navigate = useNavigate();
  const refresh = useRefreshProjects();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useMountedRef();
  // The form is kept as a draft per project (or one for a new project), so
  // leaving or reloading the page keeps it. Uploaded image links are part of
  // it, so a screenshot uploaded before a reload is still attached.
  const [draft, setDraft, clearDraft] = useDraft(`hackathon-project:${project?.id ?? "new"}`, {
    form: {
      title: project?.title ?? "",
      tagline: project?.tagline ?? "",
      description: project?.description ?? "",
      builtWith: project?.builtWith ?? [],
      appUrl: project?.appUrl ?? "",
      repoUrl: project?.repoUrl ?? "",
      videoUrl: project?.videoUrl ?? "",
      logo: project?.logo ?? "",
      images: project?.images ?? [],
      chainId: (project?.chainId ?? 0) as 0 | 1983 | 1990,
      contract: project?.contract ?? "",
      projectX: project?.projectX ?? "",
      contact: project?.contact ?? {
        name: me.data?.user?.name ?? "",
        telegram: "",
        discord: "",
        x: "",
      },
      feedback: project?.feedback ?? "",
    },
    // Solo or a team, chosen when the project is created (managed on the
    // project page afterwards).
    teamMode: "solo" as "solo" | "team",
    teamEmails: "",
    fromTeam: "",
  });
  const { form, teamMode, teamEmails, fromTeam } = draft;
  const setForm = fieldSetter(setDraft, "form");
  const setTeamMode = fieldSetter(setDraft, "teamMode");
  const setTeamEmails = fieldSetter(setDraft, "teamEmails");
  const setFromTeam = fieldSetter(setDraft, "fromTeam");
  // One of your standing teams (teams.ts) fills the emails in.
  const myTeams = useMyTeams(!project && !!me.data?.user);
  const standingTeams = myTeams.data?.teams ?? [];
  const chosenTeam = standingTeams.find((x) => x.id === fromTeam);
  const pickTeam = (id: string) => {
    setFromTeam(id);
    const t = standingTeams.find((x) => x.id === id);
    if (!t) return;
    const self = me.data?.user?.id;
    setTeamEmails(
      peopleOf(t)
        .filter((p) => p !== self)
        .map((p) => t.emails[p] ?? p)
        .join("\n"),
    );
  };
  const setContact = (k: keyof typeof form.contact) => (v: string) =>
    setForm((f) => ({ ...f, contact: { ...f.contact, [k]: v } }));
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

  // Uploading screenshots: chosen, dropped or pasted files, a few at a time.
  const [uploading, setUploading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const upload = async (files: FileList | File[]) => {
    setError(null);
    const room = PROJECT_IMAGES_MAX - form.images.length;
    const list = [...files].filter((f) => f.type.startsWith("image/")).slice(0, Math.max(0, room));
    if (!list.length) {
      if (room <= 0) setError(`A project has at most ${PROJECT_IMAGES_MAX} images.`);
      return;
    }
    for (const file of list) {
      const problem = imageFileProblem(file);
      if (problem) {
        setError(problem);
        continue;
      }
      setUploading((n) => n + 1);
      try {
        const url = await uploadProjectImage(file, project?.id);
        setForm((f) =>
          f.images.length < PROJECT_IMAGES_MAX ? { ...f, images: [...f.images, url] } : f,
        );
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };
  // Taking a screenshot off: one uploaded in this session and never saved is
  // deleted now (nothing else uses it), best-effort; one the saved project
  // has is deleted by the server when the project is saved without it.
  const removeImage = (url: string) => {
    set("images")(form.images.filter((x) => x !== url));
    if (!project?.images.includes(url)) void deleteProjectImage(url).catch(() => undefined);
  };
  const move = (from: number, to: number) =>
    setForm((f) => {
      const images = [...f.images];
      const [x] = images.splice(from, 1);
      images.splice(to, 0, x);
      return { ...f, images };
    });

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
      const people = teamEmails
        .split(/[\s,]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (!project && saved && teamMode === "team" && people.length) {
        await projectAction({ action: "invite", id: saved.id, people }).catch((err) =>
          toast.error(`Project created, but the invitations failed: ${(err as Error).message}`),
        );
      }
      clearDraft();
      refresh(saved?.id);
      toast.success(project ? "Project saved" : "Project created as a draft");
      // Not if the user has gone elsewhere while it saved.
      if (saved && mounted.current)
        void navigate({ to: "/hackathons/p/$projectId", params: { projectId: saved.id } });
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
        <Field label="Logo" hint="Square works best. PNG, JPEG, WebP or GIF, up to 3 MB." group>
          <ProjectLogoField
            value={form.logo}
            saved={project?.logo ?? ""}
            title={form.title}
            projectId={project?.id}
            onChange={set("logo")}
          />
        </Field>
        <Field label="Project name">
          <input
            className={inputCls}
            value={form.title}
            onChange={(e) => set("title")(e.target.value)}
            maxLength={120}
            placeholder="Orbit Pay"
          />
        </Field>
        <Field label="Short description" hint="One line shown on cards: what it does, for whom.">
          <input
            className={inputCls}
            value={form.tagline}
            onChange={(e) => set("tagline")(e.target.value)}
            maxLength={200}
            placeholder="Payroll streamed in QUSDC on QIE"
          />
        </Field>
        <Field
          label="Description"
          hint="The problem, what you built, how it works, what's next. Headings, lists, tables, code, links and images all work. At least a couple of sentences to publish."
          group
        >
          <MarkdownEditor
            value={form.description}
            onChange={set("description")}
            maxLength={PROJECT_DESCRIPTION_MAX}
            projectId={project?.id}
            placeholder={"## The problem\n\n## What we built\n\n## How it works\n\n## What's next"}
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
          <Field label="Demo video" hint="YouTube and Vimeo links play on the project page.">
            <input
              className={inputCls}
              value={form.videoUrl}
              onChange={(e) => set("videoUrl")(e.target.value)}
              placeholder="https://youtube.com/…"
            />
          </Field>
          <Field label="Project X (Twitter)">
            <input
              className={inputCls}
              value={form.projectX}
              onChange={(e) => set("projectX")(e.target.value)}
              placeholder="@orbitpay"
            />
          </Field>
        </div>
      </section>

      <section className={cn(card, "space-y-5 p-6")}>
        <h2 className="text-lg font-medium text-foreground">Screenshots</h2>
        <p className="-mt-3 text-sm text-muted-foreground">
          Up to {PROJECT_IMAGES_MAX} images: PNG, JPEG, WebP or GIF, 3 MB each. The first one is the
          cover.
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
                  <span className="absolute left-2 top-2 rounded-full bg-foreground px-2 py-0.5 text-[11px] font-medium text-background">
                    Cover
                  </span>
                )}
                {i > 0 && (
                  <button
                    type="button"
                    onClick={() => move(i, 0)}
                    className="absolute bottom-2 left-2 rounded-full bg-white/90 px-2.5 py-0.5 text-[11.5px] font-medium text-[#0b0b0e] opacity-0 shadow transition group-hover:opacity-100 focus:opacity-100"
                  >
                    Make cover
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Remove image"
                  onClick={() => removeImage(u)}
                  className="absolute right-2 top-2 rounded-full bg-white/90 p-1 text-foreground shadow hover:bg-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        {form.images.length < PROJECT_IMAGES_MAX && (
          <>
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void upload(e.dataTransfer.files);
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-6 py-8 text-center transition",
                dragging
                  ? "border-primary bg-primary/5"
                  : "border-border hover:border-primary/50 hover:bg-surface-2/50",
              )}
            >
              {uploading > 0 ? (
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
              ) : (
                <UploadCloud className="h-6 w-6 text-meta" />
              )}
              <span className="text-sm font-medium text-foreground">
                {uploading > 0 ? "Uploading…" : "Drop screenshots here, or choose files"}
              </span>
              <span className="text-xs text-muted-foreground">
                {PROJECT_IMAGES_MAX - form.images.length} more allowed
              </span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                multiple
                className="sr-only"
                onChange={(e) => {
                  if (e.target.files) void upload(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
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
                placeholder="Or paste an image link: https://…"
                aria-label="Image link"
              />
              <button type="button" onClick={addImage} className={cn(ghostCls, "shrink-0")}>
                <ImagePlus className="h-4 w-4" /> Add
              </button>
            </div>
          </>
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

      {!project && (
        <section className={cn(card, "space-y-4 p-6")}>
          <h2 className="text-lg font-medium text-foreground">Team</h2>
          <div className="flex flex-col gap-2 sm:flex-row">
            {(
              [
                ["solo", User, "Just me", "You can add teammates later."],
                ["team", Users, "A team", "Invite teammates by email now."],
              ] as const
            ).map(([mode, Icon, title, body]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setTeamMode(mode)}
                aria-pressed={teamMode === mode}
                className={cn(
                  "flex flex-1 items-start gap-3 rounded-2xl border p-4 text-left transition",
                  teamMode === mode
                    ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                    : "border-border hover:bg-surface-2/50",
                )}
              >
                <Icon
                  className={cn("mt-0.5 h-5 w-5", teamMode === mode ? "text-primary" : "text-meta")}
                />
                <span>
                  <span className="block text-[15.5px] font-medium text-foreground">{title}</span>
                  <span className="block text-xs text-muted-foreground">{body}</span>
                </span>
              </button>
            ))}
          </div>
          {teamMode === "team" && standingTeams.length > 0 && (
            <Field
              label="Start from one of your teams (optional)"
              hint="Fills the emails in with everyone on that team. Each still accepts on the project page."
            >
              <span className="flex items-center gap-3">
                {chosenTeam && (
                  <TeamAvatar
                    name={chosenTeam.name}
                    color={chosenTeam.color}
                    logo={chosenTeam.logo}
                    className="h-10 w-10 text-xs"
                  />
                )}
                <select
                  className={inputCls}
                  value={fromTeam}
                  onChange={(e) => pickTeam(e.target.value)}
                >
                  <option value="">Choose a team</option>
                  {standingTeams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </span>
            </Field>
          )}
          {teamMode === "team" && (
            <Field
              label="Teammates' emails"
              hint="One per line. Each needs a DevStation Hackathons account and accepts on the project page."
            >
              <textarea
                className={cn(inputCls, "min-h-[90px]")}
                value={teamEmails}
                onChange={(e) => setTeamEmails(e.target.value)}
                placeholder="teammate@example.com"
              />
            </Field>
          )}
        </section>
      )}

      <section className={cn(card, "space-y-5 p-6")}>
        <div>
          <h2 className="text-lg font-medium text-foreground">Builder contact</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Shown on the project page so judges, sponsors and other builders can reach you.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Builder name">
            <input
              className={inputCls}
              value={form.contact.name}
              onChange={(e) => setContact("name")(e.target.value)}
              maxLength={80}
              placeholder="Your name or alias"
            />
          </Field>
          <Field label="Telegram">
            <input
              className={inputCls}
              value={form.contact.telegram}
              onChange={(e) => setContact("telegram")(e.target.value)}
              placeholder="@username"
            />
          </Field>
          <Field label="Discord">
            <input
              className={inputCls}
              value={form.contact.discord}
              onChange={(e) => setContact("discord")(e.target.value)}
              placeholder="username"
            />
          </Field>
          <Field label="X (Twitter)">
            <input
              className={inputCls}
              value={form.contact.x}
              onChange={(e) => setContact("x")(e.target.value)}
              placeholder="@handle"
            />
          </Field>
        </div>
      </section>

      <section className={cn(card, "space-y-3 p-6")}>
        <div>
          <h2 className="text-lg font-medium text-foreground">
            Feedback <span className="text-sm font-normal text-meta">(optional)</span>
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            What worked and what didn't while building on QIE and DevStation. Only your team, and
            the organisers of hackathons you enter, see it.
          </p>
        </div>
        <textarea
          className={cn(inputCls, "min-h-[110px]")}
          value={form.feedback}
          onChange={(e) => set("feedback")(e.target.value)}
          maxLength={3000}
          aria-label="Feedback"
        />
      </section>

      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={save} disabled={busy || uploading > 0} className={buttonCls}>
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

/** Uploading, replacing or removing a project's logo. An upload replaced or
 *  removed before the project is saved is deleted again. */
function ProjectLogoField({
  value,
  saved,
  title,
  projectId,
  onChange,
}: {
  value: string;
  saved: string;
  title: string;
  projectId?: string;
  onChange: (logo: string) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const discard = (url: string) => {
    if (url && url !== saved) void deleteProjectImage(url).catch(() => undefined);
  };
  const upload = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    const problem = imageFileProblem(file);
    if (problem) return setError(problem);
    setUploading(true);
    try {
      const url = await uploadProjectImage(file, projectId);
      discard(value);
      onChange(url);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-4">
        <div className="relative">
          <ProjectLogo logo={value} title={title} className="h-20 w-20 text-2xl" />
          {uploading && (
            <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/40">
              <Loader2 className="h-5 w-5 animate-spin text-white" />
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <label
            className={cn(
              ghostCls,
              "cursor-pointer",
              uploading && "pointer-events-none opacity-60",
            )}
          >
            <UploadCloud className="h-4 w-4" />
            {uploading ? "Uploading…" : value ? "Change logo" : "Upload logo"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="sr-only"
              disabled={uploading}
              onChange={(e) => {
                void upload(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          {value && !uploading && (
            <button
              type="button"
              onClick={() => {
                discard(value);
                onChange("");
              }}
              className={ghostCls}
            >
              <Trash2 className="h-4 w-4" /> Remove
            </button>
          )}
        </div>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
