import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { ResizeHandle } from "@/components/layout/ResizeHandle";
import { useResizable } from "@/hooks/useResizable";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Circle,
  Hammer,
  Lightbulb,
  Loader2,
  RotateCcw,
  Rocket,
  Sparkles,
  Wand2,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { SolidityEditor } from "@/components/editor/SolidityEditor";
import { useTransactions } from "@/lib/tx-tracker";
import { DeployPanel } from "@/components/editor/DeployPanel";
import { compile, DEFAULT_SOLC_VERSION, type CompileOutput } from "@/lib/compiler";
import { chatStream } from "@/lib/ai";
import { getTutorial } from "@/lib/tutorials/content";
import { allPass, checkCompile } from "@/lib/tutorials/check";
import { EXPLAIN_SYSTEM, numbered, parseLineNotes, type LineNote } from "@/lib/tutorials/explain";
import { useTutorialProgress } from "@/lib/tutorials/progress";
import type { Tutorial, TutorialStep } from "@/lib/tutorials/types";
import { useNetworkPref } from "@/lib/active-chain";
import { qieTestnet } from "@/lib/chains";
import { cn } from "@/lib/utils";
import { LogoLoader } from "@/components/shared/LogoLoader";
import { WorkspaceTab } from "@/components/learn/Workspace";

// One tutorial: the lesson on the left, the editor on the right. A step is
// done when its check passes (read from the compiled contract, or the deploy
// confirmed on chain) and its question is answered correctly.

/** One shared empty list, so a tutorial with no deploys keeps a stable value. */
const EMPTY_LIST: string[] = [];

export const Route = createFileRoute("/learn/$tutorialId")({
  loader: ({ params }) => {
    const t = getTutorial(params.tutorialId);
    if (!t) throw notFound();
    return { title: t.title };
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.title ?? "Tutorial"}: DevStation` }],
  }),
  component: TutorialPage,
});

const FILE = "Lesson.sol";
const AUTO_COMPILE_MS = 900;

function TutorialPage() {
  const { tutorialId } = Route.useParams();
  const tutorial = getTutorial(tutorialId)!;
  const hydrated = useTutorialProgress((s) => s.hydrated);
  const hydrate = useTutorialProgress((s) => s.hydrate);
  useEffect(() => hydrate(), [hydrate]);
  if (!hydrated) {
    return <LogoLoader label="Loading tutorial…" className="min-h-[60vh]" />;
  }
  return <Player key={tutorial.id} tutorial={tutorial} />;
}

function Player({ tutorial }: { tutorial: Tutorial }) {
  const store = useTutorialProgress();
  const saved = store.get(tutorial.id);
  const setPreferred = useNetworkPref((s) => s.setPreferred);

  // Tutorials run on testnet: switch someone who never chose a network.
  useEffect(() => {
    try {
      if (localStorage.getItem("devstation-network-pref") === null) setPreferred(qieTestnet.id);
    } catch {
      /* the deploy panel still targets testnet */
    }
  }, [setPreferred]);

  const firstOpen = tutorial.steps.findIndex((s) => !saved.done.includes(s.id));
  const [index, setIndex] = useState(firstOpen === -1 ? tutorial.steps.length - 1 : firstOpen);
  const step = tutorial.steps[index];
  const [code, setCodeState] = useState(saved.code ?? tutorial.steps[0].starter ?? "");
  const [result, setResult] = useState<CompileOutput | null>(null);
  const [compiling, setCompiling] = useState(false);
  const deployed = saved.deployed ?? EMPTY_LIST;
  const markDeployed = (name: string) => store.deploy(tutorial.id, name);
  // A deploy sent from this tutorial that confirmed while the page was away
  // (or the panel closed) still completes the step.
  const origin = `tutorial:${tutorial.id}`;
  const txs = useTransactions((s) => s.items);
  useEffect(() => {
    for (const t of txs) {
      if (t.origin === origin && t.kind === "deploy" && t.status === "success") {
        const name = t.title.replace(/^Deploy /, "");
        if (!deployed.includes(name)) markDeployed(name);
      }
    }
    // markDeployed is a plain helper recreated each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txs, origin, deployed]);
  const [deployOpen, setDeployOpen] = useState(false);
  const [gotoLine, setGotoLine] = useState<{ line: number; nonce: number }>();
  const [tab, setTab] = useState<"check" | "explain">("check");

  const setCode = (v: string) => {
    setCodeState(v);
    store.setCode(tutorial.id, v);
  };

  // ── compile, automatically shortly after typing stops ──
  const compileSeq = useRef(0);
  const runCompile = useCallback(async (source: string) => {
    const seq = ++compileSeq.current;
    setCompiling(true);
    try {
      const out = await compile({
        sources: { [FILE]: source },
        version: DEFAULT_SOLC_VERSION,
        mainFile: FILE,
      });
      if (seq === compileSeq.current) setResult(out);
    } catch (e) {
      if (seq === compileSeq.current) {
        toast.error(e instanceof Error ? e.message : "The compiler failed");
      }
    } finally {
      if (seq === compileSeq.current) setCompiling(false);
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void runCompile(code), AUTO_COMPILE_MS);
    return () => clearTimeout(t);
  }, [code, runCompile]);

  // ── the step's state ──
  const checks = useMemo(() => {
    const items = checkCompile(step.check, result);
    if (step.check.kind === "deploy") {
      items.push({
        label: `Deployed ${step.check.contract} on QIE Testnet`,
        ok: deployed.includes(step.check.contract),
      });
    }
    return items;
  }, [step, result, deployed]);
  const codeOk = allPass(checks);
  const answer = saved.answers[step.id];
  const quizOk = answer === step.quiz.answer;
  const stepDone = saved.done.includes(step.id);

  useEffect(() => {
    if (codeOk && quizOk && !stepDone) {
      store.complete(tutorial.id, step.id);
      toast.success(`Step ${index + 1} done: ${step.title}`);
    }
  }, [codeOk, quizOk, stepDone, store, tutorial.id, step.id, step.title, index]);

  const finished = tutorial.steps.every((s) => saved.done.includes(s.id));
  // Both remembered per browser, like the tutorials workspace.
  const lessonW = useResizable("devstation-lesson-w", 400, 280, 720);
  const outH = useResizable("devstation-lesson-out-h", 220, 96, 640);
  const canOpen = (i: number) => i === 0 || saved.done.includes(tutorial.steps[i - 1].id);

  const diagnostics = useMemo(
    () => (result ? [...result.errors, ...result.warnings].filter((e) => e.sourceLocation) : []),
    [result],
  );

  return (
    <div
      className="flex min-h-screen flex-col lg:h-screen lg:flex-row"
      style={{ "--lesson-w": `${lessonW.size}px`, "--out-h": `${outH.size}px` } as CSSProperties}
    >
      {/* ── Lesson ── */}
      <aside className="flex flex-col border-b border-border bg-surface lg:h-full lg:w-[var(--lesson-w)] lg:shrink-0 lg:overflow-y-auto lg:border-b-0 lg:border-r">
        <div className="border-b border-border px-5 py-4">
          <Link
            to="/learn"
            className="inline-flex items-center gap-1 font-mono text-[11px] text-meta hover:text-primary"
          >
            <ArrowLeft className="h-3 w-3" /> All tutorials
          </Link>
          <h1 className="mt-2 font-mono text-lg font-semibold text-foreground">{tutorial.title}</h1>
          <p className="mt-0.5 text-xs text-muted-foreground">{tutorial.outcome}</p>
          <ol className="mt-3 flex gap-1.5" aria-label="Steps">
            {tutorial.steps.map((s, i) => {
              const done = saved.done.includes(s.id);
              return (
                <li key={s.id} className="flex-1">
                  <button
                    onClick={() => canOpen(i) && setIndex(i)}
                    disabled={!canOpen(i)}
                    title={canOpen(i) ? s.title : "Finish the step before"}
                    aria-current={i === index ? "step" : undefined}
                    className={cn(
                      "h-1.5 w-full rounded transition",
                      done ? "bg-success" : i === index ? "bg-primary" : "bg-surface-2",
                      canOpen(i) ? "cursor-pointer" : "cursor-not-allowed",
                    )}
                  />
                </li>
              );
            })}
          </ol>
        </div>

        <div className="flex-1 space-y-4 px-5 py-4">
          <div>
            <p className="font-mono text-[10.5px] uppercase tracking-wider text-meta">
              Step {index + 1} of {tutorial.steps.length}
            </p>
            <h2 className="mt-1 font-mono text-sm font-semibold text-foreground">{step.title}</h2>
          </div>
          {step.body.map((p, i) => (
            <p key={i} className="text-[13px] leading-relaxed text-muted-foreground">
              <Rich text={p} />
            </p>
          ))}

          <div className="rounded border border-primary/40 bg-primary/5 px-3 py-2.5">
            <p className="font-mono text-[10.5px] uppercase tracking-wider text-primary">
              Your task
            </p>
            <p className="mt-0.5 text-[13px] text-foreground">{step.task}</p>
            {step.hint && !codeOk && (
              <p className="mt-1.5 flex gap-1.5 text-[11px] text-muted-foreground">
                <Lightbulb className="mt-0.5 h-3 w-3 shrink-0 text-warning" /> {step.hint}
              </p>
            )}
          </div>

          <ul className="space-y-1" aria-label="Checks">
            {checks.map((c) => (
              <li key={c.label} className="flex items-center gap-2 font-mono text-[11px]">
                {c.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                ) : (
                  <Circle className="h-3.5 w-3.5 text-meta" />
                )}
                <span className={c.ok ? "text-foreground" : "text-muted-foreground"}>
                  {c.label}
                </span>
              </li>
            ))}
          </ul>

          <QuizCard
            step={step}
            answer={answer}
            onAnswer={(choice) => store.answer(tutorial.id, step.id, choice)}
          />

          {!stepDone && (codeOk || answer !== undefined) && (
            // Next unlocks when the code passes every check AND the question
            // is answered correctly: say which one is still missing, so a
            // greyed-out button never looks like a bug.
            <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-[12px] leading-relaxed text-foreground">
              {!codeOk ? (
                <>
                  <span className="font-semibold">Still to do:</span>{" "}
                  {checks
                    .filter((c) => !c.ok)
                    .map((c) => todoOf(c.label))
                    .join(", ")}
                  .{" "}
                  {step.check.kind === "compile"
                    ? "Edit Lesson.sol (it compiles on its own), or use Show solution."
                    : "Finish the deploy on the right."}
                </>
              ) : (
                <>
                  <span className="font-semibold">Almost there:</span> answer the quick check
                  correctly to unlock the next step.
                </>
              )}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {!codeOk && step.check.kind === "compile" && (
              <button
                onClick={() => setCode(step.solution)}
                className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground hover:border-primary hover:text-primary"
              >
                <Wand2 className="h-3 w-3" /> Show solution
              </button>
            )}
            {index < tutorial.steps.length - 1 ? (
              <button
                onClick={() => setIndex(index + 1)}
                disabled={!stepDone}
                title={stepDone ? undefined : "Finish this step's task and quick check first"}
                className="ml-auto inline-flex items-center gap-1 rounded bg-primary px-3 py-1.5 font-mono text-[11px] font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
              >
                Next step <ArrowRight className="h-3 w-3" />
              </button>
            ) : (
              finished && (
                <span className="ml-auto inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-success">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Tutorial complete
                </span>
              )
            )}
          </div>

          {finished && (
            <div className="rounded border border-success/40 bg-success/5 p-3 text-[12px] text-foreground">
              Well done: {tutorial.outcome}{" "}
              <Link to="/learn" className="text-primary hover:underline">
                Pick the next tutorial
              </Link>{" "}
              or open it in the{" "}
              <Link to="/launchkit/editor" className="text-primary hover:underline">
                full editor
              </Link>
              .
            </div>
          )}

          <button
            onClick={() => {
              store.reset(tutorial.id);
              setCodeState(tutorial.steps[0].starter ?? "");
              setIndex(0);
            }}
            className="inline-flex items-center gap-1 font-mono text-[10.5px] text-meta hover:text-destructive"
          >
            <RotateCcw className="h-3 w-3" /> Start this tutorial over
          </button>
        </div>
      </aside>
      <ResizeHandle
        axis="x"
        label="Resize the lesson panel"
        size={lessonW.size}
        onSize={lessonW.set}
        onReset={lessonW.reset}
        min={lessonW.min}
        max={lessonW.max}
      />

      {/* ── Editor ── */}
      <section className="flex min-h-[70vh] min-w-0 flex-1 flex-col lg:h-full">
        {/* Tabs, as in an IDE: Home (the workspace) and the lesson's file. */}
        <div className="flex items-end gap-px overflow-x-auto border-b border-border bg-surface px-2 pt-1.5">
          <WorkspaceTab kind="home" label="Home" to="/learn" />
          <WorkspaceTab kind="file" label={FILE} active />
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-background px-3 py-2">
          <span className="font-mono text-[11px] text-meta">{FILE}</span>
          <span className="font-mono text-[10.5px] text-meta">
            {compiling ? (
              <span className="inline-flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" /> compiling
              </span>
            ) : result?.status === "success" ? (
              <span className="text-success">compiled</span>
            ) : result ? (
              <span className="text-destructive">
                {result.errors.length} error{result.errors.length === 1 ? "" : "s"}
              </span>
            ) : null}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={() => void runCompile(code)}
              className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 font-mono text-[11px] text-foreground hover:border-primary hover:text-primary"
            >
              <Hammer className="h-3 w-3" /> Compile
            </button>
            <button
              onClick={() => setTab("explain")}
              className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 font-mono text-[11px] text-foreground hover:border-primary hover:text-primary"
            >
              <Sparkles className="h-3 w-3" /> Explain with AI
            </button>
            {step.check.kind === "deploy" && (
              <button
                onClick={() => setDeployOpen(true)}
                disabled={result?.status !== "success"}
                className="inline-flex items-center gap-1 rounded bg-primary px-3 py-1 font-mono text-[11px] font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
              >
                <Rocket className="h-3 w-3" /> Deploy
              </button>
            )}
          </div>
        </div>

        <div className="h-[50vh] min-h-[320px] lg:h-auto lg:flex-1">
          <SolidityEditor
            value={code}
            filename={FILE}
            onChange={setCode}
            diagnostics={diagnostics}
            gotoLine={gotoLine}
          />
        </div>

        <ResizeHandle
          axis="y"
          invert
          label="Resize the compiler panel"
          size={outH.size}
          onSize={outH.set}
          onReset={outH.reset}
          min={outH.min}
          max={outH.max}
        />
        <div className="flex max-h-[42vh] min-h-[180px] flex-col border-t border-border bg-surface lg:h-[var(--out-h)] lg:max-h-[75vh] lg:min-h-[96px] lg:shrink-0">
          <div className="flex gap-1 border-b border-border px-3 pt-2">
            {(["check", "explain"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={cn(
                  "rounded-t px-3 py-1.5 font-mono text-[11px]",
                  tab === t
                    ? "border border-b-0 border-border bg-background text-foreground"
                    : "text-meta hover:text-foreground",
                )}
              >
                {t === "check" ? "Compiler" : "Explain with AI"}
              </button>
            ))}
          </div>
          <div className="flex-1 overflow-y-auto p-3">
            {tab === "check" ? (
              <CompilerOutput result={result} />
            ) : (
              <Explainer code={code} onGoto={(line) => setGotoLine({ line, nonce: Date.now() })} />
            )}
          </div>
        </div>
      </section>

      {deployOpen && result?.status === "success" && (
        <DeployPanel
          contracts={result.contracts}
          chainId={qieTestnet.id}
          compilerVersion={DEFAULT_SOLC_VERSION}
          standardJsonInput={result.standardJsonInput}
          onClose={() => setDeployOpen(false)}
          onLog={() => {}}
          onDeployed={(_, name) => markDeployed(name)}
          origin={origin}
        />
      )}
    </div>
  );
}

/** `code` and **bold** in lesson text. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("`") ? (
          <code
            key={i}
            className="rounded bg-background px-1 py-0.5 font-mono text-[12px] text-foreground"
          >
            {p.slice(1, -1)}
          </code>
        ) : p.startsWith("**") ? (
          <strong key={i} className="text-foreground">
            {p.slice(2, -2)}
          </strong>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

function QuizCard({
  step,
  answer,
  onAnswer,
}: {
  step: TutorialStep;
  answer: number | undefined;
  onAnswer: (choice: number) => void;
}) {
  const [picked, setPicked] = useState<number | undefined>(answer);
  useEffect(() => setPicked(answer), [step.id, answer]);
  const answered = answer !== undefined;
  const right = answer === step.quiz.answer;
  return (
    <fieldset className="rounded border border-border bg-background/60 p-3">
      <legend className="px-1 font-mono text-[10.5px] uppercase tracking-wider text-meta">
        Quick check
      </legend>
      <p className="text-[13px] text-foreground">{step.quiz.question}</p>
      <div className="mt-2 space-y-1.5">
        {step.quiz.options.map((o, i) => (
          <label
            key={i}
            className={cn(
              "flex cursor-pointer items-start gap-2 rounded border px-2.5 py-1.5 text-[12px]",
              answered && i === step.quiz.answer
                ? "border-success/50 bg-success/5 text-foreground"
                : answered && i === answer
                  ? "border-destructive/50 bg-destructive/5 text-foreground"
                  : picked === i
                    ? "border-primary/60 text-foreground"
                    : "border-border text-muted-foreground hover:border-primary/40",
            )}
          >
            <input
              type="radio"
              name={`quiz-${step.id}`}
              className="mt-0.5"
              checked={picked === i}
              onChange={() => setPicked(i)}
            />
            {o}
          </label>
        ))}
      </div>
      {answered && (
        <p
          className={cn(
            "mt-2 flex gap-1.5 text-[12px]",
            right ? "text-success" : "text-destructive",
          )}
        >
          {right ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>
            {right ? "Right. " : "Not quite. "}
            <span className="text-muted-foreground">{step.quiz.explain}</span>
          </span>
        </p>
      )}
      {(!answered || !right) && (
        <button
          onClick={() => picked !== undefined && onAnswer(picked)}
          disabled={picked === undefined}
          className="mt-2 rounded border border-primary/60 px-2.5 py-1 font-mono text-[11px] text-primary hover:bg-primary/10 disabled:opacity-40"
        >
          {answered ? "Try again" : "Check answer"}
        </button>
      )}
    </fieldset>
  );
}

function CompilerOutput({ result }: { result: CompileOutput | null }) {
  if (!result) {
    return <p className="font-mono text-[11px] text-meta">Compiling as you type…</p>;
  }
  if (result.status === "success" && result.warnings.length === 0) {
    const names = Object.keys(result.contracts).join(", ");
    return (
      <p className="font-mono text-[11px] text-success">
        ✓ Compiled {names} with solc {DEFAULT_SOLC_VERSION}.
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {[...result.errors, ...result.warnings].map((e, i) => (
        <li
          key={i}
          className={cn(
            "whitespace-pre-wrap font-mono text-[11px]",
            e.severity === "error" ? "text-destructive" : "text-warning",
          )}
        >
          {e.formattedMessage}
        </li>
      ))}
    </ul>
  );
}

/** The learner's current code, explained line by line by the AI. */
function Explainer({ code, onGoto }: { code: string; onGoto: (line: number) => void }) {
  const [notes, setNotes] = useState<LineNote[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [explainedCode, setExplainedCode] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const lines = code.split("\n");
  const run = async () => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setError(null);
    setNotes([]);
    setExplainedCode(code);
    let text = "";
    try {
      await chatStream({
        system: EXPLAIN_SYSTEM,
        messages: [
          { role: "user", content: `Explain this contract line by line:\n\n${numbered(code)}` },
        ],
        signal: controller.signal,
        onDelta: (chunk) => {
          text += chunk;
          setNotes(parseLineNotes(text, lines.length, false));
        },
      });
      setNotes(parseLineNotes(text, lines.length, true));
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        setError(e instanceof Error ? e.message : "The AI could not be reached.");
      }
    } finally {
      setBusy(false);
    }
  };

  if (!busy && notes.length === 0 && !error) {
    return (
      <div className="flex flex-col items-start gap-2">
        <button
          onClick={() => void run()}
          className="inline-flex items-center gap-1 rounded bg-primary px-3 py-1.5 font-mono text-[11px] font-semibold text-primary-foreground hover:bg-primary-hover"
        >
          <Sparkles className="h-3 w-3" /> Explain this code
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {error && <p className="text-[12px] text-destructive">{error}</p>}
      <ul className="space-y-1.5">
        {notes.map((n, i) => (
          <li key={i} className="flex gap-2 text-[12px] leading-relaxed">
            <button
              onClick={() => onGoto(n.from)}
              className="shrink-0 rounded bg-background px-1.5 py-0.5 font-mono text-[10.5px] text-primary hover:bg-primary/10"
              title="Show this line in the editor"
            >
              {n.from === n.to ? `L${n.from}` : `L${n.from}–${n.to}`}
            </button>
            <span className="text-foreground">{n.text}</span>
          </li>
        ))}
      </ul>
      {busy && (
        <p className="inline-flex items-center gap-1 font-mono text-[11px] text-meta">
          <Loader2 className="h-3 w-3 animate-spin" /> Explaining…
        </p>
      )}
      {!busy && (
        <button
          onClick={() => void run()}
          className="inline-flex items-center gap-1 font-mono text-[11px] text-primary hover:underline"
        >
          <Sparkles className="h-3 w-3" />
          {explainedCode !== code ? "Your code changed: explain it again" : "Explain again"}
        </button>
      )}
    </div>
  );
}

/** A check's label as something to do: "Has setMessage()" becomes
 *  "add setMessage() to Lesson.sol". */
function todoOf(label: string): string {
  if (label === "Compiles without errors") return "make Lesson.sol compile without errors";
  if (label.startsWith("Has ")) return `add ${label.slice(4)} to Lesson.sol`;
  if (label.startsWith("Emits ")) return `add the event ${label.slice(6)} to Lesson.sol`;
  if (label.startsWith("Deployed ")) return `deploy ${label.slice(9)}`;
  if (label === "Compile the code") return "compile Lesson.sol";
  return label.charAt(0).toLowerCase() + label.slice(1);
}
