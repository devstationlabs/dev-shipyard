import { useEffect, useMemo, useState } from "react";
import { useAccount, useDeployContract, usePublicClient, useSignMessage, useSwitchChain } from "wagmi";
import { encodeDeployData, getAddress, type Abi } from "viem";
import { ConnectModal } from "@/components/web3/ConnectModal";
import { VerifyCard } from "@/components/deploy/VerifyCard";
import { compile, type CompileOutput } from "@/lib/compiler";
import { SUPPORTED_CHAINS } from "@/lib/chains";
import { encodeConstructorArgs } from "@/lib/verify/constructorArgs";
import { friendlyError } from "@/lib/errors/friendly";

type Contract = CompileOutput["contracts"][string];
type ConstructorInput = { name?: string; type: string };
type Stage = "prepare" | "review" | "deploying" | "success";

function valueFor(type: string, value: string): unknown {
  if (type === "address") return getAddress(value.trim());
  if (/^u?int\d*$/.test(type)) {
    const result = BigInt(value.trim());
    if (type.startsWith("uint") && result < 0n) throw new Error("The amount cannot be negative.");
    return result;
  }
  if (type === "bool") {
    if (!/^(true|false)$/i.test(value.trim())) throw new Error("Enter true or false.");
    return value.trim().toLowerCase() === "true";
  }
  if (type.startsWith("bytes")) {
    if (!/^0x[0-9a-f]*$/i.test(value.trim())) throw new Error("Enter hexadecimal data beginning with 0x.");
    return value.trim();
  }
  if (type === "string") return value;
  throw new Error(`${type} needs a custom value. Ask the agent for help preparing this deployment.`);
}

function readable(name: string) { return name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase()); }

export function DeploymentPanel({ projectId, files, networkHint }: { projectId: string; files: Record<string, string>; networkHint: string | null }) {
  const solidity = useMemo(() => Object.keys(files).filter((path) => path.endsWith(".sol")).sort(), [files]);
  const initialChain = /bot/i.test(networkHint || "") ? (/main/i.test(networkHint || "") ? 677 : 968) : /main/i.test(networkHint || "") ? 1990 : 1983;
  const [chainId, setChainId] = useState(initialChain);
  const [mainFile, setMainFile] = useState(solidity[0] || "");
  const [output, setOutput] = useState<CompileOutput | null>(null);
  const [compilerVersion, setCompilerVersion] = useState("0.8.26");
  const [contractName, setContractName] = useState("");
  const [values, setValues] = useState<Record<number, string>>({});
  const [stage, setStage] = useState<Stage>("prepare");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [walletLinked, setWalletLinked] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [mainnetApproved, setMainnetApproved] = useState(false);
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);
  const [address, setAddress] = useState<`0x${string}` | null>(null);
  const [deployedArgs, setDeployedArgs] = useState<unknown[]>([]);
  const { address: walletAddress, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const { switchChainAsync } = useSwitchChain();
  const { deployContractAsync } = useDeployContract();
  const publicClient = usePublicClient({ chainId });
  const chain = SUPPORTED_CHAINS.find((item) => item.id === chainId) || SUPPORTED_CHAINS[0];
  const contract = output?.contracts[contractName] as Contract | undefined;
  const constructorInputs = (contract?.abi as Array<{ type?: string; inputs?: ConstructorInput[] }> | undefined)
    ?.find((entry) => entry.type === "constructor")?.inputs ?? [];

  useEffect(() => { setMainFile((current) => solidity.includes(current) ? current : solidity[0] || ""); }, [solidity]);
  useEffect(() => {
    if (!walletAddress) { setWalletLinked(false); return; }
    void fetch("/api/wallets").then(async (response) => {
      if (response.ok) setWalletLinked((await response.json() as { wallets: Array<{ address: string }> }).wallets.some((wallet) => wallet.address.toLowerCase() === walletAddress.toLowerCase()));
    });
  }, [walletAddress]);

  async function prepare() {
    if (!mainFile) return setProblem("Ask the agent to prepare a Solidity contract first.");
    setBusy(true); setProblem("");
    try {
      const sources = Object.fromEntries(solidity.map((path) => [path, files[path]]));
      const pragma = files[mainFile].match(/pragma solidity\s+(\^?)(0\.8\.\d+)/);
      const version = pragma && !pragma[1] ? pragma[2] : "0.8.26";
      const result = await compile({ sources, mainFile, version, optimize: true });
      if (result.status !== "success") throw new Error(result.errors[0]?.formattedMessage || result.importErrors[0] || "Contract compilation failed.");
      const names = Object.entries(result.contracts).filter(([, item]) => item.bytecode.length > 2);
      if (!names.length) throw new Error("No deployable contract was found. Ask the agent to check the source.");
      setOutput(result); setCompilerVersion(version); setContractName(names[0][0]); setStage("review");
    } catch (error) { setProblem(error instanceof Error ? error.message : "Could not prepare the contract."); }
    finally { setBusy(false); }
  }

  async function linkWallet() {
    if (!walletAddress) return;
    setBusy(true); setProblem("");
    try {
      const response = await fetch("/api/wallets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: walletAddress }) });
      const challenge = await response.json() as { challengeId?: string; message?: string; error?: string };
      if (!response.ok || !challenge.challengeId || !challenge.message) throw new Error(challenge.error || "Could not prepare wallet verification.");
      const signature = await signMessageAsync({ message: challenge.message });
      const confirmed = await fetch("/api/wallets", { method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ challengeId: challenge.challengeId, address: walletAddress, signature }) });
      const result = await confirmed.json() as { error?: string };
      if (!confirmed.ok) throw new Error(result.error || "Wallet verification failed.");
      setWalletLinked(true);
    } catch (error) { setProblem(error instanceof Error ? error.message : "Wallet verification failed."); }
    finally { setBusy(false); }
  }

  async function deploy() {
    if (!contract || !walletAddress || !publicClient || !walletLinked) return;
    if ((chainId === 1990 || chainId === 677) && !mainnetApproved) return setProblem("Confirm the mainnet deployment before continuing.");
    setBusy(true); setStage("deploying"); setProblem("");
    try {
      const args = constructorInputs.map((input, index) => valueFor(input.type, values[index] || ""));
      const abi = contract.abi as Abi;
      await switchChainAsync({ chainId });
      const data = encodeDeployData({ abi, bytecode: contract.bytecode, args });
      let gas: bigint | undefined;
      try { gas = await publicClient.estimateGas({ account: walletAddress, data }) * 4n; } catch { /* wallet can estimate */ }
      const hash = await deployContractAsync({ abi: contract.abi as [], bytecode: contract.bytecode,
        args: args.length ? args : undefined, chainId, gas });
      setTxHash(hash);
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success" || !receipt.contractAddress) throw new Error("The transaction did not deploy a contract. DevStation can investigate the transaction.");
      setAddress(receipt.contractAddress);
      setDeployedArgs(args);
      const recorded = await fetch("/api/deployments", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, chainId, txHash: hash, contractName, abi: contract.abi }) });
      if (!recorded.ok) setProblem("The contract is live, but DevStation could not add it to your deployment history. The transaction link below remains valid.");
      setStage("success");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Deployment failed. DevStation can investigate it.");
      setStage("review");
    } finally { setBusy(false); }
  }

  return <section aria-label="Contract deployment" className="my-8 border border-border p-5">
    <div className="flex items-baseline justify-between gap-4"><h2 className="text-lg font-semibold">Deploy contract</h2><span className="font-mono text-xs text-muted-foreground">Prepare → Review → Authorize → Deploy → Verify</span></div>
    {stage === "prepare" && <div className="mt-4 space-y-4 text-sm"><p className="text-muted-foreground">DevStation will compile the contract and show you what will be sent before your wallet is asked to sign.</p>
      {solidity.length > 1 && <label className="block">Contract file <select value={mainFile} onChange={(event) => setMainFile(event.target.value)} className="mt-1 block w-full border border-border bg-background p-2">{solidity.map((path) => <option key={path} value={path}>{path}</option>)}</select></label>}
      <button type="button" disabled={busy || !mainFile} onClick={() => void prepare()} className="bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50">{busy ? "Checking contract…" : "Prepare deployment"}</button>
    </div>}
    {(stage === "review" || stage === "deploying") && contract && <div className="mt-4 space-y-4 text-sm">
      <div className="grid gap-4 sm:grid-cols-2"><label>Contract<select value={contractName} onChange={(event) => { setContractName(event.target.value); setValues({}); }} className="mt-1 block w-full border border-border bg-background p-2">{Object.entries(output?.contracts || {}).filter(([, item]) => item.bytecode.length > 2).map(([name]) => <option key={name}>{name}</option>)}</select></label>
        <label>Where should it run?<select value={chainId} onChange={(event) => { setChainId(Number(event.target.value)); setMainnetApproved(false); }} className="mt-1 block w-full border border-border bg-background p-2">{SUPPORTED_CHAINS.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
      {constructorInputs.length > 0 && <div className="grid gap-3 sm:grid-cols-2">{constructorInputs.map((input, index) => <label key={index} className="block">{readable(input.name || `Value ${index + 1}`)} <span className="font-mono text-xs text-muted-foreground">{input.type}</span><input value={values[index] || ""} onChange={(event) => setValues((current) => ({ ...current, [index]: event.target.value }))} className="mt-1 block w-full border border-border bg-background p-2" /></label>)}</div>}
      <div className="border-t border-border pt-4"><p>Wallet: <span className="font-mono text-xs">{walletAddress || "Not connected"}</span></p>
        {!isConnected && <button type="button" onClick={() => setConnectOpen(true)} className="mt-3 border border-primary px-3 py-2 text-primary">Connect wallet</button>}
        {isConnected && !walletLinked && <button type="button" disabled={busy} onClick={() => void linkWallet()} className="mt-3 border border-primary px-3 py-2 text-primary disabled:opacity-50">Verify this wallet belongs to you</button>}</div>
      {(chainId === 1990 || chainId === 677) && <label className="flex items-start gap-2"><input type="checkbox" checked={mainnetApproved} onChange={(event) => setMainnetApproved(event.target.checked)} className="mt-1" /><span>I authorize a mainnet deployment and understand my wallet will spend real network fees.</span></label>}
      <button type="button" disabled={busy || !walletLinked || !publicClient} onClick={() => void deploy()} className="bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50">{busy ? "Waiting for wallet and network…" : "Authorize in wallet and deploy"}</button>
    </div>}
    {stage === "success" && address && txHash && <div className="mt-4 space-y-3 text-sm"><p className="font-semibold text-success">Contract deployed</p><p>{chain.name}</p>
      <p className="break-all font-mono text-xs">{address}</p><a target="_blank" rel="noreferrer" href={`${chain.blockExplorers.default.url}/tx/${txHash}`} className="text-primary underline">View transaction</a>
      {contract && output && <VerifyCard chainId={chainId} address={address} contractName={contractName} sourceCode={files[mainFile] || ""}
        compilerVersion={compilerVersion}
        optimization standardJsonInput={output.standardJsonInput} qualifiedContractName={contract.qualifiedName}
        constructorArgs={encodeConstructorArgs(contract.abi, deployedArgs)} />}</div>}
    {problem && <div role="alert" className="mt-4 text-sm text-warning"><p>{friendlyError(problem)}</p>{friendlyError(problem) !== problem && <details className="mt-2 text-xs text-muted-foreground"><summary className="cursor-pointer">Technical details</summary><pre className="mt-2 whitespace-pre-wrap">{problem}</pre></details>}</div>}
    {connectOpen && <ConnectModal onClose={() => setConnectOpen(false)} />}
  </section>;
}
