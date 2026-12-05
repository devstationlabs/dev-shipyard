import { useQieName } from "@/hooks/useQieIdentity";
import { trackTx, watchTx } from "@/lib/tx-tracker";
import { useEffect, useRef, useState } from "react";
import { useAccount, useConfig, useSignMessage } from "wagmi";
import { sendTransaction, switchChain } from "wagmi/actions";
import { useQueryClient } from "@tanstack/react-query";
import {
  createPublicClient,
  encodeFunctionData,
  formatEther,
  type AbiFunction,
  type PublicClient,
} from "viem";
import { qieMainnet, qieTestnet, rpcTransport } from "@/lib/chains";
import { useTheme } from "@/lib/theme";
import {
  checkBridgeRequest,
  PLUGIN_TAG,
  prepareArgs,
  toPlain,
  type BridgeOp,
  type PrintStatus,
} from "@/lib/plugins/bridge";
import type { PluginEntry } from "@/lib/plugins/store";
import { requestTestnetFunds } from "@/lib/burner/drip-client";
import { dripMessage } from "@/lib/sponsor/drip";
import { useWorkspaceStore } from "@/lib/workspace-store";
import { registerKnownAbi } from "@/lib/burner/approval-details";
import { askNetworkSwitch } from "@/lib/burner/approval";
import { padGasEstimate } from "@/lib/contracts";
import { cn } from "@/lib/utils";
import { PluginLoading } from "./PluginMonogram";

// One plugin's panel, running sandboxed, and DevStation's side of the bridge.
//
// The iframe has allow-scripts and allow-forms only: no allow-same-origin
// (the panel runs on an opaque origin and cannot read DevStation's pages,
// storage or cookies), no popups, no top navigation, no modals. Everything it
// can do goes through postMessage, is checked by checkBridgeRequest against
// the permissions the person granted, and lands here. Transactions go to the
// wallet like any other DevStation transaction, so the review screen shows
// them decoded and the person approves or rejects each one.

export interface PluginHost {
  /** Print to the editor terminal; absent outside the editor. */
  print?: (text: string, status: PrintStatus) => void;
}

export interface CommandRunner {
  run: (name: string, args: string[]) => Promise<void>;
}

const clients = new Map<number, PublicClient>();
function clientFor(chainId: number): PublicClient {
  let c = clients.get(chainId);
  if (!c) {
    const chain = chainId === qieMainnet.id ? qieMainnet : qieTestnet;
    c = createPublicClient({ chain, transport: rpcTransport(chain) }) as PublicClient;
    clients.set(chainId, c);
  }
  return c;
}

/** The SDK's source, fetched once from this DevStation and inlined into
 *  inline panels, so a panel's script never runs before it. */
let sdkSource: Promise<string> | null = null;
function loadSdk(): Promise<string> {
  sdkSource ??= fetch("/plugins/sdk.js")
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
    .catch((e) => {
      sdkSource = null;
      throw e;
    });
  return sdkSource;
}

function withSdk(html: string, sdk: string): string {
  // Nothing in the SDK closes a script element; guard anyway.
  const tag = `<script>${sdk.replace(/<\/script/gi, "<\\/script")}</script>`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + tag) : tag + html;
}

const COMMAND_TIMEOUT = 120_000;

export function PluginFrame({
  entry,
  host,
  hidden,
  onRunner,
  className,
}: {
  entry: PluginEntry;
  host: PluginHost;
  hidden?: boolean;
  /** Called once the panel is ready to run terminal commands. */
  onRunner?: (runner: CommandRunner | null) => void;
  className?: string;
}) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const { address, chainId, connector } = useAccount();
  // The wallet's .qie name, for the panel's header (null when it has none).
  const accountName = useQieName(address)?.full ?? null;
  const config = useConfig();
  const theme = useTheme((s) => s.theme);
  const { signMessageAsync } = useSignMessage();
  const queryClient = useQueryClient();
  const { manifest, granted } = entry;
  // Transactions this plugin sent: told by the tracker once it is closed.
  const watched = useRef<Array<() => void>>([]);
  useEffect(
    () => () => {
      for (const unwatch of watched.current) unwatch();
      watched.current = [];
    },
    [],
  );

  // Mutable state the message handler reads without re-subscribing.
  const live = useRef({ address, accountName, chainId, connector, theme, host, onRunner });
  live.current = { address, accountName, chainId, connector, theme, host, onRunner };
  const grantKey = granted.join(",");
  const busy = useRef<{ write: boolean; drip: boolean }>({ write: false, drip: false });
  const ready = useRef(false);
  const commands = useRef(
    new Map<number, { resolve: () => void; reject: (e: Error) => void; timer: number }>(),
  );
  const nextCommand = useRef(0);

  const inline = manifest.panel && "html" in manifest.panel ? manifest.panel.html : null;
  const [srcDoc, setSrcDoc] = useState<string | undefined>(undefined);
  const [sdkError, setSdkError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!inline) return;
    let gone = false;
    loadSdk().then(
      (sdk) => !gone && setSrcDoc(withSdk(inline, sdk)),
      () => !gone && setSdkError(true),
    );
    return () => {
      gone = true;
    };
  }, [inline]);
  const src = manifest.panel && "url" in manifest.panel ? manifest.panel.url : undefined;

  const context = () => ({
    account: live.current.address ?? null,
    accountName: live.current.address ? live.current.accountName : null,
    chainId: live.current.chainId ?? null,
    theme: live.current.theme,
    plugin: manifest.id,
    permissions: granted,
    networks: manifest.networks,
  });

  const post = (message: Record<string, unknown>) =>
    frameRef.current?.contentWindow?.postMessage({ tag: PLUGIN_TAG, ...message }, "*");

  // Context changes go to the panel as they happen.
  useEffect(() => {
    if (ready.current) post({ kind: "context", context: context() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, accountName, chainId, theme]);

  useEffect(() => {
    const prefix = `[${manifest.id}]`;
    // The same Map for the frame's life: taken once so the cleanup clears it.
    const pending = commands.current;

    const perform = async (op: BridgeOp): Promise<unknown> => {
      const { address: account } = live.current;
      switch (op.method) {
        case "devstation_context":
          return context();
        case "chain_read": {
          const fn = op.abi[0] as AbiFunction;
          const result = await clientFor(op.chainId).readContract({
            address: op.address,
            abi: op.abi,
            functionName: op.functionName,
            args: prepareArgs(fn, op.args) as never,
          });
          return toPlain(result);
        }
        case "chain_balance": {
          const who = op.address ?? account;
          if (!who) throw new Error("Connect a wallet first.");
          return (await clientFor(op.chainId).getBalance({ address: who })).toString();
        }
        case "chain_receipt": {
          const r = await clientFor(op.chainId).waitForTransactionReceipt({
            hash: op.hash,
            timeout: 180_000,
          });
          return toPlain({
            status: r.status,
            blockNumber: r.blockNumber,
            contractAddress: r.contractAddress ?? null,
            transactionHash: r.transactionHash,
            // So a panel can tell a call that "succeeded" but did nothing
            // (Compound's markets emit Failure instead of reverting).
            logs: r.logs.slice(0, 64).map((l) => ({
              address: l.address,
              topics: l.topics,
              data: l.data,
            })),
          });
        }
        case "chain_simulate": {
          if (!account) throw new Error("Connect a wallet first.");
          const fn = op.abi[0] as AbiFunction;
          // Always from the connected wallet: the answer is what sending it
          // would do for this person, and nothing else can be probed.
          const { result } = await clientFor(op.chainId).simulateContract({
            account,
            address: op.address,
            abi: op.abi,
            functionName: op.functionName,
            args: prepareArgs(fn, op.args) as never,
            value: BigInt(op.value),
          } as never);
          return toPlain(result);
        }
        case "wallet_write": {
          if (!account) throw new Error("Connect a wallet first.");
          if (busy.current.write) {
            throw new Error("Another transaction from this plugin is waiting for your review.");
          }
          busy.current.write = true;
          try {
            const current = live.current.chainId;
            if (current !== op.chainId) {
              // Never move the wallet silently: the review screen says "This
              // will switch your wallet to QIE Mainnet" first, and nothing
              // switches unless the person agrees.
              const ok = await askNetworkSwitch(current ?? 0, op.chainId, account, manifest.name);
              if (!ok) throw new Error("Network switch declined: nothing was sent.");
              await switchChain(config, { chainId: op.chainId as 1983 | 1990 });
            }
            const fn = op.abi[0] as AbiFunction;
            // So the review screen shows the call decoded.
            registerKnownAbi(op.abi);
            const data = encodeFunctionData({
              abi: op.abi,
              functionName: op.functionName,
              args: prepareArgs(fn, op.args) as never,
            });
            const value = BigInt(op.value);
            // An explicit gas limit, padded from the estimate (padGasEstimate,
            // the same policy as every deploy path): QIE's estimator lowballs
            // storage writes, so the raw estimate runs them out of gas. If
            // estimating fails the wallet estimates (and the review screen
            // warns that it will probably fail).
            let gas: bigint | undefined;
            try {
              gas = padGasEstimate(
                await clientFor(op.chainId).estimateGas({
                  account,
                  to: op.address,
                  data,
                  value,
                }),
              );
            } catch {
              /* the wallet estimates */
            }
            const hash = await sendTransaction(config, {
              account,
              chainId: op.chainId as 1983 | 1990,
              to: op.address,
              data,
              value,
              gas,
            });
            // Followed outside the plugin: a swap still settles, and the
            // person still hears how it went, if the plugin's page is left.
            void trackTx({
              hash,
              chainId: op.chainId,
              kind: /approve/i.test(op.functionName)
                ? "approve"
                : /swap/i.test(op.functionName)
                  ? "swap"
                  : "call",
              title: `${manifest.name}: ${op.functionName}`,
              origin: `plugin:${manifest.id}`,
              from: account,
            });
            // The plugin shows its own result while it is open.
            watched.current.push(watchTx(hash));
            return hash;
          } finally {
            busy.current.write = false;
          }
        }
        case "editor_write": {
          const ws = useWorkspaceStore.getState();
          ws.hydrate();
          ws.writeFiles([{ path: op.path, content: op.content }]);
          live.current.host.print?.(`${prefix} added ${op.path}`, "success");
          return op.path;
        }
        case "terminal_print":
          live.current.host.print?.(`${prefix} ${op.text}`, op.status);
          return null;
        case "command_done": {
          const pending = commands.current.get(op.id);
          if (pending) {
            commands.current.delete(op.id);
            window.clearTimeout(pending.timer);
            if (op.ok) pending.resolve();
            else pending.reject(new Error(op.error ?? "The command failed."));
          }
          return null;
        }
        case "faucet_drip": {
          if (!account) throw new Error("Connect a wallet first.");
          if (busy.current.drip) throw new Error("Already asking.");
          busy.current.drip = true;
          try {
            const result = await requestTestnetFunds(
              live.current.connector?.id === "devstation-burner"
                ? undefined
                : async (issuedAt) => ({
                    address: account,
                    signature: await signMessageAsync({
                      message: dripMessage({ address: account, issuedAt }),
                    }),
                  }),
            );
            void queryClient.invalidateQueries({ queryKey: ["balance"] });
            if (result.status === "sent") {
              const amount = `${formatEther(BigInt(result.amountWei))} test QIE`;
              return {
                ok: true,
                message: result.confirmed
                  ? `${amount} is in your wallet.`
                  : `${amount} sent: it shows in your wallet once the transfer is confirmed.`,
                // Public on chain anyway: lets the panel link to the transfer.
                txHash: result.txHash || null,
              };
            }
            if (result.status === "already-funded") {
              return { ok: true, message: "Your wallet already has enough test QIE." };
            }
            return { ok: false, message: result.message };
          } finally {
            busy.current.drip = false;
          }
        }
        case "open_url":
          window.open(op.url, "_blank", "noopener,noreferrer");
          return null;
      }
    };

    const onMessage = async (event: MessageEvent) => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const msg = event.data as
        | { tag?: string; kind?: string; id?: number; method?: string; params?: unknown }
        | undefined;
      if (!msg || msg.tag !== PLUGIN_TAG) return;

      if (msg.kind === "ready") {
        ready.current = true;
        post({ kind: "context", context: context() });
        live.current.onRunner?.({
          run: (name, args) =>
            new Promise<void>((resolve, reject) => {
              const id = ++nextCommand.current;
              const timer = window.setTimeout(() => {
                commands.current.delete(id);
                reject(new Error("The plugin did not answer in time."));
              }, COMMAND_TIMEOUT);
              commands.current.set(id, { resolve, reject, timer });
              post({ kind: "command", id, name, args });
            }),
        });
        return;
      }
      if (msg.kind !== "request" || typeof msg.id !== "number") return;
      const reply = (body: { result?: unknown; error?: string }) =>
        post({ kind: "result", id: msg.id, ...body });

      const checked = checkBridgeRequest(manifest, granted, msg.method, msg.params);
      if (!checked.ok) return reply({ error: checked.error });
      try {
        reply({ result: (await perform(checked.op)) ?? null });
      } catch (e) {
        const err = e as { shortMessage?: string; message?: string };
        reply({ error: (err.shortMessage ?? err.message ?? "That failed.").slice(0, 500) });
      }
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      ready.current = false;
      live.current.onRunner?.(null);
      for (const p of pending.values()) {
        window.clearTimeout(p.timer);
        p.reject(new Error("The plugin was closed."));
      }
      pending.clear();
    };
    // The manifest and grants are fixed for a mounted frame (the key changes
    // when they do); everything else is read through `live`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest, grantKey, config]);

  if (!manifest.panel) return null;
  if (sdkError) {
    return hidden ? null : (
      <div className="absolute inset-0 flex items-center justify-center p-6">
        <p className="max-w-xs rounded-[12px] border border-destructive/40 bg-destructive/10 p-4 text-center text-sm text-destructive">
          The plugin could not start: DevStation&apos;s plugin SDK did not load. Reload the page.
        </p>
      </div>
    );
  }
  // The parent positions this relative: the loading state covers the frame
  // until its page has loaded (and had its theme), then fades out.
  return (
    <>
      {!loaded && !hidden && <PluginLoading manifest={manifest} />}
      {(!inline || srcDoc) && (
        <iframe
          ref={frameRef}
          title={`${manifest.name} plugin`}
          srcDoc={srcDoc}
          src={src}
          // No allow-same-origin, popups, top navigation or modals: see above.
          sandbox="allow-scripts allow-forms"
          referrerPolicy="no-referrer"
          allow=""
          hidden={hidden}
          onLoad={() => window.setTimeout(() => setLoaded(true), 80)}
          className={cn(
            className ?? "h-full w-full border-0",
            "bg-background transition-opacity duration-300 motion-reduce:transition-none",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      )}
    </>
  );
}
