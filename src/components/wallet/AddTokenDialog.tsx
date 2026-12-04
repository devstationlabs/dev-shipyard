import { useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { erc20Abi, isAddress } from "viem";
import { useReadContracts } from "wagmi";
import { Loading } from "@/components/shared/Loading";
import { chainConfig } from "@/lib/chains";
import { addCustomToken, cleanToken } from "@/lib/wallet/custom-tokens";
import { Modal } from "./Modal";

/** Add a token by its contract address: name, symbol and decimals are read
 *  from the contract itself, so nobody types them wrong. */
export function AddTokenDialog({
  chainId,
  listed,
  onClose,
  onAdded,
}: {
  chainId: number;
  /** Addresses (lower case) the wallet already shows. */
  listed: Set<string>;
  onClose: () => void;
  onAdded?: (address: `0x${string}`) => void;
}) {
  const [text, setText] = useState("");
  const address = text.trim();
  const valid = isAddress(address, { strict: false });
  const already = valid && listed.has(address.toLowerCase());
  const read = useReadContracts({
    allowFailure: true,
    contracts: (["name", "symbol", "decimals"] as const).map((functionName) => ({
      address: address as `0x${string}`,
      abi: erc20Abi,
      functionName,
      chainId,
    })),
    query: { enabled: valid && !already, retry: 1, staleTime: 60_000 },
  });
  const [name, symbol, decimals] = read.data ?? [];
  const token =
    valid && read.data
      ? cleanToken({
          address,
          name: name?.result,
          symbol: symbol?.result,
          decimals: decimals?.result,
        })
      : null;
  const network = chainConfig(chainId).name;

  const add = () => {
    if (!token) return;
    const res = addCustomToken(chainId, token);
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    toast.success(`${token.symbol} added to your wallet`);
    onAdded?.(token.address);
    onClose();
  };

  let status: ReactNode = null;
  if (address && !valid) status = "Enter a contract address: 0x followed by 40 characters.";
  else if (already) status = "This token is already in your wallet.";
  else if (valid && read.isLoading) status = <Loading label="Reading the token" className="py-3" />;
  else if (valid && read.data && !token)
    status = `No token was found at this address on ${network}. Check the address and the network.`;
  else if (read.isError) status = "The token could not be read. Try again shortly.";

  return (
    <Modal title="Add a token" onClose={onClose}>
      <div className="space-y-4">
        <label className="block">
          <span className="font-mono text-[10.5px] uppercase tracking-wider text-meta">
            Token contract address
          </span>
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            className="mt-1 w-full rounded border border-border bg-background px-3 py-2 font-mono text-xs text-foreground placeholder:text-meta focus:border-primary focus:outline-none"
          />
        </label>

        {token && !already ? (
          <dl className="grid grid-cols-3 gap-3 rounded border border-border bg-background p-3 font-mono text-xs">
            <div className="min-w-0">
              <dt className="text-[10.5px] uppercase tracking-wider text-meta">Symbol</dt>
              <dd className="truncate text-foreground">{token.symbol}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[10.5px] uppercase tracking-wider text-meta">Name</dt>
              <dd className="truncate text-foreground" title={token.name}>
                {token.name}
              </dd>
            </div>
            <div>
              <dt className="text-[10.5px] uppercase tracking-wider text-meta">Decimals</dt>
              <dd className="text-foreground">{token.decimals}</dd>
            </div>
          </dl>
        ) : (
          status && <div className="font-mono text-[11px] text-meta">{status}</div>
        )}

        <p className="font-mono text-[10.5px] text-meta">
          Anyone can create a token with any name. Add only tokens whose address you got from a
          source you trust. Tokens are added on {network}, in this browser.
        </p>

        <button
          onClick={add}
          disabled={!token || already}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded bg-primary px-4 py-2 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" /> Add token
        </button>
      </div>
    </Modal>
  );
}
