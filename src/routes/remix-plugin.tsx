import { createFileRoute } from "@tanstack/react-router";
import { trackTx } from "@/lib/tx-tracker";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAccount, usePublicClient, useSwitchChain, useDeployContract } from "wagmi";
import { encodeDeployData, type Abi } from "viem";
import { CheckCircle2, ExternalLink, Loader2, Rocket, ShieldCheck } from "lucide-react";
import { ClientOnly } from "@/components/shared/ClientOnly";
import { LogoMark } from "@/components/shared/Logo";
import { WalletPanel } from "@/components/web3/WalletPanel";
import { cn } from "@/lib/utils";
import { qieMainnet, qieTestnet, chainConfig } from "@/lib/chains";
import { useNetworkPref } from "@/lib/active-chain";
import { useTheme } from "@/lib/theme";
import { tryParseArgs, type AbiArgInput } from "@/lib/abiArgParser";
import { encodeConstructorArgs } from "@/lib/verify/constructorArgs";
import { useVerifyContract } from "@/hooks/useVerifyContract";
import { devstationExplorerBase, slugForChainId } from "@/lib/explorer/network";
import { txErrorMessage } from "@/lib/web3/tx-error";
import { consoleHref } from "@/lib/site-hosts";
import { carryQuery } from "@/lib/hackathons/carry";
import { REMIX_ORIGINS } from "@/lib/security/frame-headers";
import { remixIdeConfig } from "@/lib/remix-ide/config";
import {
  compileErrors,
  deployableContracts,
  shortVersion,
  standardInputFor,
  type DeployableContract,
  type RemixCompilation,
  type RemixSources,
} from "@/lib/remix/compilation";

// The QIE plugin for Remix: Remix loads this page in its side panel.
//
// It reads what Remix compiled (the solidity plugin), deploys it on QIE
// Testnet or Mainnet with MetaMask, QIE Wallet or DevStation's instant test
// wallet (every transaction through DevStation's review screen), verifies the
// source on QIE's explorer from the exact compiler input, and links to
// DevStation. Remix's own hosts are the only pages allowed to frame it
// (lib/security/frame-headers.ts) or to talk to it (allowOrigins below).

export const Route = createFileRoute("/remix-plugin")({
  head: () => ({ meta: [{ title: "QIE for Remix: DevStation" }] }),
  component: () => (
    <ClientOnly fallback={null}>
      <RemixPlugin />
    </ClientOnly>
  ),
});

type RemixClient = {
  onload: (cb?: () => void) => Promise<void>;
  call: (plugin: string, method: string, ...args: unknown[]) => Promise<unknown>;
  on: (plugin: string, event: string, cb: (...args: unknown[]) => void) => void;
};

/** compilationFinished gives (file, source, version, data); source is either
 *  { sources, target } or the sources map itself, depending on the version. */
function toCompilation(file: unknown, source: unknown, data: unknown): RemixCompilation {
  const s = (source ?? {}) as { sources?: RemixSources; target?: string };
  return {
    data: (data ?? null) as RemixCompilation["data"],
    source: s.sources
      ? { sources: s.sources, target: s.target ?? String(file ?? "") }
      : { sources: source as RemixSources, target: String(file ?? "") },
  };
}

function useRemix() {
  const [client, setClient] = useState<RemixClient | null>(null);
  const [compilation, setCompilation] = useState<RemixCompilation | null>(null);
  const embedded = typeof window !== "undefined" && window.parent !== window;
  const setTheme = useTheme((s) => s.setTheme);

  useEffect(() => {
    if (!embedded) return;
    let alive = true;
    void (async () => {
      const [{ PluginClient }, { createClient }] = await Promise.all([
        import("@remixproject/plugin"),
        import("@remixproject/plugin-webview"),
      ]);
      const allowOrigins: string[] = [...REMIX_ORIGINS];
      // The Remix inside DevStation (ide.devstation.online in production).
      const ownRemix = remixIdeConfig({})?.origin;
      if (ownRemix) allowOrigins.push(ownRemix);
      // A local Remix during development.
      if (import.meta.env.DEV) allowOrigins.push("http://localhost:8080", "http://127.0.0.1:8080");
      const c = createClient(new PluginClient({ allowOrigins })) as unknown as RemixClient;
      await c.onload();
      if (!alive) return;
      setClient(c);
      c.on("solidity", "compilationFinished", (file, source, _version, data) =>
        setCompilation(toCompilation(file, source, data)),
      );
      c.on("theme", "themeChanged", (theme) =>
        setTheme((theme as { quality?: string })?.quality === "light" ? "light" : "dark"),
      );
      try {
        const last = (await c.call("solidity", "getCompilationResult")) as RemixCompilation | null;
        if (alive && last?.data) setCompilation(last);
      } catch {
        /* nothing compiled yet */
      }
      try {
        const theme = (await c.call("theme", "currentTheme")) as { quality?: string } | null;
        if (theme?.quality) setTheme(theme.quality === "light" ? "light" : "dark");
      } catch {
        /* keep DevStation's */
      }
    })();
    return () => {
      alive = false;
    };
  }, [embedded, setTheme]);

  const log = (value: string, type: "info" | "warn" | "error" = "info") => {
    void client?.call("terminal", "log", { type, value: `[QIE] ${value}` }).catch(() => {});
  };
  return { embedded, client, compilation, log };
}

function RemixPlugin() {
  const { embedded, client, compilation, log } = useRemix();
  const chainId = useNetworkPref((s) => s.preferredChainId);
  const setPreferred = useNetworkPref((s) => s.setPreferred);

  // Testnet first: the first time the plugin opens in a Remix, it starts on
  // QIE Testnet rather than DevStation's default, Mainnet.
  useEffect(() => {
    const KEY = "devstation-remix-network-chosen";
    try {
      if (!localStorage.getItem(KEY)) {
        setPreferred(qieTestnet.id);
        localStorage.setItem(KEY, "1");
      }
    } catch {
      /* storage blocked: keep the default */
    }
  }, [setPreferred]);

  if (!embedded) return <Standalone />;

  return (
    <div className="min-h-screen bg-background p-3 font-mono text-xs text-foreground">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-semibold">
          <LogoMark className="h-5 w-5" /> QIE for Remix
        </span>
        <span className="text-[10.5px] text-meta">
          {client ? "Connected to Remix" : "Connecting…"}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-1 rounded border border-border p-0.5">
        {[qieTestnet, qieMainnet].map((c) => (
          <button
            key={c.id}
            onClick={() => setPreferred(c.id)}
            className={cn(
              "rounded px-2 py-1.5",
              chainId === c.id ? "bg-primary/15 text-primary" : "text-muted-foreground",
            )}
          >
            {c.id === qieTestnet.id ? "Testnet" : "Mainnet"}
          </button>
        ))}
      </div>
      {chainId === qieMainnet.id && (
        <p className="mt-1 text-[10.5px] text-warning">Real QIE: deploys cost real gas</p>
      )}

      <section className="mt-4">
        <WalletPanel />
      </section>

      <Deploy compilation={compilation} chainId={chainId} log={log} />
    </div>
  );
}

function Deploy({
  compilation,
  chainId,
  log,
}: {
  compilation: RemixCompilation | null;
  chainId: number;
  log: (s: string, t?: "info" | "warn" | "error") => void;
}) {
  const contracts = useMemo(() => deployableContracts(compilation), [compilation]);
  const errors = useMemo(() => compileErrors(compilation), [compilation]);
  const [selected, setSelected] = useState<string>("");
  const contract = contracts.find((c) => c.id === selected) ?? contracts[0];
  const [values, setValues] = useState<Record<string, string>>({});
  const [value, setValue] = useState("");
  const [argErrors, setArgErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [deployed, setDeployed] = useState<{
    address: `0x${string}`;
    chainId: number;
    contract: DeployableContract;
    args: unknown[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { address, chainId: walletChain } = useAccount();
  const publicClient = usePublicClient({ chainId });
  const { switchChainAsync } = useSwitchChain();
  const { deployContractAsync } = useDeployContract();

  const ctor = (
    contract?.abi as Array<{ type?: string; inputs?: AbiArgInput[]; stateMutability?: string }>
  )?.find((x) => x.type === "constructor");
  const inputs = ctor?.inputs ?? [];
  const payable = ctor?.stateMutability === "payable";

  // A new compile resets the form.
  const lastId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (contract?.id !== lastId.current) {
      lastId.current = contract?.id;
      setValues({});
      setArgErrors({});
    }
  }, [contract?.id]);

  if (errors.length > 0) {
    return (
      <section className="mt-4 rounded border border-danger/40 bg-danger/10 p-3 text-[11px] text-danger">
        Fix the compile errors in Remix first.
      </section>
    );
  }
  if (!contract) {
    return (
      <section className="mt-4 rounded border border-dashed border-border p-4 text-center text-[11px] text-muted-foreground">
        Compile a contract in Remix
      </section>
    );
  }

  const deploy = async () => {
    setError(null);
    const parsed = tryParseArgs(inputs, values);
    if (!parsed.ok) {
      setArgErrors(parsed.errors);
      return;
    }
    setArgErrors({});
    if (!address) {
      setError("Connect a wallet first.");
      return;
    }
    setBusy(true);
    try {
      if (walletChain !== chainId) await switchChainAsync({ chainId: chainId as 1983 | 1990 });
      const wei = value.trim() ? BigInt(Math.round(Number(value) * 1e6)) * 10n ** 12n : 0n;
      let gas: bigint | undefined;
      try {
        const data = encodeDeployData({
          abi: contract.abi as Abi,
          bytecode: contract.bytecode,
          args: parsed.args as unknown[],
        });
        gas = (await publicClient!.estimateGas({ account: address, data, value: wei })) * 4n;
      } catch {
        /* the wallet estimates */
      }
      log(`Deploying ${contract.name} on ${chainConfig(chainId).name}…`);
      const hash = await deployContractAsync({
        abi: contract.abi as [],
        bytecode: contract.bytecode,
        args: parsed.args.length ? (parsed.args as never) : undefined,
        gas,
        value: wei || undefined,
        chainId: chainId as 1983 | 1990,
      } as never);
      // Followed outside this panel, so a reload of Remix or of the page
      // still saves the contract to Projects and says when it confirms.
      void trackTx({
        hash,
        chainId,
        kind: "deploy",
        title: `Deploy ${contract.name}`,
        origin: "remix-plugin",
        from: address,
        record: {
          name: contract.name,
          templateId: "remix",
          templateName: "Remix IDE",
          constructorArgs: {},
          chainId,
          abi: contract.abi as unknown[],
          deployer: address?.toLowerCase(),
        },
      });
      const receipt = await publicClient!.waitForTransactionReceipt({ hash, timeout: 180_000 });
      if (receipt.status !== "success" || !receipt.contractAddress) {
        throw new Error("The deployment reverted.");
      }
      setDeployed({ address: receipt.contractAddress, chainId, contract, args: parsed.args });
      log(`${contract.name} deployed at ${receipt.contractAddress}`);
    } catch (e) {
      const msg = txErrorMessage(e, "Deploy failed");
      setError(msg);
      log(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-4 space-y-3">
      <div>
        <label className="text-[10.5px] uppercase tracking-wider text-meta">Contract</label>
        <select
          value={contract.id}
          onChange={(e) => setSelected(e.target.value)}
          className="mt-1 w-full rounded border border-border bg-background px-2 py-1.5"
          title={contract.id}
        >
          {contracts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} · {c.file.split("/").pop()}
            </option>
          ))}
        </select>
      </div>

      {inputs.map((input, i) => {
        const key = input.name || `arg${i}`;
        return (
          <div key={key}>
            <label className="text-[10.5px] text-meta">
              {input.name || `arg ${i + 1}`}{" "}
              <span className="text-muted-foreground">{input.type}</span>
            </label>
            <input
              value={values[key] ?? ""}
              onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
              className="mt-1 w-full rounded border border-border bg-background px-2 py-1.5"
            />
            {argErrors[key] && <p className="mt-0.5 text-[10.5px] text-danger">{argErrors[key]}</p>}
          </div>
        );
      })}
      {payable && (
        <div>
          <label className="text-[10.5px] text-meta">Value (QIE)</label>
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            inputMode="decimal"
            placeholder="0"
            className="mt-1 w-full rounded border border-border bg-background px-2 py-1.5"
          />
        </div>
      )}

      <button
        onClick={() => void deploy()}
        disabled={busy || !address}
        className="flex w-full items-center justify-center gap-1.5 rounded bg-primary px-3 py-2 font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Rocket className="h-3.5 w-3.5" />
        )}
        {address
          ? `Deploy on ${chainId === qieTestnet.id ? "Testnet" : "Mainnet"}`
          : "Connect a wallet"}
      </button>
      {error && <p className="text-[11px] text-danger">{error}</p>}

      {deployed && (
        <Deployed {...deployed} sources={compilation?.source?.sources ?? {}} log={log} />
      )}
    </section>
  );
}

function Deployed({
  address,
  chainId,
  contract,
  args,
  sources,
  log,
}: {
  address: `0x${string}`;
  chainId: number;
  contract: DeployableContract;
  args: unknown[];
  sources: RemixSources;
  log: (s: string, t?: "info" | "warn" | "error") => void;
}) {
  const { verify, state, message } = useVerifyContract();
  const started = useRef(false);
  const cfg = chainConfig(chainId);
  const devstation = `${devstationExplorerBase(slugForChainId(chainId))}/address/${address}`;

  // Verification starts on its own, from the exact compiler input.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      let input: string;
      try {
        input = standardInputFor(contract, sources);
      } catch (e) {
        log(e instanceof Error ? e.message : "Cannot verify this contract.", "warn");
        return;
      }
      const ok = await verify({
        chainId,
        address,
        contractName: contract.name,
        qualifiedContractName: contract.id,
        sourceCode: sources[contract.file]?.content ?? "",
        compilerVersion: shortVersion(contract.metadata),
        standardJsonInput: input,
        constructorArgs: encodeConstructorArgs(contract.abi, args),
        evmVersion: contract.metadata.settings.evmVersion,
      });
      log(
        ok ? `${contract.name} verified on ${cfg.name}` : `Verification: not confirmed yet`,
        ok ? "info" : "warn",
      );
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="rounded border border-success/40 bg-success/5 p-3">
      <p className="flex items-center gap-1.5 text-success">
        <CheckCircle2 className="h-3.5 w-3.5" /> {contract.name} deployed
      </p>
      <p className="mt-1 break-all text-[11px] text-foreground">{address}</p>
      <p className="mt-2 flex items-center gap-1.5 text-[11px]">
        {state === "verified" ? (
          <>
            <ShieldCheck className="h-3.5 w-3.5 text-success" /> Source verified
          </>
        ) : state === "failed" ? (
          <span className="text-warning" title={message}>
            Verification failed
          </span>
        ) : (
          <>
            <Loader2 className="h-3 w-3 animate-spin text-meta" /> Verifying…
          </>
        )}
      </p>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
        <a
          href={devstation}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary hover:underline"
        >
          DevStation <ExternalLink className="inline h-3 w-3" />
        </a>
        <a
          href={`${cfg.explorerUrl.replace(/\/$/, "")}/address/${address}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-muted-foreground hover:text-foreground"
        >
          QIE explorer <ExternalLink className="inline h-3 w-3" />
        </a>
        {/* Inside Remix this page is another site's frame: the console opens
            in a new tab with the contract filled in. */}
        <a
          href={consoleHref(
            `/hackathons${carryQuery({ chainId, contract: address, title: contract.name })}`,
          )}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary hover:underline"
        >
          Submit to a hackathon <ExternalLink className="inline h-3 w-3" />
        </a>
      </div>
    </div>
  );
}

/** Opened directly rather than inside Remix: how to add it there. */
function Standalone() {
  const url = consoleHref("/remix-plugin");
  const full = url.startsWith("http")
    ? url
    : `${typeof window !== "undefined" ? window.location.origin : ""}${url}`;
  return (
    <div className="mx-auto max-w-md p-8 font-mono text-xs text-foreground">
      <span className="flex items-center gap-1.5 font-semibold">
        <LogoMark className="h-5 w-5" /> QIE for Remix
      </span>
      <h1 className="mt-6 text-base font-semibold">QIE for Remix</h1>
      <p className="mt-2 text-muted-foreground">Deploy and verify on QIE from Remix.</p>
      <ol className="mt-4 list-decimal space-y-1 pl-4 text-muted-foreground">
        <li>Open Remix IDE in DevStation</li>
        <li>Plugin manager → Connect to an external plugin</li>
        <li>
          URL: <span className="text-foreground">{full}</span>
        </li>
        <li>Name: qie · Type: Iframe · Location: Side panel</li>
      </ol>
      <a
        href="/launchkit/remix"
        className="mt-6 inline-block rounded bg-primary px-3 py-2 font-semibold text-primary-foreground"
      >
        Open Remix in DevStation
      </a>
    </div>
  );
}
