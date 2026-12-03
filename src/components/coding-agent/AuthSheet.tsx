import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { LogoMark } from "@/components/shared/Logo";
import {
  ResetForm,
  SignInForm,
  SignUpForm,
  VerifyForm,
  type AuthStep,
} from "@/components/hackathon-app/AuthForms";
import { useAuth } from "@/hooks/useAuth";
import { Modal } from "./primitives";

// Sign in to the Coding Agent with a DevStation account: the same account,
// the same forms and the same emailed code as hackathon.devstation.online.
// Shown here rather than linking to the hackathon site, because the session
// cookie is per host: signing in there would not sign you in here.

type Mode =
  | { kind: "signin" }
  | { kind: "signup" }
  | { kind: "verify"; email: string }
  | { kind: "forgot"; email?: string };

const TITLES: Record<Mode["kind"], { title: string; subtitle: string }> = {
  signin: {
    title: "Sign in to DevStation",
    subtitle: "Use your DevStation account, the same one as DevStation Hackathons.",
  },
  signup: {
    title: "Create your DevStation account",
    subtitle: "One free account for the Coding Agent and every DevStation hackathon.",
  },
  verify: { title: "Check your email", subtitle: "" },
  forgot: { title: "Reset your password", subtitle: "We will email you a code." },
};

export function AuthSheet({ onClose }: { onClose: () => void }) {
  const refresh = useAuth((s) => s.refresh);
  const [mode, setMode] = useState<Mode>({ kind: "signin" });

  const flow = (step: AuthStep) => {
    if (step.to === "verify") setMode({ kind: "verify", email: step.email });
    else if (step.to === "forgot") setMode({ kind: "forgot", email: step.email });
    else void refresh().then(onClose);
  };

  const { title, subtitle } = TITLES[mode.kind];

  return (
    <Modal onClose={onClose}>
      {mode.kind !== "signin" && (
        <button
          onClick={() => setMode({ kind: "signin" })}
          className="mb-2 inline-flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Back to sign in
        </button>
      )}
      <div className="flex flex-col items-center pb-2 pt-1 text-center">
        <LogoMark className="h-11 w-11" />
        <p className="mt-3 text-[19.5px] font-semibold tracking-tight text-foreground">{title}</p>
        <p className="mt-1 max-w-xs text-[13px] leading-5 text-muted-foreground">
          {mode.kind === "verify" ? (
            <>
              We sent a 6-digit code to{" "}
              <span className="font-medium text-foreground">{mode.email}</span>. Enter it to confirm
              your email.
            </>
          ) : (
            subtitle
          )}
        </p>
      </div>

      <div className="mt-4">
        {mode.kind === "signin" && <SignInForm flow={flow} />}
        {mode.kind === "signup" && <SignUpForm flow={flow} />}
        {mode.kind === "verify" && <VerifyForm email={mode.email} flow={flow} />}
        {mode.kind === "forgot" && <ResetForm initialEmail={mode.email} flow={flow} />}
      </div>

      {(mode.kind === "signin" || mode.kind === "signup") && (
        <p className="mt-5 border-t border-border pt-4 text-center text-[13px] text-muted-foreground">
          {mode.kind === "signin" ? "New here? " : "Already have an account? "}
          <button
            onClick={() => setMode({ kind: mode.kind === "signin" ? "signup" : "signin" })}
            className="font-medium text-primary hover:underline"
          >
            {mode.kind === "signin" ? "Create an account" : "Sign in"}
          </button>
        </p>
      )}
    </Modal>
  );
}
