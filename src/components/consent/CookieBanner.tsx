import { useEffect, useState } from "react";
import { useConsent } from "@/lib/consent";
import { cn } from "@/lib/utils";

// The cookie notice: Accept all, Reject all, or Manage preferences. Shown
// until a choice is made, and again from "Cookie preferences" in the account
// sheet. Light on purpose, in both themes, so it reads as a notice rather than
// part of the app.

export function CookieBanner() {
  const { consent, loaded, managing, load, decide, manage } = useConsent();
  const [prefs, setPrefs] = useState(true);

  useEffect(() => load(), [load]);
  useEffect(() => {
    if (managing) setPrefs(consent?.preferences ?? true);
  }, [managing, consent]);

  if (!loaded || (consent && !managing)) return null;

  return (
    <div
      role="dialog"
      aria-label="Cookie preferences"
      className="fixed inset-x-0 bottom-0 z-[70] sm:bottom-4 sm:left-4 sm:right-auto sm:max-w-md"
    >
      <div className="ds-sheet agent-glass rounded-t-[20px] border border-border px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5 text-muted-foreground shadow-2xl shadow-black/50 sm:rounded-[20px] sm:pb-5">
        <p className="text-[13.5px] leading-6">
          DevStation uses the cookies it needs to work, and with your consent a few that remember
          your preferences, like your theme. No analytics, advertising or tracking. Learn more in
          our{" "}
          <a
            href="/agent/cookies"
            className="font-medium text-primary underline underline-offset-2"
          >
            cookie policy
          </a>
          .
        </p>

        {managing && (
          <div className="mt-4 space-y-3 rounded-xl border border-border bg-background/60 p-4">
            <Toggle
              title="Essential"
              text="Keeps you signed in, keeps your projects in this browser and remembers this choice. Always on."
              checked
              disabled
            />
            <Toggle
              title="Preferences"
              text="Remembers your theme, the model and mode you last picked, and the chat's width."
              checked={prefs}
              onChange={setPrefs}
            />
            <p className="text-[12px] leading-5 text-meta">
              DevStation uses no analytics, advertising or tracking cookies.
            </p>
          </div>
        )}

        <div className="mt-4 grid grid-cols-2 gap-3">
          {managing ? (
            <>
              <button
                onClick={() => manage(false)}
                className="rounded-full border border-border py-2 text-[13.5px] font-medium text-foreground hover:bg-surface-2"
              >
                Cancel
              </button>
              <button
                onClick={() => decide(prefs)}
                className="rounded-full bg-foreground py-2 text-[13.5px] font-medium text-background hover:opacity-90"
              >
                Save choices
              </button>
            </>
          ) : (
            <>
              <button
                onClick={() => decide(true)}
                className="rounded-full bg-foreground py-2 text-[13.5px] font-medium text-background hover:opacity-90"
              >
                Accept all
              </button>
              <button
                onClick={() => decide(false)}
                className="rounded-full bg-foreground py-2 text-[13.5px] font-medium text-background hover:opacity-90"
              >
                Reject all
              </button>
            </>
          )}
        </div>
        {!managing && (
          <button
            onClick={() => manage(true)}
            className="mx-auto mt-3 block text-[13px] font-medium text-muted-foreground hover:text-foreground"
          >
            Manage preferences
          </button>
        )}
      </div>
    </div>
  );
}

function Toggle({
  title,
  text,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  text: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: (v: boolean) => void;
}) {
  return (
    <label className={cn("flex items-start gap-3", disabled ? "cursor-default" : "cursor-pointer")}>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-medium text-foreground">{title}</span>
        <span className="block text-[12.5px] leading-5 text-muted-foreground">{text}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={() => onChange?.(!checked)}
        className={cn(
          "mt-0.5 flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition",
          checked ? "bg-primary" : "bg-surface-2 ring-1 ring-inset ring-border",
          disabled && "opacity-50",
        )}
      >
        <span
          className={cn(
            "h-5 w-5 rounded-full bg-white shadow transition",
            checked && "translate-x-5",
          )}
        />
      </button>
    </label>
  );
}
