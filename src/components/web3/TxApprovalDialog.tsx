import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePublicClient } from "wagmi";
import { formatEther, type Hex } from "viem";
import {
  AlertTriangle,
  ArrowLeftRight,
  BadgeCheck,
  FileCode2,
  Fuel,
  KeyRound,
  PenLine,
  Rocket,
  Send,
  ShieldAlert,
  X,
} from "lucide-react";
import { LogoMark } from "@/components/shared/Logo";
import { WalletText } from "@/components/builder/BuilderName";
import { useLabelLookup } from "@/hooks/useContractLabels";
import { useQieName } from "@/hooks/useQieIdentity";
import { getExplorerData } from "@/lib/api/explorer.functions";
import {
  registerApprovalDialog,
  useApprovalQueue,
  type PendingApproval,
} from "@/lib/burner/approval";
import { cn } from "@/lib/utils";
import { TestnetDripButton } from "./TestnetDripButton";
import { qieTestnet } from "@/lib/chains";
import { selectorNames } from "@/lib/burner/selector-names";
import { devStationContract, explainDevStationCall } from "@/lib/devstation-contracts";
import { explainPluginCall, officialPluginContract } from "@/lib/plugins/known";

// DevStation Wallet's approval screen.
//
// Replaces the browser's confirm() box ("console.devstation.online says…"),
// which looked exactly like the prompt a phishing page can raise. Everything a
// person needs to decide is here, in DevStation's own design: which network
// (and whether its money is real), what is being done, to which contract (its
// registered name, and whether its source is verified), how much is sent, and
// what it will cost in gas. Requests that hand over spending power, or that
// will fail, say so before anything is signed.

const shortHex = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`;

function fmt(wei: bigint, symbol: string): string {
  const text = formatEther(wei);
  const [whole, frac = ""] = text.split(".");
  const trimmed = frac.slice(0, 6).replace(/0+$/, "");
  const shown = trimmed ? `${whole}.${trimmed}` : whole;
  return `${shown === "0" && wei > 0n ? "<0.000001" : shown} ${symbol}`;
}

export function TxApprovalDialog() {
  const current = useApprovalQueue((s) => s.current);
  const answer = useApprovalQueue((s) => s.answer);

  useEffect(() => registerApprovalDialog(), []);

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") answer(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, answer]);

  if (!current) return null;
  return <ApprovalCard key={current.id} request={current} onAnswer={answer} />;
}

/** How long Approve stays inactive after a request appears. */
export const ARM_DELAY_MS = 800;

function ApprovalCard({
  request,
  onAnswer,
}: {
  request: PendingApproval;
  onAnswer: (approved: boolean) => void;
}) {
  const { details, from, tx, external, origin } = request;
  const { network } = details;
  // Approve does nothing for a moment after the request appears, so a click
  // or key press meant for the page underneath cannot approve a request that
  // a page timed to pop up under it.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), ARM_DELAY_MS);
    return () => clearTimeout(t);
  }, []);
  const unreadable = details.kind === "typed-data" && !!details.typed?.unreadable;
  const isTx = details.kind === "deploy" || details.kind === "call" || details.kind === "transfer";
  const isSwitch = details.kind === "switch-network";
  const title =
    details.kind === "deploy"
      ? "Deploy a contract"
      : details.kind === "transfer"
        ? `Send ${network.symbol}`
        : details.kind === "call"
          ? "Approve transaction"
          : isSwitch
            ? "Switch network"
            : "Sign a message";
  const Icon =
    details.kind === "deploy"
      ? Rocket
      : details.kind === "transfer"
        ? Send
        : details.kind === "call"
          ? FileCode2
          : isSwitch
            ? ArrowLeftRight
            : PenLine;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-approval-title"
    >
      <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-xl border border-border bg-surface shadow-2xl">
        {/* Who is asking: DevStation's own wallet, on which network. */}
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          <LogoMark className="h-6 w-6" />
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[11px] font-semibold text-foreground">
              {external ? `DevStation review · ${external}` : "DevStation Wallet"}
            </div>
            <div className="truncate font-mono text-[10.5px] text-meta">
              <WalletText address={from} />
            </div>
            {origin && (
              <div className="truncate font-mono text-[10.5px] font-semibold text-warning">
                Requested by {origin}
              </div>
            )}
          </div>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10.5px] font-semibold",
              !network.supported
                ? "border-destructive/50 bg-destructive/10 text-destructive"
                : network.testnet
                  ? "border-warning/50 bg-warning/10 text-warning"
                  : "border-success/50 bg-success/10 text-success",
            )}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                !network.supported
                  ? "bg-destructive"
                  : network.testnet
                    ? "bg-warning"
                    : "bg-success",
              )}
            />
            {network.name}
          </span>
          <button
            onClick={() => onAnswer(false)}
            className="rounded p-1 text-meta hover:bg-surface-2 hover:text-foreground"
            aria-label="Reject"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-4 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
              <Icon className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 id="tx-approval-title" className="font-mono text-base font-bold text-foreground">
                {title}
              </h2>
              <p className="text-xs text-muted-foreground">
                {!network.supported
                  ? "Your wallet is not on a QIE network. Check it before continuing."
                  : network.testnet
                    ? "Test network: nothing here has real value."
                    : `${network.name}: this uses real funds and cannot be undone.`}
              </p>
            </div>
          </div>

          {isSwitch ? (
            <div className="space-y-3">
              <Warning>
                <strong>This will switch your wallet to {network.name}.</strong>{" "}
                {details.switchFrom ? `It is on ${details.switchFrom.name} now. ` : ""}
                {origin ? `${origin} asks for this before sending a transaction there. ` : ""}
                You will review that transaction next.
              </Warning>
            </div>
          ) : isTx ? (
            <TransactionFacts request={request} tx={tx} />
          ) : details.kind === "message" ? (
            <MessageFacts
              text={details.message?.text ?? ""}
              readable={!!details.message?.readable}
            />
          ) : (
            <TypedFacts details={details} />
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-border px-4 py-3">
          <button
            onClick={() => onAnswer(false)}
            className="rounded border border-border px-4 py-2.5 font-mono text-xs font-semibold text-foreground hover:bg-surface-2"
          >
            Reject
          </button>
          <button
            onClick={() => onAnswer(true)}
            disabled={!armed || unreadable}
            className="rounded bg-primary px-4 py-2.5 font-mono text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSwitch
              ? `Switch to ${network.name}`
              : external
                ? `Continue in ${external}`
                : isTx
                  ? details.kind === "deploy"
                    ? "Deploy"
                    : "Approve"
                  : "Sign"}
          </button>
        </div>
        <p className="px-4 pb-3 text-center font-mono text-[10.5px] text-meta">
          {isSwitch
            ? "Nothing is signed or sent by switching."
            : external
              ? `${external} asks you to confirm next. DevStation never sees your key.`
              : "Signed in this browser. DevStation never sees your key."}
        </p>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/60 py-2 last:border-0">
      <span className="shrink-0 font-mono text-[11px] text-meta">{label}</span>
      <span className="min-w-0 text-right font-mono text-[11px] text-foreground">{children}</span>
    </div>
  );
}

function Warning({
  tone = "warning",
  children,
}: {
  tone?: "warning" | "danger";
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex gap-2 rounded border p-2.5 text-xs leading-relaxed",
        tone === "danger"
          ? "border-destructive/50 bg-destructive/10 text-foreground"
          : "border-warning/50 bg-warning/10 text-foreground",
      )}
    >
      {tone === "danger" ? (
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
      ) : (
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
      )}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** A contract or wallet, the way people can trust it.
 *
 *  Only a hard-coded allowlist names a contract here: DevStation's own
 *  contracts and the QIE contracts its official plugins ship (QIEDEX router,
 *  QIELend, QIE ID, WQIE, QUSDC). Everything else is shown by its address.
 *  A label from the label registry is anyone's claim (any wallet can submit
 *  one for any address, and a phishing contract would call itself "QIEDEX
 *  Router"), and so is a verified contract's own Solidity name: those appear
 *  at most as a neutral note under the address, never as its identity. */
function Counterparty({ address, chainId }: { address: string; chainId: number }) {
  const own = devStationContract(address, chainId);
  // QIE's own contracts (QIEDEX, QIELend, WQIE, QUSDC), as DevStation's
  // official plugins name them.
  const known = own ? null : officialPluginContract(address, chainId);
  const allowlisted = !!own || !!known;
  const { name: label, approved } = useLabelLookup(allowlisted ? undefined : address);
  const { data: info } = useQuery({
    queryKey: ["approval-address", chainId, address.toLowerCase()],
    staleTime: 60_000,
    enabled: !allowlisted,
    queryFn: async () => {
      const res = await getExplorerData({ data: { chainId, path: `/addresses/${address}` } });
      if (!res.ok) return null;
      const d = res.data as { is_contract?: boolean; is_verified?: boolean; name?: string | null };
      return { contract: !!d.is_contract, verified: !!d.is_verified, name: d.name ?? null };
    },
  });
  // A wallet's .qie name says who holds it; a contract is never named by one.
  const qie = useQieName(allowlisted || info?.contract !== false ? undefined : address);
  if (own) {
    return (
      <span className="inline-flex flex-col items-end gap-0.5">
        <span className="inline-flex items-center gap-1">
          <span className="text-info">{own.name}</span>
          <span className="text-meta" title={address}>
            {shortHex(address)}
          </span>
        </span>
        <span className="text-[10.5px] text-meta">DevStation&apos;s own contract</span>
      </span>
    );
  }
  if (known) {
    return (
      <span className="inline-flex flex-col items-end gap-0.5">
        <span className="inline-flex items-center gap-1">
          <span className="text-info">{known.name}</span>
          <span className="text-meta" title={address}>
            {shortHex(address)}
          </span>
        </span>
        <span className="text-[10.5px] text-meta">{known.about}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-col items-end gap-0.5">
      {/* The identity is the address itself. */}
      <span className="text-foreground" title={address}>
        {shortHex(address)}
      </span>
      {label && (
        <span
          className="max-w-[15rem] truncate text-[10.5px] text-warning"
          title="Anyone can submit a label for any address. It does not prove what this contract is."
        >
          {approved ? "registry label" : "community label"}: {label} (unverified)
        </span>
      )}
      {!label && info?.contract && info.name && (
        <span
          className="max-w-[15rem] truncate text-[10.5px] text-meta"
          title="The name the contract's own source gives itself. Anyone can choose any name."
        >
          calls itself {info.name} (unverified)
        </span>
      )}
      {qie && <span className="text-[10.5px] text-meta">wallet holds {qie.full}</span>}
      {info?.contract &&
        (info.verified ? (
          <span className="inline-flex items-center gap-1 text-[10.5px] text-success">
            <BadgeCheck className="h-3 w-3" /> Verified source
          </span>
        ) : (
          <span className="text-[10.5px] text-warning">Source not verified</span>
        ))}
    </span>
  );
}

function TransactionFacts({
  request,
  tx,
}: {
  request: PendingApproval;
  tx?: Record<string, unknown>;
}) {
  const { details, from } = request;
  const { network } = details;
  const client = usePublicClient({ chainId: network.chainId });
  const value = BigInt(details.value?.wei ?? "0");

  // The real cost, worked out the way the transaction will be sent. A failed
  // estimate almost always means the transaction would revert: said up front,
  // so nobody pays gas to find out.
  const estimate = useQuery({
    queryKey: ["approval-estimate", request.id],
    enabled: !!client && !!tx,
    retry: false,
    queryFn: async () => {
      const [price, balance] = await Promise.all([
        client!.getGasPrice(),
        client!.getBalance({ address: from as Hex }),
      ]);
      let gas: bigint | null = details.gas ? BigInt(details.gas) : null;
      let failure: string | null = null;
      try {
        const est = await client!.estimateGas({
          account: from as Hex,
          to: (tx?.to as Hex | undefined) ?? undefined,
          data: ((tx?.data ?? tx?.input) as Hex | undefined) ?? undefined,
          value,
        });
        gas ??= est;
      } catch (e) {
        failure =
          (e as { shortMessage?: string }).shortMessage ??
          (e instanceof Error ? e.message : "unknown");
      }
      const perGas = details.maxFeePerGas ? BigInt(details.maxFeePerGas) : price;
      return { fee: gas !== null ? gas * perGas : null, balance, failure };
    },
  });

  const fee = estimate.data?.fee ?? null;
  // The wallet fills in gas and fee before asking, so these are the limits the
  // transaction is signed with: the most it can cost.
  const exactFee = !!details.gas && !!details.maxFeePerGas;
  const total = fee !== null ? value + fee : null;
  const short = estimate.data && total !== null && estimate.data.balance < total;
  const grant = details.grant;

  const explained =
    details.to && details.call
      ? (explainDevStationCall(details.to, network.chainId, details.call.name) ??
        explainPluginCall(details.to, network.chainId, details.call.name))
      : null;

  // A call DevStation has no ABI for (a contract compiled in Remix, say): a
  // probable name from a public signature list, checked against the selector.
  const guess = useQuery({
    queryKey: ["selector-name", details.selector],
    enabled: details.kind === "call" && !details.call && !!details.selector,
    staleTime: Infinity,
    queryFn: () => selectorNames(details.selector ?? ""),
  });
  const probable = guess.data?.[0];

  const action = useMemo(() => {
    if (details.kind === "deploy")
      return `New contract, ${details.dataBytes.toLocaleString()} bytes`;
    if (details.kind === "transfer") return `Send ${fmt(value, network.symbol)}`;
    if (details.call) return `${details.call.name}()`;
    if (probable) return `${probable} (probably; ${details.selector})`;
    return `Unknown function ${details.selector ?? ""}`;
  }, [details, network.symbol, value, probable]);

  return (
    <div className="space-y-3">
      {grant && !grant.revoke && (
        <Warning tone="danger">
          <strong>This gives spending rights.</strong>{" "}
          {grant.standard === "token" ? (
            <>
              <WalletText address={grant.spender} className="font-mono" /> will be able to move{" "}
              {grant.amount === "unlimited" ? <strong>all</strong> : "up to the approved amount of"}{" "}
              this token from your wallet{grant.amount === "unlimited" ? ", now and later" : ""}.
            </>
          ) : (
            <>
              <WalletText address={grant.spender} className="font-mono" /> will be able to move{" "}
              <strong>every NFT you hold in this collection</strong>.
            </>
          )}{" "}
          Only approve if you trust it.
        </Warning>
      )}
      {estimate.data?.failure && (
        <Warning>
          <strong>This will probably fail.</strong> The network rejected a test run:{" "}
          <span className="break-words font-mono text-[11px]">
            {estimate.data.failure.slice(0, 200)}
          </span>
        </Warning>
      )}
      {short && (
        <Warning>
          Not enough {network.symbol} in this wallet for the amount plus gas.
          {network.testnet && network.chainId === qieTestnet.id && (
            <TestnetDripButton className="mt-2 flex" />
          )}
        </Warning>
      )}
      {explained && (
        <p className="rounded border border-info/30 bg-info/5 px-3 py-2 text-[12px] leading-relaxed text-foreground">
          {explained}
        </p>
      )}

      <div className="rounded border border-border bg-background/60 px-3">
        <Row label="Action">{action}</Row>
        {details.to && (
          <Row label={details.kind === "transfer" ? "To" : "Contract"}>
            <Counterparty address={details.to} chainId={network.chainId} />
          </Row>
        )}
        {details.call && details.call.args.length > 0 && (
          <Row label="Details">
            <span className="flex flex-col items-end gap-0.5">
              {details.call.args.slice(0, 6).map((a) => (
                <span key={a.name} className="max-w-[16rem] truncate" title={a.value}>
                  <span className="text-meta">{a.name}: </span>
                  {/^0x[a-fA-F0-9]{40}$/.test(a.value) ? <WalletText address={a.value} /> : a.value}
                </span>
              ))}
            </span>
          </Row>
        )}
        <Row label="Amount">
          <span className={value > 0n ? "font-semibold" : undefined}>
            {fmt(value, network.symbol)}
          </span>
        </Row>
        <Row label={exactFee ? "Max network fee" : "Network fee"}>
          <span className="inline-flex items-center gap-1">
            <Fuel className="h-3 w-3 text-meta" />
            {estimate.isLoading
              ? "estimating…"
              : fee !== null
                ? `${exactFee ? "up to " : "≈ "}${fmt(fee, network.symbol)}`
                : "unknown"}
          </span>
        </Row>
        {total !== null && value > 0n && (
          <Row label="Total">
            <span className="font-semibold">{fmt(total, network.symbol)}</span>
          </Row>
        )}
      </div>
    </div>
  );
}

function MessageFacts({ text, readable }: { text: string; readable: boolean }) {
  const signIn = /wants you to sign in with your Ethereum account/i.test(text);
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {signIn
          ? "Sign-in: proves you own this wallet. Free; moves no funds."
          : "Free, sends nothing. Only sign what you understand."}
      </p>
      <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded border border-border bg-background/60 p-3 font-mono text-[11px] text-foreground">
        {readable ? text : `Unreadable data (hex):\n${text}`}
      </pre>
    </div>
  );
}

function TypedFacts({ details }: { details: PendingApproval["details"] }) {
  const t = details.typed;
  const grants = !!t?.risky;
  return (
    <div className="space-y-3">
      {t?.unreadable && (
        <Warning tone="danger">
          <strong>This signature request could not be read</strong>, so it cannot be checked. It
          cannot be signed here.
        </Warning>
      )}
      {grants && (
        <Warning tone="danger">
          <strong>This signature can hand over tokens or act for you</strong> (a permit, order or
          authorisation). Anyone holding it can use it until it expires. Only sign for an app you
          trust, and check every field below.
        </Warning>
      )}
      <div className="rounded border border-border bg-background/60 px-3">
        {t?.app && <Row label="App">{t.app}</Row>}
        {t?.contract && (
          <Row label="Contract">
            <Counterparty address={t.contract} chainId={details.network.chainId} />
          </Row>
        )}
        {t?.version && <Row label="Version">{t.version}</Row>}
        {t?.chainId && <Row label="Chain ID">{t.chainId}</Row>}
        {t?.salt && (
          <Row label="Salt">
            <span className="break-all">{t.salt}</span>
          </Row>
        )}
        {t?.primaryType && <Row label="Type">{t.primaryType}</Row>}
        {t?.fields.map((f) => (
          <Row key={f.name} label={f.name}>
            <span className="break-all">{f.value}</span>
          </Row>
        ))}
      </div>
      <p className="inline-flex items-center gap-1 text-[10.5px] text-meta">
        <KeyRound className="h-3 w-3" /> Signing costs no gas.
      </p>
    </div>
  );
}
