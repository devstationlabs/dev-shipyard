import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Check } from "lucide-react";
import { Field, buttonCls, ghostCls, inputCls } from "@/components/hackathons/bits";
import { teamAction, useRefreshTeams, type TeamView } from "@/lib/hackathons/client";
import {
  TEAM_COLORS,
  TEAM_COLOR_NAMES,
  teamInputSchema,
  type TeamColor,
} from "@/lib/hackathons/teams";
import { initials } from "@/lib/users/client";
import { cn } from "@/lib/utils";
import { card } from "./summit-styles";

// Standing teams' building blocks (lib/hackathons/teams.ts): the avatar, and
// the form that creates a team or changes its name, bio and colour.

export function TeamAvatar({
  name,
  color,
  className,
}: {
  name: string;
  color: TeamColor | string;
  className?: string;
}) {
  const bg = TEAM_COLORS[color as TeamColor] ?? TEAM_COLORS.orange;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-2xl font-semibold text-white shadow-sm",
        className ?? "h-11 w-11 text-sm",
      )}
      style={{ background: bg }}
      aria-hidden
    >
      {initials(name) || "T"}
    </span>
  );
}

/** Create a team, or (given one) change its details. */
export function TeamForm({ team, onSaved }: { team?: TeamView; onSaved?: () => void }) {
  const navigate = useNavigate();
  const refresh = useRefreshTeams();
  const [name, setName] = useState(team?.name ?? "");
  const [bio, setBio] = useState(team?.bio ?? "");
  const [color, setColor] = useState<TeamColor>((team?.color as TeamColor) ?? "orange");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError(null);
    const parsed = teamInputSchema.safeParse({ name, bio, color });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setBusy(true);
    try {
      const saved = await teamAction(
        team
          ? { action: "update", id: team.id, team: parsed.data }
          : { action: "create", team: parsed.data },
      );
      toast.success(team ? "Team saved" : `${parsed.data.name} is ready`);
      refresh(saved?.id);
      if (onSaved) onSaved();
      else if (saved)
        void navigate({ to: "/hackathons/teams/$teamId", params: { teamId: saved.id } });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn(card, "space-y-5 p-6 sm:p-8")}>
      <div className="flex items-center gap-4">
        <TeamAvatar name={name || "Team"} color={color} className="h-14 w-14 text-base" />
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
      <Field label="Avatar colour" group>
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
        <button onClick={save} disabled={busy} className={buttonCls}>
          {team ? "Save team" : "Create team"}
        </button>
        {team && onSaved && (
          <button onClick={onSaved} disabled={busy} className={ghostCls}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
