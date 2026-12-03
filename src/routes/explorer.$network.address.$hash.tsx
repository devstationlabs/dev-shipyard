import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Wallet, FileCode2, CheckCircle2 } from "lucide-react";
import { useExplorer, usePagedExplorer } from "@/hooks/useExplorer";
import { useLabel } from "@/hooks/useContractLabels";
import { useExplorerNetwork, chainIdForSlug, familyForSlug } from "@/lib/explorer/network";
import { nativeSymbol } from "@/lib/chains";
import { storage } from "@/lib/storage";
import { ContractInteractor } from "@/components/editor/ContractInteractor";
import {
  Card,
  StatCard,
  CopyBtn,
  AddrLink,
  TxLink,
  TokenLink,
  Tabs,
  Spinner,
  Empty,
  ErrorState,
} from "@/components/explorer/ui";
import { TxTable, Pager } from "@/components/explorer/lists";
import { formatQie, formatUnits, timeAgo, withCommas } from "@/lib/explorer/format";
import { useQieName } from "@/hooks/useQieIdentity";
import type {
  ExAddress,
  ExAddrCounters,
  ExTx,
  ExTokenTransfer,
  ExTokenBalance,
  ExLog,
  ExInternalTx,
} from "@/lib/explorer/types";

export const Route = createFileRoute("/explorer/$network/address/$hash")({
  head: () => ({ meta: [{ title: "Address - Explorer" }] }),
  component: AddressPage,
});

function AddressPage() {
  const { hash } = Route.useParams();
  const network = useExplorerNetwork();
  const chainId = chainIdForSlug(network);
  const symbol = nativeSymbol(chainId);
  const [tab, setTab] = useState("txns");
  const { data: addr, isLoading } = useExplorer<ExAddress>(`/addresses/${hash}`);
  const { data: counters } = useExplorer<ExAddrCounters>(`/addresses/${hash}/counters`);
  // The name the user actually gave this contract when deploying through
  // DevStation (the deploy wizard's "Project Name" field), read from the
  // on-chain ContractLabelRegistry: same source Routebook already uses.
  // Preferred over Blockscout's own `addr.name`/`token.name`, which for a
  // verified contract is just its Solidity contract/template name (e.g.
  // "SimpleERC20"), not what the user actually called their project.
  const registryLabel = useLabel(hash);
  const projectLabel = registryLabel?.name ?? null;
  const communityLabel = !!registryLabel && !registryLabel.approved;
  // A wallet's .qie name; known contracts are never looked up.
  const qieName = useQieName(addr && !addr.is_contract ? hash : undefined);

  // Backfill the resolved name + contract flag onto the recent-search entry, so
  // the SearchBar dropdown can show a human-readable label next time.
  const resolvedName = projectLabel || addr?.name || addr?.token?.name || undefined;
  useEffect(() => {
    if (!addr) return;
    storage.updateSearchName(network, hash, resolvedName, addr.is_contract);
  }, [addr, network, hash, resolvedName]);

  if (isLoading) return <Spinner label="Loading address" />;
  if (!addr)
    return (
      <Card title="Address not found">
        <div className="px-4 py-8 font-mono text-xs text-meta break-all">
          Could not load {hash}.
        </div>
      </Card>
    );

  const isContract = addr.is_contract;
  const tabs = [
    { id: "txns", label: "Transactions", count: counters?.transactions_count },
    { id: "transfers", label: "Token Transfers", count: counters?.token_transfers_count },
    { id: "tokens", label: "Tokens" },
    { id: "internal", label: "Internal Txns" },
    { id: "logs", label: "Logs" },
  ];
  if (isContract) tabs.push({ id: "contract", label: "Contract" });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {isContract ? (
          <FileCode2 className="h-5 w-5 text-primary" />
        ) : (
          <Wallet className="h-5 w-5 text-primary" />
        )}
        <h1 className="font-mono text-base font-bold text-foreground">
          {projectLabel || qieName?.full || (isContract ? "Contract" : "Address")}
        </h1>
        {!projectLabel && qieName && (
          <Link
            to="/dev/$address"
            params={{ address: addr.hash }}
            className="font-mono text-[10.5px] uppercase tracking-wider text-info hover:underline"
            title={qieName.free ? "A free name QIE gave this wallet" : "This wallet's QIE ID"}
          >
            {qieName.free ? "free .qie name" : "QIE ID"} · builder profile
          </Link>
        )}
        {projectLabel && (
          <span className="font-mono text-[10.5px] uppercase tracking-wider text-meta">
            {isContract ? "Contract" : "Address"}
          </span>
        )}
        {communityLabel && (
          <span
            className="rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 font-mono text-[10.5px] text-warning"
            title="Anyone can submit a label: this one has not been approved by the registry."
          >
            community label · unverified
          </span>
        )}
        {addr.is_verified && (
          <span className="inline-flex items-center gap-1 rounded border border-success/40 bg-success/10 px-1.5 py-0.5 font-mono text-[10.5px] text-success">
            <CheckCircle2 className="h-3 w-3" /> Verified
          </span>
        )}
        <span className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
          {addr.hash} <CopyBtn value={addr.hash} />
        </span>
      </div>

      {/* Overview cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Balance" value={`${formatQie(addr.coin_balance)} ${symbol}`} />
        {addr.exchange_rate && (
          <StatCard
            label="Value"
            value={`$${withCommas(
              (Number(formatUnits(addr.coin_balance, 18, 6)) * Number(addr.exchange_rate)).toFixed(
                2,
              ),
            )}`}
          />
        )}
        <StatCard
          label="Transactions"
          value={counters?.transactions_count ? withCommas(counters.transactions_count) : "0"}
        />
        <StatCard
          label="Transfers"
          value={counters?.token_transfers_count ? withCommas(counters.token_transfers_count) : "0"}
        />
      </div>

      {(addr.creator_address_hash || addr.token) && (
        <Card>
          {addr.token && (
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5 font-mono text-xs last:border-0">
              <span className="text-meta">Token</span>
              <TokenLink
                hash={addr.hash}
                label={`${addr.token.name ?? "Token"} (${addr.token.symbol ?? ""})`}
              />
            </div>
          )}
          {addr.creator_address_hash && (
            <div className="flex items-center gap-2 px-4 py-2.5 font-mono text-xs">
              <span className="text-meta">Creator</span>
              <AddrLink hash={addr.creator_address_hash} />
              {addr.creation_transaction_hash && (
                <>
                  <span className="text-meta">at txn</span>
                  <TxLink hash={addr.creation_transaction_hash} />
                </>
              )}
            </div>
          )}
        </Card>
      )}

      <Tabs tabs={tabs} active={tab} onChange={setTab} />

      {tab === "txns" && <AddrTxns hash={hash} symbol={symbol} />}
      {tab === "transfers" && <AddrTransfers hash={hash} />}
      {tab === "tokens" && <AddrTokens hash={hash} />}
      {tab === "internal" && <AddrInternal hash={hash} symbol={symbol} />}
      {tab === "logs" && <AddrLogs hash={hash} />}
      {tab === "contract" && <ContractTab addr={addr} />}
    </div>
  );
}

function AddrTxns({ hash, symbol }: { hash: string; symbol: string }) {
  const { data, isError, error, refetch, pager } = usePagedExplorer<ExTx>(
    `/addresses/${hash}/transactions`,
  );
  if (isError)
    return (
      <Card>
        <ErrorState message={error?.message} onRetry={() => refetch()} />
      </Card>
    );
  return (
    <Card>
      {!data ? (
        <Spinner />
      ) : (
        <>
          <TxTable txs={data.items} symbol={symbol} />
          <Pager {...pager} />
        </>
      )}
    </Card>
  );
}

function AddrTransfers({ hash }: { hash: string }) {
  const { data, isError, error, refetch, pager } = usePagedExplorer<ExTokenTransfer>(
    `/addresses/${hash}/token-transfers`,
  );
  if (isError)
    return (
      <Card>
        <ErrorState message={error?.message} onRetry={() => refetch()} />
      </Card>
    );
  if (!data)
    return (
      <Card>
        <Spinner />
      </Card>
    );
  if (data.items.length === 0)
    return (
      <Card>
        <Empty>No token transfers.</Empty>
      </Card>
    );
  return (
    <Card>
      <div className="overflow-x-auto">
        <table className="w-full font-mono text-xs">
          <thead className="bg-surface-2 text-meta">
            <tr>
              <Th>Txn</Th>
              <Th>Age</Th>
              <Th>From</Th>
              <Th>To</Th>
              <Th className="text-right">Amount</Th>
              <Th>Token</Th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((t, i) => {
              const dec = t.token?.decimals ? Number(t.token.decimals) : 18;
              const amt = t.total?.value
                ? formatUnits(t.total.value, dec, 6)
                : t.total?.token_id
                  ? `#${t.total.token_id}`
                  : "-";
              return (
                <tr key={i} className="border-t border-border hover:bg-surface-2/50">
                  <Td>
                    <TxLink hash={t.transaction_hash} />
                  </Td>
                  <Td className="whitespace-nowrap text-muted-foreground">
                    {timeAgo(t.timestamp)}
                  </Td>
                  <Td>{t.from ? <AddrLink hash={t.from.hash} name={t.from.name} /> : "-"}</Td>
                  <Td>{t.to ? <AddrLink hash={t.to.hash} name={t.to.name} /> : "-"}</Td>
                  <Td className="text-right text-foreground">{amt}</Td>
                  <Td>
                    {t.token ? (
                      <TokenLink hash={t.token.address} label={t.token.symbol ?? "Token"} />
                    ) : (
                      "-"
                    )}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager {...pager} />
    </Card>
  );
}

function AddrTokens({ hash }: { hash: string }) {
  const { data, isError, error, refetch } = useExplorer<ExTokenBalance[]>(
    `/addresses/${hash}/token-balances`,
  );
  if (isError)
    return (
      <Card>
        <ErrorState message={error?.message} onRetry={() => refetch()} />
      </Card>
    );
  if (!data)
    return (
      <Card>
        <Spinner />
      </Card>
    );
  if (!Array.isArray(data) || data.length === 0)
    return (
      <Card>
        <Empty>No tokens held.</Empty>
      </Card>
    );
  return (
    <Card>
      <div className="overflow-x-auto">
        <table className="w-full font-mono text-xs">
          <thead className="bg-surface-2 text-meta">
            <tr>
              <Th>Token</Th>
              <Th>Type</Th>
              <Th className="text-right">Balance</Th>
            </tr>
          </thead>
          <tbody>
            {data.map((b, i) => (
              <tr key={i} className="border-t border-border hover:bg-surface-2/50">
                <Td>
                  <TokenLink
                    hash={b.token.address}
                    label={`${b.token.name ?? "Token"} (${b.token.symbol ?? ""})`}
                  />
                </Td>
                <Td className="text-meta">{b.token.type}</Td>
                <Td className="text-right text-foreground">
                  {b.token_id
                    ? `#${b.token_id}`
                    : formatUnits(b.value, b.token.decimals ? Number(b.token.decimals) : 18, 6)}
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function AddrInternal({ hash, symbol }: { hash: string; symbol: string }) {
  const { data, isError, error, refetch, pager } = usePagedExplorer<ExInternalTx>(
    `/addresses/${hash}/internal-transactions`,
  );
  if (isError)
    return (
      <Card>
        <ErrorState message={error?.message} onRetry={() => refetch()} />
      </Card>
    );
  if (!data)
    return (
      <Card>
        <Spinner />
      </Card>
    );
  if (data.items.length === 0)
    return (
      <Card>
        <Empty>No internal transactions.</Empty>
      </Card>
    );
  return (
    <Card>
      <div className="overflow-x-auto">
        <table className="w-full font-mono text-xs">
          <thead className="bg-surface-2 text-meta">
            <tr>
              <Th>Parent Txn</Th>
              <Th>Type</Th>
              <Th>From</Th>
              <Th>To</Th>
              <Th className="text-right">Value ({symbol})</Th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((t, i) => (
              <tr key={i} className="border-t border-border hover:bg-surface-2/50">
                <Td>{t.transaction_hash ? <TxLink hash={t.transaction_hash} /> : "-"}</Td>
                <Td className="text-meta">{t.type ?? "call"}</Td>
                <Td>{t.from ? <AddrLink hash={t.from.hash} name={t.from.name} /> : "-"}</Td>
                <Td>{t.to ? <AddrLink hash={t.to.hash} name={t.to.name} /> : "-"}</Td>
                <Td className="text-right text-foreground">{formatQie(t.value)}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager {...pager} />
    </Card>
  );
}

function AddrLogs({ hash }: { hash: string }) {
  const { data, isError, error, refetch, pager } = usePagedExplorer<ExLog>(
    `/addresses/${hash}/logs`,
  );
  if (isError)
    return (
      <Card>
        <ErrorState message={error?.message} onRetry={() => refetch()} />
      </Card>
    );
  if (!data)
    return (
      <Card>
        <Spinner />
      </Card>
    );
  if (data.items.length === 0)
    return (
      <Card>
        <Empty>No logs.</Empty>
      </Card>
    );
  return (
    <Card
      title={`Event Logs (${data.items.length}${pager.hasPrev || pager.hasNext ? " on this page" : ""})`}
    >
      <div className="divide-y divide-border">
        {data.items.map((log, i) => (
          <div key={i} className="space-y-1 px-4 py-3 font-mono text-[11px]">
            {log.transaction_hash && (
              <div className="flex items-center gap-2">
                <span className="text-meta">Txn</span>
                <TxLink hash={log.transaction_hash} />
              </div>
            )}
            {log.decoded?.method_call && (
              <div className="text-foreground">{log.decoded.method_call}</div>
            )}
            {log.topics.filter(Boolean).map((topic, j) => (
              <div key={j} className="flex gap-2 break-all">
                <span className="shrink-0 text-meta">[topic{j}]</span>
                <span className="text-muted-foreground">{topic}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
      <Pager {...pager} />
    </Card>
  );
}

interface SmartContract {
  name?: string;
  is_verified?: boolean;
  source_code?: string;
  compiler_version?: string;
  evm_version?: string;
  optimization_enabled?: boolean;
  optimization_runs?: number;
  license_type?: string;
  abi?: unknown[];
  creation_bytecode?: string;
  deployed_bytecode?: string;
}

type ContractSubTab = "code" | "read" | "write" | "abi" | "bytecode";

function ContractTab({ addr }: { addr: ExAddress }) {
  const network = useExplorerNetwork();
  const chainId = chainIdForSlug(network);
  const family = familyForSlug(network);
  const [sub, setSub] = useState<ContractSubTab>("code");
  const { data } = useExplorer<SmartContract>(`/smart-contracts/${addr.hash}`);

  if (!data)
    return (
      <Card>
        <Spinner />
      </Card>
    );

  const verified = !!data.is_verified || !!data.source_code;
  const abi = Array.isArray(data.abi) ? data.abi : [];

  // Unverified: still show bytecode (always available) and a path to verify.
  if (!verified) {
    return (
      <div className="space-y-4">
        <Card title="Contract">
          <div className="space-y-3 px-4 py-5 font-mono text-xs">
            <p className="text-meta">Not verified on the {family.label} explorer</p>
            <Link
              to="/explorer/$network/verify"
              params={{ network }}
              search={{ address: addr.hash }}
              className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1.5 text-[11px] font-bold text-primary-foreground hover:bg-primary-hover"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Verify &amp; Publish source
            </Link>
          </div>
        </Card>
        <ByteCodeCard data={data} />
      </div>
    );
  }

  const subTabs: { id: ContractSubTab; label: string }[] = [
    { id: "code", label: "Code" },
    { id: "read", label: "Read Contract" },
    { id: "write", label: "Write Contract" },
    { id: "abi", label: "ABI" },
    { id: "bytecode", label: "ByteCode" },
  ];

  return (
    <div className="space-y-4">
      {/* Sub-tab strip */}
      <div className="flex flex-wrap gap-1 border-b border-border">
        {subTabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setSub(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 font-mono text-[11px] transition ${
              sub === t.id
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {sub === "code" && <CodeSubTab data={data} />}
      {(sub === "read" || sub === "write") && (
        <Card title={sub === "read" ? "Read Contract" : "Write Contract"}>
          <div className="p-3">
            <ContractInteractor
              contractAddress={addr.hash as `0x${string}`}
              abi={abi}
              chainId={chainId}
              only={sub}
            />
          </div>
        </Card>
      )}
      {sub === "abi" && <AbiCard abi={abi} />}
      {sub === "bytecode" && <ByteCodeCard data={data} />}
    </div>
  );
}

function CodeSubTab({ data }: { data: SmartContract }) {
  return (
    <div className="space-y-4">
      <Card title="Compiler & Settings">
        <div className="grid grid-cols-2 gap-x-6 gap-y-2 px-4 py-3 font-mono text-xs sm:grid-cols-3">
          <Field label="Contract Name" value={data.name} />
          <Field label="Compiler" value={data.compiler_version} />
          <Field label="EVM Version" value={data.evm_version} />
          <Field
            label="Optimization"
            value={
              data.optimization_enabled == null
                ? undefined
                : data.optimization_enabled
                  ? `Yes${data.optimization_runs ? ` (${data.optimization_runs} runs)` : ""}`
                  : "No"
            }
          />
          <Field label="License" value={data.license_type} />
        </div>
      </Card>
      {data.source_code && (
        <Card title="Source Code" action={<CopyBtn value={data.source_code} />}>
          <pre className="max-h-[600px] overflow-auto p-4 font-mono text-[11px] leading-relaxed text-muted-foreground">
            {data.source_code}
          </pre>
        </Card>
      )}
    </div>
  );
}

function AbiCard({ abi }: { abi: unknown[] }) {
  const json = JSON.stringify(abi, null, 2);
  return (
    <Card title="Contract ABI" action={abi.length > 0 ? <CopyBtn value={json} /> : undefined}>
      {abi.length === 0 ? (
        <Empty>No ABI available.</Empty>
      ) : (
        <pre className="max-h-[600px] overflow-auto p-4 font-mono text-[11px] leading-relaxed text-muted-foreground">
          {json}
        </pre>
      )}
    </Card>
  );
}

function ByteCodeCard({ data }: { data: SmartContract }) {
  if (!data.deployed_bytecode && !data.creation_bytecode)
    return (
      <Card title="ByteCode">
        <Empty>No bytecode available.</Empty>
      </Card>
    );
  return (
    <div className="space-y-4">
      {data.deployed_bytecode && (
        <Card title="Deployed ByteCode" action={<CopyBtn value={data.deployed_bytecode} />}>
          <pre className="max-h-72 overflow-auto p-4 font-mono text-[10.5px] leading-relaxed break-all text-muted-foreground">
            {data.deployed_bytecode}
          </pre>
        </Card>
      )}
      {data.creation_bytecode && (
        <Card title="Creation ByteCode" action={<CopyBtn value={data.creation_bytecode} />}>
          <pre className="max-h-72 overflow-auto p-4 font-mono text-[10.5px] leading-relaxed break-all text-muted-foreground">
            {data.creation_bytecode}
          </pre>
        </Card>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value?: string }) {
  return (
    <div>
      <div className="text-[10.5px] uppercase tracking-wider text-meta">{label}</div>
      <div className="text-foreground break-all">{value || "-"}</div>
    </div>
  );
}

/* tiny cells */
function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <th
      className={`px-3 py-2 text-left font-normal uppercase tracking-wider text-[10.5px] ${className ?? ""}`}
    >
      {children}
    </th>
  );
}
function Td({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <td className={`px-3 py-2.5 align-middle ${className ?? ""}`}>{children}</td>;
}
