import { useEffect, useMemo, useRef, useState } from "react";
import { trackTx, watchTx } from "@/lib/tx-tracker";
import { ArrowUpRight, Loader2 } from "lucide-react";
import { LogoAnimation } from "@/components/shared/LogoLoader";
import { Link } from "@tanstack/react-router";
import { erc20Abi, isAddress, type Hash } from "viem";
import { usePublicClient, useSendTransaction, useWriteContract } from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { useActiveChain } from "@/hooks/useActiveChain";
import { resolveQieName } from "@/lib/api/qie.functions";
import { formatAmount, parseAmount, recipientKind } from "@/lib/wallet/amounts";
import { slugForChainId } from "@/lib/explorer/network";
import { truncateAddress } from "@/lib/wallet";
import { Modal } from "./Modal";
import type { WalletAsset } from "./types";

type Step =
  | { at: "form" }
  | { at: "review"; to: `0x${string}`; name: string | null; value: bigint }
  | { at: "sending" }
  | { at: "done"; hash: Hash; ok: boolean };

/** A plain transfer costs 21,000 gas; a token transfer is padded well past
 *  what one usually costs, so "Max" never leaves too little for the fee. */
const NATIVE_GAS = 21_000n;
const FEE_HEADROOM = 2n;

function errorText(e: unknown): string {
  const err = e as { shortMessage?: string; message?: string; name?: string };
  const msg = err.shortMessage ?? err.message ?? "The transfer failed.";
  if (/reject|denied|cancel/i.test(msg)) return "Cancelled.";
  return msg.split("\n")[0].slice(0, 240);
}

export function SendDialog({
  from,
  assets,
  initial,
  onClose,
}: {
  from: `0x${string}`;
  assets: WalletAsset[];
  initial?: string;
  onClose: () => void;
}) {
  const { chainId, config, walletMismatch, syncWallet } = useActiveChain();
  const client = usePublicClient({ chainId });
  // The transfer this dialog is showing: its outcome is the dialog's to tell
  // while it is open, and the tracker's once it is closed.
  const unwatchRef = useRef<(() => void) | null>(null);
  useEffect(() => () => unwatchRef.current?.(), []);
  const queryClient = useQueryClient();
  const { sendTransactionAsync } = useSendTransaction();
  const { writeContractAsync } = useWriteContract();

  const [assetKey, setAssetKey] = useState(initial ?? assets[0]?.key ?? "native");
  const asset = assets.find((a) => a.key === assetKey) ?? assets[0];
  const native = assets.find((a) => a.kind === "native");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step>({ at: "form" });

  const parsed = useMemo(
    () => (asset ? parseAmount(amount, asset.decimals) : null),
    [amount, asset],
  );

  if (!asset) return null;

  /** The most that leaves enough QIE for the network fee. */
  const fillMax = async () => {
    setError(null);
    if (asset.kind === "erc20") {
      setAmount(formatAmount(asset.balance, asset.decimals, asset.decimals).replace(/,/g, ""));
      return;
    }
    try {
      const price = (await client?.getGasPrice()) ?? 0n;
      const fee = price * NATIVE_GAS * FEE_HEADROOM;
      const max = asset.balance > fee ? asset.balance - fee : 0n;
      setAmount(formatAmount(max, asset.decimals, asset.decimals).replace(/,/g, ""));
    } catch {
      setError("Could not read the network fee. Enter an amount instead.");
    }
  };

  const review = async () => {
    setError(null);
    if (!parsed?.ok) return setError(parsed?.message ?? "Enter an amount.");
    if (parsed.value > asset.balance) {
      return setError(`You have ${formatAmount(asset.balance, asset.decimals)} ${asset.symbol}.`);
    }
    if (asset.kind === "erc20" && (native?.balance ?? 0n) === 0n) {
      return setError(`Sending a token needs a little ${native?.symbol ?? "QIE"} for the fee.`);
    }
    const kind = recipientKind(recipient);
    if (kind === "invalid") return setError("Enter a 0x address or a QIE ID like name.qie.");
    setBusy(true);
    try {
      let to: `0x${string}`;
      let name: string | null = null;
      if (kind === "address") {
        if (!isAddress(recipient.trim(), { strict: false })) {
          return setError("That address is not valid.");
        }
        to = recipient.trim() as `0x${string}`;
      } else {
        const found = await resolveQieName({ data: { name: recipient } });
        if (!found)
          return setError(`${recipient.trim().toLowerCase()} does not point to a wallet.`);
        to = found.address as `0x${string}`;
        name = found.name;
      }
      if (asset.kind === "native") {
        const price = (await client?.getGasPrice()) ?? 0n;
        if (parsed.value + price * NATIVE_GAS > asset.balance) {
          return setError(`Not enough ${asset.symbol} for this amount and the network fee.`);
        }
      }
      setStep({ at: "review", to, name, value: parsed.value });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const send = async (r: Extract<Step, { at: "review" }>) => {
    const { to, value } = r;
    setError(null);
    setStep({ at: "sending" });
    try {
      // The approval screen signs for the chain it is on: move it first.
      if (walletMismatch) await syncWallet();
      const hash =
        asset.kind === "native"
          ? await sendTransactionAsync({ to, value, chainId })
          : await writeContractAsync({
              address: asset.address!,
              abi: erc20Abi,
              functionName: "transfer",
              args: [to, value],
              chainId,
            });
      // Followed outside this dialog too: closing it, leaving the page or
      // reloading no longer hides whether the transfer went through.
      void trackTx({
        hash,
        chainId,
        kind: "send",
        title: `Send ${formatAmount(value, asset.decimals)} ${asset.symbol} to ${r.name ?? `${to.slice(0, 6)}…${to.slice(-4)}`}`,
        origin: "wallet",
        from,
      });
      unwatchRef.current?.();
      unwatchRef.current = watchTx(hash);
      const receipt = await client!.waitForTransactionReceipt({ hash });
      setStep({ at: "done", hash, ok: receipt.status === "success" });
      void queryClient.invalidateQueries();
    } catch (e) {
      setError(errorText(e));
      setStep(r);
    }
  };

  const field =
    "w-full rounded border border-border bg-background px-3 py-2 font-mono text-xs text-foreground focus:border-primary focus:outline-none";

  return (
    <Modal title={`Send on ${config.name}`} onClose={onClose}>
      {step.at === "form" && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void review();
          }}
        >
          <label className="block">
            <span className="mb-1 block font-mono text-[10.5px] uppercase tracking-wider text-meta">
              Asset
            </span>
            <select
              value={assetKey}
              onChange={(e) => setAssetKey(e.target.value)}
              className={field}
            >
              {assets.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.symbol} · {formatAmount(a.balance, a.decimals)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block font-mono text-[10.5px] uppercase tracking-wider text-meta">
              To
            </span>
            <input
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder="0x… or name.qie"
              autoComplete="off"
              spellCheck={false}
              className={field}
            />
          </label>
          <label className="block">
            <span className="mb-1 flex items-center justify-between font-mono text-[10.5px] uppercase tracking-wider text-meta">
              Amount
              <button
                type="button"
                onClick={() => void fillMax()}
                className="normal-case tracking-normal text-primary hover:underline"
              >
                Max
              </button>
            </span>
            <div className="relative">
              <input
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                inputMode="decimal"
                placeholder="0.0"
                autoComplete="off"
                className={`${field} pr-16`}
              />
              <span className="absolute inset-y-0 right-3 flex items-center font-mono text-xs text-meta">
                {asset.symbol}
              </span>
            </div>
            <span className="mt-1 block font-mono text-[10.5px] text-meta">
              Available: {formatAmount(asset.balance, asset.decimals)} {asset.symbol}
            </span>
          </label>
          {error && <p className="font-mono text-xs text-danger">{error}</p>}
          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-1.5 rounded bg-primary px-3 py-2 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Review
          </button>
        </form>
      )}

      {step.at === "review" && (
        <div className="space-y-3">
          <dl className="space-y-2 rounded border border-border bg-background p-3 font-mono text-xs">
            <Line label="Send">
              {formatAmount(step.value, asset.decimals, asset.decimals)} {asset.symbol}
            </Line>
            <Line label="From">{truncateAddress(from)}</Line>
            <Line label="To">
              {step.name && <span className="block text-foreground">{step.name}</span>}
              <span className="break-all">{step.to}</span>
            </Line>
            <Line label="Network">{config.name}</Line>
          </dl>
          {step.to.toLowerCase() === from.toLowerCase() && (
            <p className="font-mono text-xs text-warning">This is your own address.</p>
          )}
          <p className="font-mono text-[10.5px] text-meta">
            Transfers on chain cannot be undone. Check the address before you confirm.
          </p>
          {error && <p className="font-mono text-xs text-danger">{error}</p>}
          <div className="flex gap-2">
            <button
              onClick={() => {
                setError(null);
                setStep({ at: "form" });
              }}
              className="flex-1 rounded border border-border px-3 py-2 font-mono text-xs text-muted-foreground hover:text-foreground"
            >
              Back
            </button>
            <button
              onClick={() => void send(step)}
              className="flex-1 rounded bg-primary px-3 py-2 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover"
            >
              Confirm and send
            </button>
          </div>
        </div>
      )}

      {step.at === "sending" && (
        <div className="flex flex-col items-center gap-3 py-6 font-mono text-xs text-muted-foreground">
          <LogoAnimation size="md" />
          Approve the transfer, then wait for it to confirm.
        </div>
      )}

      {step.at === "done" && (
        <div className="space-y-3 text-center">
          <p className={`font-mono text-sm ${step.ok ? "text-success" : "text-danger"}`}>
            {step.ok ? "Sent." : "The transfer failed on chain."}
          </p>
          <Link
            to="/explorer/$network/tx/$hash"
            params={{ network: slugForChainId(chainId), hash: step.hash }}
            className="inline-flex items-center gap-1 font-mono text-xs text-primary hover:underline"
          >
            View transaction <ArrowUpRight className="h-3 w-3" />
          </Link>
          <button
            onClick={onClose}
            className="block w-full rounded border border-border px-3 py-2 font-mono text-xs text-muted-foreground hover:text-foreground"
          >
            Done
          </button>
        </div>
      )}
    </Modal>
  );
}

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-16 shrink-0 text-meta">{label}</dt>
      <dd className="min-w-0 text-muted-foreground">{children}</dd>
    </div>
  );
}
