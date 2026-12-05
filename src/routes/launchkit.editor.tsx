import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Folder,
  ChevronRight,
  ChevronDown,
  GripHorizontal,
  GripVertical,
  Rocket,
  Play,
  X,
  Code2,
  Sparkles,
  Wrench,
  ShieldCheck,
  AlertTriangle,
  Info,
  FilePlus,
  FolderPlus,
  Upload,
  FolderInput,
  Pencil,
  Trash2,
  Share2,
  Github,
  Loader2,
  Puzzle,
} from "lucide-react";
import { useAccount } from "wagmi";
import { toast } from "sonner";
import { SolidityEditor } from "@/components/editor/SolidityEditor";
import { AiChat } from "@/components/ai/AiChat";
import { ClientOnly } from "@/components/shared/ClientOnly";
import { EditorTerminal } from "@/components/editor/EditorTerminal";
import { DeployPanel } from "@/components/editor/DeployPanel";
import { useWorkspace } from "@/hooks/useWorkspace";
import { useDraft } from "@/hooks/useDraft";
import { useWorkspaceStore } from "@/lib/workspace-store";
import {
  compile,
  type CompileOutput,
  type CompileError,
  SOLC_VERSIONS,
  DEFAULT_SOLC_VERSION,
} from "@/lib/compiler";
import { WalletPanel } from "@/components/web3/WalletPanel";
import { NetworkSelector } from "@/components/web3/NetworkSelector";
import { useActiveChain } from "@/hooks/useActiveChain";
import { useEditorIntake } from "@/lib/editor-intake";
import { useAiIntake } from "@/lib/ai-intake";
import { diffLines, diffStats } from "@/lib/diff";
import {
  runStaticAnalysis,
  STATIC_ANALYSIS_CHECK_COUNT,
  type AnalysisFinding,
} from "@/lib/staticAnalysis";
import { cn } from "@/lib/utils";
import type { TerminalLine } from "@/components/shared/TerminalOutput";
import { LogoLoader } from "@/components/shared/LogoLoader";
import {
  importGithub,
  openShared,
  PROJECT_HELP,
  runProjectCommand,
  shareWorkspace,
  type TerminalContext,
} from "@/components/editor/terminal-commands";
import { parseCommandLine } from "@/lib/terminal/command-line";
import { useVerifyContract } from "@/hooks/useVerifyContract";
import { useProjects } from "@/lib/appgen/projects";
import { usePublishApp } from "@/hooks/usePublishApp";
import { PreviewFrame } from "@/components/appbuilder/PreviewFrame";
import { useNetworkPref } from "@/lib/active-chain";
import { qieTestnet } from "@/lib/chains";
import type { CompileOutput as Compiled } from "@/lib/compiler";
import { PluginDock, usePluginDock } from "@/components/plugins/PluginDock";
import { usePluginStore, usePlugins } from "@/lib/plugins/store";
import { pluginListLines, routePluginCommand } from "@/lib/plugins/terminal";
import { copyText } from "@/lib/clipboard";
import { DialogPanel } from "@/components/shared/Dialog";
import { useDialog } from "@/hooks/useDialog";

export const Route = createFileRoute("/launchkit/editor")({
  validateSearch: z.object({
    template: z.string().optional(),
    /** A shared project's id: opened as a copy in its own folder. */
    share: z.string().optional(),
    /** A plugin to open in the plugins dock (from the Plugins page). */
    plugin: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/)
      .optional()
      .catch(undefined),
  }),
  head: () => ({ meta: [{ title: "Contract Editor: DevStation" }] }),
  component: EditorRoute,
});

function EditorRoute() {
  return <EditorPage />;
}

/** Terminal lines kept across reloads (the newest ones). */
const TERMINAL_LINES_KEPT = 300;

function EditorPage() {
  const ws = useWorkspace();
  const { isConnected, address } = useAccount();
  const setPreferred = useNetworkPref((st) => st.setPreferred);
  const { publish: publishApp, publishing } = usePublishApp();

  // Consume a pending "Open in Editor" hand-off (e.g. from a template).
  const consumeIntake = useEditorIntake((s) => s.consume);
  useEffect(() => {
    const pending = consumeIntake();
    if (pending) {
      const path = `contracts/${pending.filename}`;
      ws.setContent(path, pending.content);
      ws.openFile(path);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The files live in the workspace store. The compiler settings, the
  // terminal and the panel layout are kept here, so leaving the editor or
  // reloading it comes back to the same screen.
  const [version, setVersion] = useDraft("editor:solc-version", DEFAULT_SOLC_VERSION);
  const [autoCompile, setAutoCompile] = useDraft("editor:auto-compile", true);
  const [compiling, setCompiling] = useState(false);
  const [lastResult, setLastResult] = useState<CompileOutput | null>(null);
  const [terminalHeight, setTerminalHeight] = useDraft("editor:terminal-height", 220);
  const [terminalCollapsed, setTerminalCollapsed] = useDraft("editor:terminal-collapsed", false);
  const [initialLines] = useState<TerminalLine[]>(() => [
    { text: "[DevStation] Editor ready.", status: "success" },
    {
      text: `[DevStation] Type help for commands.`,
      status: "pending",
    },
  ]);
  const [lines, setLines] = useDraft("editor:terminal", initialLines, {
    toStored: (all) => all.slice(-TERMINAL_LINES_KEPT),
  });
  const [deployPanelOpen, setDeployPanelOpen] = useState(false);
  // Set by the terminal's `deploy`: contract, arguments, start straight away.
  // The key remounts an already open panel so it takes them.
  const [deployInitial, setDeployInitial] = useState<
    { contract?: string; args?: string[]; autoStart?: boolean } | undefined
  >();
  const [deployKey, setDeployKey] = useState(0);
  const [githubOpen, setGithubOpen] = useState(false);
  // `build`: contracts the deploy panel should offer instead of the
  // workspace's, and the build waiting for the deployed address.
  const [deployOverride, setDeployOverride] = useState<Compiled["contracts"] | null>(null);
  const deployWaiter = useRef<((address: `0x${string}` | null) => void) | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const lastBuilt = useRef<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useDraft("editor:sidebar-collapsed", false);
  const [aiOpen, setAiOpen] = useDraft("editor:ai-open", false);
  // Plugins (QIEDEX, QIELend, QIE ID, faucet, and any added by URL).
  const plugins = usePlugins();
  const enabledPlugins = useMemo(() => plugins.filter((p) => p.enabled), [plugins]);
  const pluginDock = usePluginDock();
  const pluginState = useRef({ plugins, dock: pluginDock });
  pluginState.current = { plugins, dock: pluginDock };
  useEffect(() => usePluginStore.getState().hydrate(), []);
  const [aiWidth, setAiWidth] = useDraft("editor:ai-width", 340);
  // Code block the user asked to apply from the AI panel, awaiting confirm
  // before it overwrites a non-empty file.
  const [pendingApply, setPendingApply] = useState<string | null>(null);
  // Static-analysis findings (Inspector), bottom-panel tab, and line-jump nonce.
  const [findings, setFindings] = useState<AnalysisFinding[]>([]);
  const [bottomTab, setBottomTab] = useDraft<"terminal" | "inspector">(
    "editor:bottom-tab",
    "terminal",
  );
  const [gotoLine, setGotoLine] = useState<{ line: number; nonce: number }>();
  const jumpToLine = (line?: number) => {
    if (line) setGotoLine({ line, nonce: Date.now() });
  };
  const dragRef = useRef<number | null>(null);
  const aiDragRef = useRef<number | null>(null);
  const { chainId: connectedChainId } = useActiveChain();

  const activeSol = ws.activePath.endsWith(".sol") ? ws.activeContent : "";

  const logT = useCallback((line: TerminalLine) => setLines((p) => [...p, line]), [setLines]);

  const runCompile = useCallback(
    async (source?: string): Promise<CompileOutput | undefined> => {
      const src = source ?? activeSol;
      if (!src.trim()) return undefined;
      setCompiling(true);
      const ts = new Date().toLocaleTimeString();
      logT({
        text: `[${ts}] [Compiler] Compiling ${ws.activePath} with solc ${version}...`,
        status: "pending",
      });
      try {
        const sources: Record<string, string> = {};
        for (const f of ws.solFiles) {
          sources[f.path] = f.content;
        }
        const result = await compile({
          sources,
          version,
          mainFile: ws.activePath,
          optimize: false,
          optimizerRuns: 200,
        });
        setLastResult(result);

        // Import resolution feedback (OpenZeppelin, etc.)
        for (const imp of result.resolvedImports) {
          logT({
            text: `[${ts}] [Compiler] ✓ Resolved ${imp.path} via CDN (OpenZeppelin v5.0.2)`,
            status: "success",
          });
        }
        for (const bad of result.importErrors) {
          logT({ text: `[${ts}] [Error] Failed to resolve import: ${bad}`, status: "error" });
          logT({
            text: `[${ts}] [Hint] Check the path matches OpenZeppelin v5.0.2 exactly (case-sensitive). Browse: github.com/OpenZeppelin/openzeppelin-contracts/tree/v5.0.2/contracts`,
            status: "warning",
          });
        }

        if (result.status === "error") {
          for (const err of result.errors) {
            logT({ text: `[${ts}] [Error] ${err.formattedMessage}`, status: "error" });
          }
          setFindings([]); // static analysis only runs after a successful compile
        } else {
          const count = Object.keys(result.contracts).length;
          logT({
            text: `[${ts}] [Compiler] ✓ Compiled successfully: ${count} contract${count !== 1 ? "s" : ""} (${result.timeMs}ms)`,
            status: "success",
          });
          for (const w of result.warnings) {
            logT({ text: `[${ts}] [Warning] ${w.formattedMessage}`, status: "warning" });
          }

          // ── Static analysis (Inspector): runs after a successful compile ──
          const found = runStaticAnalysis(src, ws.activePath);
          setFindings(found);
          logT({
            text: `[${ts}] [Inspector] Running static analysis: ${STATIC_ANALYSIS_CHECK_COUNT} checks...`,
            status: "pending",
          });
          if (found.length === 0) {
            logT({
              text: `[${ts}] [Inspector] ✓ Static analysis complete: ${STATIC_ANALYSIS_CHECK_COUNT} checks passed`,
              status: "success",
            });
          } else {
            for (const f of found) {
              const icon = f.severity === "error" ? "✗" : f.severity === "warning" ? "⚠" : "ℹ";
              const status =
                f.severity === "error" ? "error" : f.severity === "warning" ? "warning" : "info";
              const loc = f.line ? ` (line ${f.line})` : "";
              logT({
                text: `[${ts}] [Inspector] ${icon}  [${f.code}] ${f.title}${loc}`,
                status,
              });
              logT({ text: `[${ts}] [Inspector]    ${f.description}`, status: "info" });
            }
          }
        }
        return result;
      } catch (err) {
        logT({
          text: `[${ts}] [Error] ${err instanceof Error ? err.message : "Compilation failed"}`,
          status: "error",
        });
        return undefined;
      } finally {
        setCompiling(false);
      }
    },
    [activeSol, ws.activePath, ws.solFiles, version, logT],
  );

  // Auto-compile on content change (debounced 800ms)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!autoCompile || !activeSol.trim()) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => runCompile(activeSol), 800);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [activeSol, autoCompile, runCompile]);

  // Terminal resize drag
  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      dragRef.current = e.clientY;
      const onMove = (ev: PointerEvent) => {
        if (dragRef.current === null) return;
        const delta = dragRef.current - ev.clientY;
        setTerminalHeight((h) => Math.min(Math.max(h + delta, 80), window.innerHeight * 0.6));
        dragRef.current = ev.clientY;
      };
      const onUp = () => {
        dragRef.current = null;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [setTerminalHeight],
  );

  const toggleTerminal = () => setTerminalCollapsed((c) => !c);

  const resetTermHeight = () => setTerminalHeight(220);

  // Horizontal drag to resize the AI panel.
  const onAiDragStart = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      aiDragRef.current = e.clientX;
      const onMove = (ev: PointerEvent) => {
        if (aiDragRef.current === null) return;
        const delta = aiDragRef.current - ev.clientX;
        setAiWidth((w) => Math.min(Math.max(w + delta, 260), window.innerWidth * 0.6));
        aiDragRef.current = ev.clientX;
      };
      const onUp = () => {
        aiDragRef.current = null;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [setAiWidth],
  );

  const clearTerminal = () => setLines([]);

  // ── Project commands (test, deploy, verify, share, import) ──
  const verifier = useVerifyContract();
  const verifyingFromTerminal = useRef(false);
  useEffect(() => {
    if (!verifyingFromTerminal.current || !verifier.message) return;
    const status =
      verifier.state === "verified" ? "success" : verifier.state === "failed" ? "error" : "pending";
    logT({ text: `[Verify] ${verifier.message}`, status });
    if (verifier.state === "verified" || verifier.state === "failed") {
      verifyingFromTerminal.current = false;
    }
  }, [verifier.message, verifier.state, logT]);

  const terminalContext = (
    print: (text: string, status?: TerminalLine["status"]) => void,
  ): TerminalContext => ({
    print,
    compile: () => runCompile(),
    activePath: ws.activePath,
    files: ws.files,
    solcVersion: version,
    chainId: connectedChainId,
    isConnected,
    openDeploy: (initial) => {
      setDeployInitial(initial);
      setDeployKey((k) => k + 1);
      setDeployPanelOpen(true);
    },
    verify: (p) => {
      verifyingFromTerminal.current = true;
      return verifier.verify(p);
    },
    importEntries: ws.importEntries,
    openFile: ws.openFile,
    origin: typeof window === "undefined" ? "" : window.location.origin,
    app: {
      deploy: (built, name) =>
        new Promise((resolve) => {
          // Apps are built on testnet.
          setPreferred(qieTestnet.id);
          deployWaiter.current?.(null);
          deployWaiter.current = resolve;
          setDeployOverride(built);
          setDeployInitial({ contract: name, autoStart: true });
          setDeployKey((k) => k + 1);
          setDeployPanelOpen(true);
        }),
      saveApp: ({ name, files, history, attached, prompt }) => {
        const store = useProjects.getState();
        store.hydrate();
        const id = store.create(name, address ?? null);
        store.update(id, {
          files,
          history,
          attached,
          source: { kind: "blank" },
          turns: [
            { role: "user", text: prompt },
            {
              role: "assistant",
              text: `Built from the terminal: ${attached.name} at ${attached.address}, with its app.`,
              changed: Object.keys(files),
            },
          ],
        });
        lastBuilt.current = id;
        return id;
      },
      openPreview: (id) => {
        lastBuilt.current = id;
        setPreviewId(id);
      },
      lastBuilt: () => lastBuilt.current,
      publish: async (id) => {
        const project = useProjects.getState().projects.find((p) => p.id === id);
        if (!project) return null;
        const r = await publishApp(project);
        if (r.ok && r.url) useProjects.getState().update(id, { liveUrl: r.url });
        return r.ok ? (r.url ?? null) : null;
      },
    },
  });
  const termPrint = (text: string, status?: TerminalLine["status"]) => logT({ text, status });

  // A share link (?share=<id>) opens that project as a copy, in its own
  // folder, then drops the id from the address so a reload does not re-run it.
  const { share, plugin: pluginParam } = Route.useSearch();
  const navigate = useNavigate();

  // ?plugin=<id> ("Open beside editor" on the Plugins page): open the dock on
  // that plugin if it is on, then drop the id from the address.
  const pluginsHydrated = usePluginStore((st) => st.hydrated);
  useEffect(() => {
    if (!pluginParam || !pluginsHydrated) return;
    const { plugins: all, dock } = pluginState.current;
    const target = all.find((p) => p.manifest.id === pluginParam && p.enabled && p.manifest.panel);
    if (target) {
      dock.setActive(target.manifest.id);
      dock.setOpen(true);
    } else {
      toast.error("That plugin is off or has no panel: turn it on in Plugins.");
    }
    void navigate({ to: "/launchkit/editor", search: {}, replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pluginParam, pluginsHydrated]);
  const shareOpened = useRef<string | null>(null);
  const wsHydrated = useWorkspaceStore((st) => st.hydrated);
  useEffect(() => {
    if (!share || shareOpened.current === share || !wsHydrated) return;
    shareOpened.current = share;
    void openShared(terminalContext(termPrint), share).then((main) => {
      if (main) toast.success("Shared project opened as your own copy.");
      void navigate({ to: "/launchkit/editor", search: {}, replace: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [share, wsHydrated]);

  const onShare = async () => {
    setSharing(true);
    const link = await shareWorkspace(terminalContext(termPrint));
    setSharing(false);
    if (!link) return toast.error("The project could not be shared: see the terminal.");
    // Not copied: the link is still shown, so it can be copied by hand.
    if (await copyText(link, { onError: () => {} })) {
      toast.success("Share link copied", { description: link });
    } else {
      toast.success("Share link ready", { description: link });
    }
  };

  // A small interactive command set for the terminal (Remix-like). It drives the
  // same actions as the toolbar: compile, change solc version, inspect the
  // workspace, without leaving the keyboard. Deploys still go through the Deploy
  // panel (they need wallet signing + constructor args).
  const runTerminalCommand = useCallback(
    (raw: string) => {
      const ts = new Date().toLocaleTimeString();
      logT({ text: `[${ts}] > ${raw}` });
      const { name, args } = parseCommandLine(raw);
      const arg = args.join(" ");
      const print = (text: string, status?: TerminalLine["status"]) => logT({ text, status });

      switch (name) {
        case "help":
          print("Commands:");
          print("  compile             Compile the active contract");
          print("  solc <version>      Set the solc version (e.g. solc 0.8.20)");
          print("  solc                Show the current solc version");
          print("  versions            List available solc versions");
          print("  ls | files          List workspace files");
          print("  cat <path>          Print a file's contents");
          print("  open <path>         Open a file in the editor");
          print("  active              Show the active file");
          print("  clear               Clear the terminal");
          for (const [usage, what] of PROJECT_HELP) print(`  ${usage.padEnd(38)}${what}`);
          print(`  ${"plugins".padEnd(38)}List plugins and their commands (e.g. qiedex price)`);
          print('  Every command also works as "devstation <command>".');
          break;
        case "clear":
          clearTerminal();
          break;
        case "compile":
          void runCompile();
          break;
        case "solc":
        case "version":
          if (!arg) {
            print(`solc ${version}`);
          } else if ((SOLC_VERSIONS as readonly string[]).includes(arg)) {
            setVersion(arg);
            print(`[Compiler] solc set to ${arg}`, "success");
          } else {
            print(`Unknown solc version "${arg}". Try: versions`, "error");
          }
          break;
        case "versions":
          print((SOLC_VERSIONS as readonly string[]).join("  "));
          break;
        case "ls":
        case "files": {
          // Every file, not just Solidity: the workspace also holds
          // generated app files.
          const paths = Object.keys(ws.files).sort();
          if (paths.length === 0) print("(no files)");
          for (const p of paths) print(`  ${p}`);
          break;
        }
        case "active":
          print(ws.activePath || "(none)");
          break;
        case "cat": {
          if (!arg) return print("usage: cat <path>", "warning");
          const file = ws.files[arg] !== undefined ? { content: ws.files[arg] } : undefined;
          if (!file) return print(`No such file: ${arg}`, "error");
          for (const ln of file.content.split("\n")) print(ln);
          break;
        }
        case "open": {
          if (!arg) return print("usage: open <path>", "warning");
          if (ws.files[arg] === undefined) return print(`No such file: ${arg}`, "error");
          ws.openFile(arg);
          print(`Opened ${arg}`, "success");
          break;
        }
        case "":
          break;
        default: {
          const route = routePluginCommand(pluginState.current.plugins, name, args);
          if (route) {
            if (route.kind === "list") {
              for (const line of pluginListLines(pluginState.current.plugins)) print(line);
            } else if (route.kind === "disabled") {
              print(`${route.entry.manifest.name} is off. Turn it on in Plugins.`, "warning");
            } else if (route.kind === "help" || route.kind === "unknown") {
              if (route.kind === "unknown") {
                print(`${name} has no command "${route.command}".`, "warning");
              }
              for (const c of route.entry.manifest.commands ?? []) {
                print(`  ${c.usage.padEnd(36)}${c.about}`);
              }
            } else {
              const { entry, command } = route;
              void pluginState.current.dock
                .runner(entry.manifest.id)
                .then((r) => r.run(command, route.args))
                .catch((e: Error) => print(`[${entry.manifest.id}] ✗ ${e.message}`, "error"));
            }
            break;
          }
          void runProjectCommand(terminalContext(print), name, args).then((handled) => {
            if (!handled) print(`Unknown command: ${name}. Type "help".`, "error");
          });
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runCompile, version, ws],
  );

  const diagnostics: CompileError[] = useMemo(() => {
    if (!lastResult) return [];
    return [...lastResult.errors, ...lastResult.warnings].filter((e) => e.sourceLocation);
  }, [lastResult]);

  const contracts = lastResult?.status === "success" ? lastResult.contracts : null;
  const hasErrors = lastResult?.status === "error" && lastResult.errors.length > 0;

  // Hand the current compile errors + source to the AI panel and open it.
  const requestAiFix = useAiIntake((s) => s.request);
  const fixWithAi = useCallback(() => {
    if (!lastResult || lastResult.status !== "error") return;
    const errs = lastResult.errors.map((e) => e.formattedMessage).join("\n\n");
    const prompt =
      `My Solidity contract failed to compile in the DevStation editor (QIE / EVM, solc ${version}). ` +
      `Explain what's wrong and return a corrected, complete version.\n\n` +
      `Compiler errors:\n${errs}\n\n` +
      `Contract (${ws.activePath}):\n\`\`\`solidity\n${activeSol}\n\`\`\``;
    setAiOpen(true);
    requestAiFix(prompt);
  }, [lastResult, version, ws.activePath, activeSol, requestAiFix, setAiOpen]);

  // Open the right-side AI panel (Remix-style) and ask it to EXPLAIN the latest
  // compile error in plain language (no rewrite).
  const explainWithAi = useCallback(() => {
    if (!lastResult || lastResult.status !== "error") return;
    const errs = lastResult.errors.map((e) => e.formattedMessage).join("\n\n");
    const prompt =
      `Explain this Solidity compile error from the DevStation editor (QIE / EVM, solc ${version}) ` +
      `in plain language: what it means, why it happens, and how to fix it. Be concise.\n\n` +
      `Compiler errors:\n${errs}\n\n` +
      `Contract (${ws.activePath}):\n\`\`\`solidity\n${activeSol}\n\`\`\``;
    setAiOpen(true);
    requestAiFix(prompt);
  }, [lastResult, version, ws.activePath, activeSol, requestAiFix, setAiOpen]);

  // Applying AI code into the editor. Replacing a non-empty file is destructive,
  // so confirm first; an empty file just gets filled.
  const handleUseCode = (code: string) => {
    if (!activeSol.trim()) {
      ws.setContent(ws.activePath, code);
      toast.success(`Inserted into ${ws.activePath}`);
    } else {
      setPendingApply(code);
    }
  };

  const applyPending = () => {
    if (pendingApply == null) return;
    ws.setContent(ws.activePath, pendingApply);
    setPendingApply(null);
    toast.success(`Replaced ${ws.activePath}`);
  };

  // Line diff for the safe-apply confirm (only meaningful while it's open).
  const applyDiff = useMemo(
    () => (pendingApply !== null ? diffLines(activeSol, pendingApply) : []),
    [pendingApply, activeSol],
  );
  const applyDiffStats = diffStats(applyDiff);

  // ── File explorer operations (Remix-style) ──
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const newFileIn = (dir: string) => {
    const name = window.prompt("New file name", "Untitled.sol");
    if (!name) return;
    ws.addFile(dir ? `${dir}/${name}` : name);
  };
  const newFolderIn = (dir: string) => {
    const name = window.prompt("New folder name", "new-folder");
    if (!name) return;
    ws.addFolder(dir ? `${dir}/${name}` : name);
  };
  const renamePath = (path: string) => {
    const cur = path.split("/").pop() ?? path;
    const name = window.prompt("Rename to", cur);
    if (!name || name === cur) return;
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    ws.renameFile(path, parent ? `${parent}/${name}` : name);
  };
  const deletePath = (path: string, isDir: boolean) => {
    if (window.confirm(`Delete ${isDir ? "folder" : "file"} "${path}" and its contents?`)) {
      ws.deleteFile(path);
    }
  };
  const onImport = async (list: FileList | null, asFolder: boolean) => {
    if (!list || list.length === 0) return;
    const entries: Array<{ path: string; content: string }> = [];
    for (const f of Array.from(list)) {
      // Skip obvious binaries / huge files; the editor is text-only.
      if (f.size > 1_000_000) continue;
      const rel =
        (asFolder ? (f as File & { webkitRelativePath?: string }).webkitRelativePath : "") ||
        f.name;
      entries.push({ path: rel, content: await f.text() });
    }
    if (entries.length) {
      ws.importEntries(entries);
      toast.success(`Imported ${entries.length} file${entries.length !== 1 ? "s" : ""}`);
    }
  };

  return (
    <div className="flex flex-col overflow-hidden" style={{ height: "calc(100vh - 0px)" }}>
      {/* === TOOLBAR === */}
      <div className="flex h-[44px] shrink-0 items-center gap-2 overflow-hidden whitespace-nowrap border-b border-border bg-[#202020] px-3 [&>*]:shrink-0">
        {/* Compiler version */}
        <select
          value={version}
          onChange={(e) => setVersion(e.target.value)}
          className="rounded border border-border bg-background px-2 py-1 font-mono text-[11px] text-foreground"
        >
          {SOLC_VERSIONS.map((v) => (
            <option key={v} value={v}>
              solc {v}
            </option>
          ))}
        </select>

        {/* Auto-compile */}
        <label className="flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-meta">
          <input
            type="checkbox"
            checked={autoCompile}
            onChange={(e) => setAutoCompile(e.target.checked)}
            className="h-3 w-3"
          />
          Auto
        </label>

        {/* Compile button */}
        <button
          onClick={() => runCompile()}
          disabled={compiling || !activeSol.trim()}
          className="flex items-center gap-1 rounded border border-primary px-2.5 py-1 font-mono text-[11px] text-primary hover:bg-primary/10 disabled:opacity-40"
        >
          <Play className="h-3 w-3" />
          Compile
        </button>

        <span className="mx-1 h-4 w-px bg-border" />

        {/* Deploy button */}
        <button
          onClick={() => setDeployPanelOpen(true)}
          disabled={!contracts || !isConnected}
          className="flex items-center gap-1 rounded bg-primary px-2.5 py-1 font-mono text-[11px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
        >
          <Rocket className="h-3 w-3" /> Deploy
        </button>

        {/* AI error actions: appear when the active compile failed */}
        {hasErrors && (
          <>
            <button
              onClick={explainWithAi}
              className="flex items-center gap-1 rounded border border-info px-2.5 py-1 font-mono text-[11px] text-info hover:bg-info/10"
              title="Open the AI panel and explain this error"
            >
              <Sparkles className="h-3 w-3" /> Explain Error
            </button>
            <button
              onClick={fixWithAi}
              className="flex items-center gap-1 rounded border border-warning px-2.5 py-1 font-mono text-[11px] text-warning hover:bg-warning/10"
              title="Send the compile errors to the AI assistant for a fix"
            >
              <Wrench className="h-3 w-3" /> Fix with AI
            </button>
          </>
        )}

        {/* Share: a link that opens this project, ready to run */}
        <button
          onClick={() => void onShare()}
          disabled={sharing}
          className="flex items-center gap-1 rounded border border-border px-2.5 py-1 font-mono text-[11px] text-muted-foreground hover:border-primary hover:text-primary disabled:opacity-40"
          title="Make a link that opens this project as a copy, ready to compile and deploy"
        >
          {sharing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Share2 className="h-3 w-3" />}
          Share
        </button>

        <div className="flex-1" />

        {/* Active file */}
        <span className="hidden !shrink truncate font-mono text-[11px] text-meta 2xl:inline">
          {ws.activePath}
        </span>

        <div className="flex-1" />

        {/* Network */}
        <NetworkSelector className="w-40" />

        {/* AI toggle */}
        <button
          onClick={() => setAiOpen((o) => !o)}
          className={cn(
            "flex items-center gap-1 rounded border px-2.5 py-1 font-mono text-[11px] transition",
            aiOpen
              ? "border-primary bg-primary/10 text-primary"
              : "border-border text-muted-foreground hover:border-primary hover:text-primary",
          )}
          title="Toggle AI assistant"
        >
          <Sparkles className="h-3 w-3" /> AI
        </button>

        {/* Plugins toggle */}
        <button
          onClick={() => pluginDock.setOpen((o) => !o)}
          className={cn(
            "flex items-center gap-1 rounded border px-2.5 py-1 font-mono text-[11px] transition",
            pluginDock.open
              ? "border-primary bg-primary/10 text-primary"
              : "border-border text-muted-foreground hover:border-primary hover:text-primary",
          )}
          title="Plugins: QIEDEX, QIELend, QIE ID, faucet"
        >
          <Puzzle className="h-3 w-3" /> Plugins
        </button>

        {/* Wallet status */}
        <WalletPanel compact />
      </div>

      {/* === PANELS === */}
      <div className="flex flex-1 overflow-hidden">
        {/* File explorer */}
        {!sidebarCollapsed && (
          <aside className="flex w-[200px] shrink-0 flex-col border-r border-border bg-[#202020]">
            <div className="flex items-center justify-between border-b border-border px-2 py-1.5">
              <span className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                Files
              </span>
              <div className="flex gap-0.5">
                <button
                  aria-label="New file"
                  onClick={() => newFileIn("")}
                  title="New file"
                  className="rounded p-1 text-meta hover:text-foreground"
                >
                  <FilePlus className="h-3 w-3" />
                </button>
                <button
                  aria-label="New folder"
                  onClick={() => newFolderIn("")}
                  title="New folder"
                  className="rounded p-1 text-meta hover:text-foreground"
                >
                  <FolderPlus className="h-3 w-3" />
                </button>
                <button
                  aria-label="Import file(s)"
                  onClick={() => fileInputRef.current?.click()}
                  title="Import file(s)"
                  className="rounded p-1 text-meta hover:text-foreground"
                >
                  <Upload className="h-3 w-3" />
                </button>
                <button
                  aria-label="Import folder"
                  onClick={() => folderInputRef.current?.click()}
                  title="Import folder"
                  className="rounded p-1 text-meta hover:text-foreground"
                >
                  <FolderInput className="h-3 w-3" />
                </button>
                <button
                  aria-label="Import from GitHub"
                  onClick={() => setGithubOpen(true)}
                  title="Import from GitHub"
                  className="rounded p-1 text-meta hover:text-foreground"
                >
                  <Github className="h-3 w-3" />
                </button>
                <button
                  aria-label="Hide files"
                  onClick={() => setSidebarCollapsed(true)}
                  title="Hide files"
                  className="rounded p-1 text-meta hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            </div>
            {/* Hidden import inputs */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                void onImport(e.target.files, false);
                e.target.value = "";
              }}
            />
            <input
              ref={folderInputRef}
              type="file"
              className="hidden"
              // @ts-expect-error non-standard but widely supported folder upload
              webkitdirectory=""
              directory=""
              multiple
              onChange={(e) => {
                void onImport(e.target.files, true);
                e.target.value = "";
              }}
            />
            <div className="flex-1 overflow-y-auto px-1 py-1">
              <FileTree
                node={ws.tree}
                activePath={ws.activePath}
                onOpen={ws.openFile}
                onDelete={deletePath}
                onRename={renamePath}
                onNewFile={newFileIn}
                onNewFolder={newFolderIn}
              />
            </div>
          </aside>
        )}

        {/* Editor area */}
        <div className="flex flex-1 flex-col overflow-hidden">
          {sidebarCollapsed && (
            <button
              onClick={() => setSidebarCollapsed(false)}
              className="flex items-center gap-1 border-b border-border px-2 py-1 font-mono text-[10.5px] text-meta hover:text-foreground"
            >
              <Folder className="h-3 w-3" /> Show files
            </button>
          )}
          <div className="flex-1 overflow-hidden">
            {ws.activePath ? (
              <ClientOnly fallback={<LogoLoader label="Loading editor…" className="h-full" />}>
                {/* Every file is editable, not just Solidity: the workspace
                    also holds generated app files (html/js/css). The editor
                    picks its language from the extension; only compilation is
                    still Solidity-only. */}
                <SolidityEditor
                  value={ws.activeContent}
                  filename={ws.activePath}
                  onChange={(v) => ws.setContent(ws.activePath, v)}
                  diagnostics={diagnostics}
                  gotoLine={gotoLine}
                />
              </ClientOnly>
            ) : (
              <div className="flex h-full items-center justify-center font-mono text-xs text-muted-foreground">
                Select a file to edit
              </div>
            )}
          </div>

          {/* Terminal resize handle */}
          <div
            onPointerDown={onPointerDown}
            onDoubleClick={resetTermHeight}
            className="flex h-[6px] shrink-0 cursor-row-resize items-center justify-center bg-[#333333] hover:bg-primary/30"
          >
            <GripHorizontal className="h-3 w-3 text-meta" />
          </div>

          {/* Terminal + Inspector (tabbed) */}
          {!terminalCollapsed && (
            <div style={{ height: terminalHeight }} className="flex shrink-0 flex-col">
              {/* Tab bar */}
              <div className="flex shrink-0 items-center gap-1 border-t border-border bg-[#191919] px-2 pt-1">
                <BottomTab
                  active={bottomTab === "terminal"}
                  onClick={() => setBottomTab("terminal")}
                >
                  Terminal
                </BottomTab>
                <BottomTab
                  active={bottomTab === "inspector"}
                  onClick={() => setBottomTab("inspector")}
                >
                  Inspector
                  {findings.length > 0 && (
                    <span className="ml-1 rounded-full bg-[#c084fc]/20 px-1.5 text-[9.5px] text-[#c084fc]">
                      {findings.length}
                    </span>
                  )}
                </BottomTab>
              </div>
              <div className="min-h-0 flex-1">
                {bottomTab === "terminal" ? (
                  <EditorTerminal
                    lines={lines}
                    onClear={clearTerminal}
                    onCollapse={toggleTerminal}
                    onCommand={runTerminalCommand}
                  />
                ) : (
                  <InspectorPanel findings={findings} onJump={jumpToLine} />
                )}
              </div>
            </div>
          )}
          {terminalCollapsed && (
            <div
              className="flex h-[28px] shrink-0 cursor-pointer items-center justify-between border-t border-border bg-[#191919] px-3"
              onClick={toggleTerminal}
            >
              <span className="font-mono text-[10.5px] uppercase tracking-wider text-meta">
                TERMINAL
              </span>
              <span className="font-mono text-[10.5px] text-meta">click to expand</span>
            </div>
          )}
        </div>

        {/* AI assistant panel (resizable, Remix-style) */}
        {aiOpen && (
          <>
            <div
              onPointerDown={onAiDragStart}
              className="flex w-[6px] shrink-0 cursor-col-resize items-center justify-center bg-[#333333] hover:bg-primary/30"
            >
              <GripVertical className="h-3 w-3 text-meta" />
            </div>
            <aside style={{ width: aiWidth }} className="shrink-0 border-l border-border">
              <AiChat
                contextLabel={ws.activePath}
                getContext={() => (ws.activePath.endsWith(".sol") ? activeSol : null)}
                onUseCode={(code) => handleUseCode(code)}
                placeholder="Ask about your contract…"
              />
            </aside>
          </>
        )}

        {/* Plugins (kept mounted so their terminal commands work while closed) */}
        <PluginDock
          dock={pluginDock}
          plugins={enabledPlugins}
          host={{ print: (text, status) => logT({ text, status }) }}
        />
      </div>

      {/* Deploy slide-in panel */}
      {deployPanelOpen && (deployOverride ?? contracts) && (
        <DeployPanel
          key={deployKey}
          initial={deployInitial}
          contracts={(deployOverride ?? contracts)!}
          chainId={connectedChainId}
          compilerVersion={version}
          standardJsonInput={lastResult?.standardJsonInput}
          onClose={() => {
            setDeployPanelOpen(false);
            setDeployInitial(undefined);
            setDeployOverride(null);
            // Closed before a deploy confirmed: a waiting build stops.
            deployWaiter.current?.(null);
            deployWaiter.current = null;
          }}
          onDeployed={(addr) => {
            deployWaiter.current?.(addr);
            deployWaiter.current = null;
          }}
          onLog={logT}
        />
      )}

      {previewId && (
        <AppPreviewModal
          projectId={previewId}
          publishing={publishing}
          onPublish={async () => {
            const url = await terminalContext(termPrint).app!.publish(previewId);
            if (url) {
              termPrint(`[Publish] ✓ Live at ${url}`, "success");
              toast.success("Your app is live", { description: url });
            }
          }}
          onClose={() => setPreviewId(null)}
        />
      )}

      {githubOpen && (
        <GithubImportDialog
          onClose={() => setGithubOpen(false)}
          onImport={async (url) => {
            const ok = await importGithub(terminalContext(termPrint), url);
            if (ok) {
              toast.success("Imported from GitHub");
              setGithubOpen(false);
            } else {
              toast.error("Import failed: see the terminal.");
            }
            return ok;
          }}
        />
      )}

      {/* Safe-apply confirm: replacing a non-empty file from the AI panel */}
      {pendingApply !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setPendingApply(null)}
        >
          <DialogPanel
            onClose={() => setPendingApply(null)}
            labelledBy="replace-file-title"
            className="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border border-border bg-[#202020]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
              <Wrench className="h-4 w-4 text-primary" aria-hidden />
              <span
                id="replace-file-title"
                className="font-mono text-xs font-semibold text-foreground"
              >
                Replace {ws.activePath}?
              </span>
            </div>
            <div className="px-4 py-2 font-mono text-[11px] text-meta">
              Overwrites the whole file -{" "}
              <span className="text-success">+{applyDiffStats.added}</span>{" "}
              <span className="text-danger">−{applyDiffStats.removed}</span> lines. Recoverable only
              via editor undo.
            </div>
            <DiffView ops={applyDiff} />
            <div className="flex justify-end gap-2 border-t border-border px-4 py-2.5">
              <button
                onClick={() => setPendingApply(null)}
                className="rounded border border-border px-3 py-1 font-mono text-[11px] text-meta hover:text-foreground"
              >
                Cancel
              </button>
              <button
                onClick={applyPending}
                className="rounded bg-primary px-3 py-1 font-mono text-[11px] font-medium text-primary-foreground hover:bg-primary-hover"
              >
                Replace file
              </button>
            </div>
          </DialogPanel>
        </div>
      )}
    </div>
  );
}

/* ── Diff view (safe-apply confirm) ── */
function DiffView({ ops }: { ops: ReturnType<typeof diffLines> }) {
  return (
    <div className="mx-4 mb-2 flex-1 overflow-auto rounded border border-border bg-background font-mono text-[10.5px] leading-relaxed">
      {ops.map((op, i) => (
        <div
          key={i}
          className={cn(
            "whitespace-pre-wrap px-2",
            op.type === "add" && "bg-success/10 text-success",
            op.type === "del" && "bg-danger/10 text-danger",
            op.type === "ctx" && "text-meta",
          )}
        >
          <span className="select-none opacity-60">
            {op.type === "add" ? "+ " : op.type === "del" ? "- " : "  "}
          </span>
          {op.text || " "}
        </div>
      ))}
    </div>
  );
}

/* ── Bottom-panel tab button ── */
function BottomTab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center rounded-t px-3 py-1 font-mono text-[10.5px] uppercase tracking-wider transition",
        active ? "bg-[#191919] text-foreground" : "text-meta hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

/* ── Inspector (static analysis findings) ── */
function InspectorPanel({
  findings,
  onJump,
}: {
  findings: AnalysisFinding[];
  onJump: (line?: number) => void;
}) {
  if (findings.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 bg-[#191919] font-mono text-[11px] text-meta">
        <ShieldCheck className="h-5 w-5 text-success" />
        No findings yet.
      </div>
    );
  }
  return (
    <div className="h-full space-y-2 overflow-y-auto bg-[#191919] p-3">
      {findings.map((f, i) => (
        <FindingCard key={`${f.code}-${i}`} finding={f} onJump={onJump} />
      ))}
    </div>
  );
}

function FindingCard({
  finding,
  onJump,
}: {
  finding: AnalysisFinding;
  onJump: (line?: number) => void;
}) {
  const sev =
    finding.severity === "error"
      ? { label: "ERROR", cls: "text-danger", Icon: AlertTriangle }
      : finding.severity === "warning"
        ? { label: "WARNING", cls: "text-warning", Icon: AlertTriangle }
        : { label: "INFO", cls: "text-meta", Icon: Info };
  return (
    <button
      onClick={() => onJump(finding.line)}
      className={cn(
        "block w-full rounded border border-border bg-background p-2.5 text-left transition hover:border-primary",
        finding.line ? "cursor-pointer" : "cursor-default",
      )}
    >
      <div className="flex items-center gap-2">
        <span className="rounded bg-[#c084fc]/15 px-1.5 py-0.5 font-mono text-[9.5px] text-[#c084fc]">
          {finding.code}
        </span>
        <span className={cn("flex items-center gap-1 font-mono text-[9.5px]", sev.cls)}>
          <sev.Icon className="h-3 w-3" />
          {sev.label}
        </span>
        {finding.line && (
          <span className="ml-auto font-mono text-[9.5px] text-meta">line {finding.line}</span>
        )}
      </div>
      <div className="mt-1.5 font-mono text-[11px] font-semibold text-foreground">
        {finding.title}
      </div>
      <p className="mt-1 font-mono text-[10.5px] leading-relaxed text-muted-foreground">
        {finding.description}
      </p>
      <p className="mt-1.5 whitespace-pre-wrap font-mono text-[10.5px] leading-relaxed text-primary">
        Fix: {finding.hint}
      </p>
    </button>
  );
}

/* ── File Tree ── */
interface TreeNodeShape {
  type: "dir" | "file";
  path: string;
  children?: TreeNodeShape[];
}
interface FileTreeProps {
  node: TreeNodeShape;
  depth?: number;
  activePath: string;
  onOpen: (p: string) => void;
  onDelete: (p: string, isDir: boolean) => void;
  onRename: (p: string) => void;
  onNewFile: (dir: string) => void;
  onNewFolder: (dir: string) => void;
}

function FileTree({
  node,
  depth = 0,
  activePath,
  onOpen,
  onDelete,
  onRename,
  onNewFile,
  onNewFolder,
}: FileTreeProps) {
  const [open, setOpen] = useState(depth < 2);
  const name = node.path.split("/").pop() ?? node.path;
  const isDir = node.type === "dir";
  const isRoot = isDir && node.path === "";
  const pad = { paddingLeft: depth * 12 + 4 };

  // The root is a transparent container: render only its children.
  if (isRoot) {
    return (
      <div>
        {(node.children ?? []).map((child) => (
          <FileTree
            key={child.path}
            node={child}
            depth={depth}
            activePath={activePath}
            onOpen={onOpen}
            onDelete={onDelete}
            onRename={onRename}
            onNewFile={onNewFile}
            onNewFolder={onNewFolder}
          />
        ))}
      </div>
    );
  }

  const iconBtn = "rounded p-0.5 text-meta hover:text-foreground";

  return (
    <div>
      <div
        className={cn(
          "group flex cursor-pointer items-center gap-1 rounded px-1 py-1 font-mono text-[11px] transition hover:bg-[#2a2a2a]",
          node.path === activePath && "bg-[#333333]",
        )}
        style={pad}
        onClick={() => (isDir ? setOpen((o) => !o) : onOpen(node.path))}
      >
        {isDir ? (
          open ? (
            <ChevronDown className="h-3 w-3 shrink-0 text-meta" />
          ) : (
            <ChevronRight className="h-3 w-3 shrink-0 text-meta" />
          )
        ) : (
          <span className="w-3 shrink-0" />
        )}
        {isDir ? (
          <Folder className="h-3 w-3 shrink-0 text-amber-500" />
        ) : (
          <Code2 className="h-3 w-3 shrink-0 text-info" />
        )}
        <span className="flex-1 truncate text-foreground">{name}</span>

        {/* Per-node actions (revealed on hover) */}
        <div
          className="hidden items-center gap-0.5 group-hover:flex"
          onClick={(e) => e.stopPropagation()}
        >
          {isDir && (
            <>
              <button
                aria-label="New file"
                onClick={() => onNewFile(node.path)}
                title="New file"
                className={iconBtn}
              >
                <FilePlus className="h-3 w-3" />
              </button>
              <button
                aria-label="New folder"
                onClick={() => onNewFolder(node.path)}
                title="New folder"
                className={iconBtn}
              >
                <FolderPlus className="h-3 w-3" />
              </button>
            </>
          )}
          <button
            aria-label="Rename"
            onClick={() => onRename(node.path)}
            title="Rename"
            className={iconBtn}
          >
            <Pencil className="h-3 w-3" />
          </button>
          <button
            aria-label="Delete"
            onClick={() => onDelete(node.path, isDir)}
            title="Delete"
            className="rounded p-0.5 text-meta hover:text-danger"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
      {open &&
        isDir &&
        (node.children ?? []).map((child) => (
          <FileTree
            key={child.path}
            node={child}
            depth={depth + 1}
            activePath={activePath}
            onOpen={onOpen}
            onDelete={onDelete}
            onRename={onRename}
            onNewFile={onNewFile}
            onNewFolder={onNewFolder}
          />
        ))}
    </div>
  );
}

/** Paste a GitHub URL; the Solidity sources come in under github/<repo>/. */
function GithubImportDialog({
  onClose,
  onImport,
}: {
  onClose: () => void;
  onImport: (url: string) => Promise<boolean>;
}) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const { dialogProps } = useDialog<HTMLFormElement>({ onClose: busy ? undefined : onClose });
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <form
        {...dialogProps}
        aria-labelledby="gh-import-title"
        className="w-full max-w-md rounded-lg border border-border bg-surface p-4 focus:outline-none"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!url.trim()) return;
          setBusy(true);
          await onImport(url.trim());
          setBusy(false);
        }}
      >
        <h2
          id="gh-import-title"
          className="flex items-center gap-2 font-mono text-sm font-semibold text-foreground"
        >
          <Github className="h-4 w-4" /> Import from GitHub
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          A public repository, folder or .sol file. Solidity sources come in under
          github/&lt;repo&gt;/; tests, scripts and vendored libraries are left out.
        </p>
        <input
          autoFocus
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://github.com/owner/repo/tree/main/src"
          className="mt-3 w-full rounded border border-border bg-background px-3 py-2 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
        />
        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-border px-3 py-1.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !url.trim()}
            className="inline-flex items-center gap-1 rounded bg-primary px-3 py-1.5 font-mono text-[11px] font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
          >
            {busy && <Loader2 className="h-3 w-3 animate-spin" />} Import
          </button>
        </div>
      </form>
    </div>
  );
}

/** The app a terminal `build` made, running, with Publish and My Apps. */
function AppPreviewModal({
  projectId,
  publishing,
  onPublish,
  onClose,
}: {
  projectId: string;
  publishing: boolean;
  onPublish: () => Promise<void>;
  onClose: () => void;
}) {
  const project = useProjects((st) => st.projects.find((p) => p.id === projectId));
  if (!project) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3"
      onClick={onClose}
    >
      <DialogPanel
        onClose={onClose}
        labelledBy="app-preview-title"
        className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-border bg-surface"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
          <h2 id="app-preview-title" className="font-mono text-sm font-semibold text-foreground">
            {project.name}
          </h2>
          {project.liveUrl && (
            <a
              href={project.liveUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-[11px] text-primary hover:underline"
            >
              {project.liveUrl}
            </a>
          )}
          <div className="ml-auto flex items-center gap-2">
            <a
              href={`/launchkit/apps/${project.id}`}
              className="rounded border border-border px-2.5 py-1 font-mono text-[11px] text-muted-foreground hover:border-primary hover:text-primary"
            >
              Open in My Apps
            </a>
            <button
              onClick={() => void onPublish()}
              disabled={publishing}
              className="inline-flex items-center gap-1 rounded bg-primary px-3 py-1 font-mono text-[11px] font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
            >
              {publishing && <Loader2 className="h-3 w-3 animate-spin" />}
              {project.liveUrl ? "Publish again" : "Publish"}
            </button>
            <button
              onClick={onClose}
              aria-label="Close"
              className="rounded p-1 text-meta hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <PreviewFrame
          files={project.files}
          dir="app"
          chainName="QIE Testnet"
          className="flex min-h-0 flex-1 flex-col"
        />
      </DialogPanel>
    </div>
  );
}
