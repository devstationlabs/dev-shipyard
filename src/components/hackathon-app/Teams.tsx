import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Check, Loader2, Trash2, UploadCloud } from "lucide-react";
import { Field, buttonCls, ghostCls, inputCls } from "@/components/hackathons/bits";
import {
  deleteProjectImage,
  teamAction,
  uploadProjectImage,
  useRefreshTeams,
  type TeamView,
} from "@/lib/hackathons/client";
import { IMAGE_MAX_BYTES, IMAGE_TYPES } from "@/lib/hackathons/projects";
import {
  TEAM_COLORS,
  TEAM_COLOR_NAMES,
  TEAM_ROLES,
  TEAM_ROLE_MAX,
  teamInputSchema,
  type TeamColor,
} from "@/lib/hackathons/teams";
import { initials } from "@/lib/users/client";
import { cn } from "@/lib/utils";
import { fieldSetter, useDraft } from "@/hooks/useDraft";
import { useMountedRef } from "@/hooks/useMountedRef";
import { card } from "./summit-styles";

// Standing teams' building blocks (lib/hackathons/teams.ts): the avatar (the
// team's logo, or its colour and initials), the role picker, and the form
// that creates a team or changes its name, bio, colour and logo.

export function TeamAvatar({
  name,
  color,
  logo,
  className,
}: {
  name: string;
  color: TeamColor | string;
  /** An uploaded image's address; the colour and initials show without one
   *  (or if it fails to load). */
  logo?: string;
  className?: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const bg = TEAM_COLORS[color as TeamColor] ?? TEAM_COLORS.orange;
  const box = cn(
    "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-2xl font-semibold text-white shadow-sm",
    className ?? "h-11 w-11 text-sm",
  );
  if (logo && broken !== logo)
    return (
      <span className={cn(box, "bg-surface-2")} aria-hidden>
        <img
          src={logo}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setBroken(logo)}
          className="h-full w-full object-cover"
        />
      </span>
    );
  return (
    <span className={box} style={{ background: bg }} aria-hidden>
      {initials(name) || "T"}
    </span>
  );
}

/** A small label with someone's role on a team. */
export function RoleChip({ role, className }: { role: string; className?: string }) {
  if (!role) return null;
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center truncate rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-muted-foreground",
        className,
      )}
    >
      {role}
    </span>
  );
}

const OTHER = "__other";

/** Choose a role: the common ones, or "Other" and type one in. */
export function RolePicker({
  value,
  onChange,
  options = TEAM_ROLES,
  label = "Role",
  autoFocus,
}: {
  value: string;
  onChange: (role: string) => void;
  options?: readonly string[];
  label?: string;
  autoFocus?: boolean;
}) {
  const [custom, setCustom] = useState(!!value && !options.includes(value));
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row">
      <select
        className={cn(inputCls, custom ? "sm:w-36 sm:shrink-0" : "")}
        value={custom ? OTHER : value}
        aria-label={label}
        autoFocus={autoFocus}
        onChange={(e) => {
          const v = e.target.value;
          if (v === OTHER) {
            setCustom(true);
            onChange("");
          } else {
            setCustom(false);
            onChange(v);
          }
        }}
      >
        <option value="" disabled>
          Choose a role
        </option>
        {options.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
        <option value={OTHER}>Other…</option>
      </select>
      {custom && (
        <input
          className={inputCls}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={TEAM_ROLE_MAX}
          placeholder="Their role"
          aria-label={`${label}: other`}
          autoFocus
        />
      )}
    </div>
  );
}

/** The logo field: a square preview, a place to drop or choose an image, and
 *  a way to take it off. Uploads go to api/project-images with no project
 *  (the team may not exist yet). `saved` is the logo the team has stored: an
 *  upload replaced or removed before saving is deleted here, best-effort
 *  (nothing else uses it); the stored one is deleted by the server when the
 *  team is saved without it. */
export function LogoUploader({
  value,
  saved,
  name,
  color,
  onChange,
  onUploading,
}: {
  value: string;
  saved: string;
  name: string;
  color: TeamColor;
  onChange: (logo: string) => void;
  onUploading?: (busy: boolean) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const discard = (url: string) => {
    if (url && url !== saved) void deleteProjectImage(url).catch(() => undefined);
  };
  const upload = async (files: FileList | File[]) => {
    setError(null);
    const file = [...files][0];
    if (!file) return;
    if (!(IMAGE_TYPES as readonly string[]).includes(file.type))
      return setError("Use a PNG, JPEG, WebP or GIF image.");
    if (file.size > IMAGE_MAX_BYTES) return setError(`${file.name} is over 3 MB.`);
    setUploading(true);
    onUploading?.(true);
    try {
      const url = await uploadProjectImage(file);
      discard(value);
      onChange(url);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
      onUploading?.(false);
    }
  };
  const remove = () => {
    discard(value);
    onChange("");
  };

  return (
    <div className="space-y-2">
      <div className="flex items-stretch gap-4">
        <div className="relative h-24 w-24 shrink-0">
          <TeamAvatar
            name={name || "Team"}
            color={color}
            logo={value}
            className="h-24 w-24 text-2xl"
          />
          {uploading && (
            <span className="absolute inset-0 flex items-center justify-center rounded-2xl bg-black/40">
              <Loader2 className="h-6 w-6 animate-spin text-white" />
            </span>
          )}
        </div>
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
            "flex min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed px-4 py-3 text-center transition",
            dragging
              ? "border-primary bg-primary/5"
              : "border-border hover:border-primary/50 hover:bg-surface-2/50",
            uploading && "pointer-events-none opacity-70",
          )}
        >
          {uploading ? (
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          ) : (
            <UploadCloud className="h-5 w-5 text-meta" />
          )}
          <span className="text-sm font-medium text-foreground">
            {uploading
              ? "Uploading…"
              : value
                ? "Drop a new logo, or choose a file"
                : "Drop a logo here, or choose a file"}
          </span>
          <span className="text-xs text-muted-foreground">
            PNG, JPEG, WebP or GIF, up to 3 MB. Shown cropped to a square.
          </span>
          <input
            type="file"
            accept={IMAGE_TYPES.join(",")}
            className="sr-only"
            disabled={uploading}
            onChange={(e) => {
              if (e.target.files) void upload(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {value && !uploading && (
        <button type="button" onClick={remove} className={cn(ghostCls, "px-3 py-1 text-xs")}>
          <Trash2 className="h-3.5 w-3.5" /> Remove
        </button>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

/** Create a team, or (given one) change its details. */
export function TeamForm({ team, onSaved }: { team?: TeamView; onSaved?: () => void }) {
  const navigate = useNavigate();
  const refresh = useRefreshTeams();
  const mounted = useMountedRef();
  // Kept as a draft per team (or one for a new team) so leaving or reloading
  // the page does not lose it. An uploaded logo's link is part of it.
  const [draft, setDraft, clearDraft] = useDraft(`hackathon-team:${team?.id ?? "new"}`, {
    name: team?.name ?? "",
    bio: team?.bio ?? "",
    color: (team?.color as TeamColor) ?? "orange",
    logo: team?.logo ?? "",
  });
  const { name, bio, color, logo } = draft;
  const setName = fieldSetter(setDraft, "name");
  const setBio = fieldSetter(setDraft, "bio");
  const setColor = fieldSetter(setDraft, "color");
  const setLogo = fieldSetter(setDraft, "logo");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError(null);
    const parsed = teamInputSchema.safeParse({ name, bio, color, logo });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setBusy(true);
    try {
      const saved = await teamAction(
        team
          ? { action: "update", id: team.id, team: parsed.data }
          : { action: "create", team: parsed.data },
      );
      clearDraft();
      toast.success(team ? "Team saved" : `${parsed.data.name} is ready`);
      refresh(saved?.id);
      if (onSaved) onSaved();
      // Not if the user has gone elsewhere while it saved.
      else if (saved && mounted.current)
        void navigate({ to: "/hackathons/teams/$teamId", params: { teamId: saved.id } });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = () => {
    // A logo uploaded and never saved is not used anywhere.
    if (logo && logo !== (team?.logo ?? "")) void deleteProjectImage(logo).catch(() => undefined);
    clearDraft();
    onSaved?.();
  };

  return (
    <div className={cn(card, "space-y-5 p-6 sm:p-8")}>
      <div className="flex items-center gap-4">
        <TeamAvatar
          name={name || "Team"}
          color={color}
          logo={logo}
          className="h-14 w-14 text-base"
        />
        <div className="min-w-0 text-sm text-muted-foreground">
          {name.trim() ? (
            <span className="block truncate text-lg font-medium text-foreground">
              {name.trim()}
            </span>
          ) : (
            <span className="block text-lg font-medium text-meta">Your team's name</span>
          )}
          {bio.trim() || "A line about the team"}
        </div>
      </div>
      <Field label="Team name" hint="2 to 40 characters. Each of your teams needs its own name.">
        <input
          className={inputCls}
          value={name}
          onChange={(v) => setName(v.target.value)}
          maxLength={40}
          placeholder="Orbit Labs"
          autoFocus={!team}
        />
      </Field>
      <Field label="Short bio (optional)" hint={`${bio.length}/160`}>
        <textarea
          className={cn(inputCls, "min-h-[70px]")}
          value={bio}
          onChange={(v) => setBio(v.target.value)}
          maxLength={160}
          placeholder="What you build together"
        />
      </Field>
      <Field label="Logo (optional)" group>
        <LogoUploader
          value={logo}
          saved={team?.logo ?? ""}
          name={name}
          color={color}
          onChange={setLogo}
          onUploading={setUploading}
        />
      </Field>
      <Field
        label="Avatar colour"
        hint={logo ? "Shown wherever the logo cannot be." : undefined}
        group
      >
        <div className="flex flex-wrap gap-2">
          {TEAM_COLOR_NAMES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={c}
              aria-pressed={color === c}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full ring-offset-2 ring-offset-surface transition",
                color === c && "ring-2 ring-foreground",
              )}
              style={{ background: TEAM_COLORS[c] }}
            >
              {color === c && <Check className="h-4 w-4 text-white" />}
            </button>
          ))}
        </div>
      </Field>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button onClick={save} disabled={busy || uploading} className={buttonCls}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {team ? "Save team" : "Create team"}
        </button>
        {team && onSaved && (
          <button onClick={cancel} disabled={busy} className={ghostCls}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
