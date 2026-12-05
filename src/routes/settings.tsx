import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { WalletProfile } from "@/components/web3/WalletProfile";
import { UnlockWindow } from "@/components/web3/UnlockWindow";

import { NetworkSelector } from "@/components/web3/NetworkSelector";

import { useActiveChain } from "@/hooks/useActiveChain";
import { getNetworkStatus } from "@/lib/api/chain.functions";
import { useTheme, type Theme } from "@/lib/theme";
import { storage } from "@/lib/storage";
import { useDraft } from "@/hooks/useDraft";

export const Route = createFileRoute("/settings")({
  head: () => ({ meta: [{ title: "Settings: DevStation" }] }),
  component: SettingsPage,
});

function SettingsPage() {
  const { chainId, config } = useActiveChain();
  // Remembered in this browser (stored only when changed from the default).
  const [autoLabel, setAutoLabel] = useDraft("settings:auto-label", true);
  const [addressFormat, setAddressFormat] = useDraft<"truncated" | "full">(
    "settings:address-format",
    "truncated",
  );
  const [testing, setTesting] = useState(false);

  const testConnection = async () => {
    setTesting(true);
    try {
      const res = await getNetworkStatus({ data: { chainId } });
      if (res.status === "online") {
        toast.success(`RPC online · block ${res.blockNumber.toLocaleString()}`);
      } else {
        toast.error("RPC offline or unreachable");
      }
    } catch {
      toast.error("RPC test failed");
    } finally {
      setTesting(false);
    }
  };

  return (
    <div>
      <PageHeader breadcrumb={["DevStation", "Settings"]} title="Settings" />
      <div className="grid gap-6 p-6 lg:grid-cols-2">
        <div className="lg:col-span-2">
          <Section title="Wallet">
            <FamilyWalletProfile />
            <UnlockWindow />
          </Section>
        </div>

        <Section title="Network">
          <Row label="Network">
            <NetworkSelector className="max-w-xs" />
          </Row>
          <Row label="RPC">
            <span className="break-all text-muted-foreground">{config.rpcUrl}</span>
          </Row>
          <Row label="Explorer">
            <span className="break-all text-muted-foreground">{config.explorerUrl}</span>
          </Row>
          <div>
            <button
              onClick={testConnection}
              disabled={testing}
              className="rounded border border-primary px-3 py-1.5 font-mono text-xs text-primary hover:bg-primary/10 disabled:opacity-40"
            >
              {testing ? "Testing…" : "Test"}
            </button>
          </div>
        </Section>

        <Section title="Labels">
          <Toggle
            label="Name my deployed contracts"
            title="Registers each contract you deploy in ContractLabelRegistry, so Routebook shows your project name"
            value={autoLabel}
            onChange={setAutoLabel}
          />
        </Section>

        <Section title="Display">
          <Row label="Address format">
            <div className="flex gap-2">
              {(["truncated", "full"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setAddressFormat(v)}
                  className={`rounded border px-2 py-1 font-mono text-[11px] ${
                    addressFormat === v
                      ? "border-primary text-primary"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </Row>
          <Row label="Theme">
            <ThemeToggle />
          </Row>
        </Section>

        <Section title="Data">
          <button
            onClick={() => {
              storage.clearInspections();
              toast.success("Inspection history cleared");
            }}
            className="block w-full rounded border border-border px-3 py-2 text-left font-mono text-xs text-muted-foreground hover:border-danger hover:text-danger"
          >
            Clear inspections
          </button>
          <button
            onClick={() => {
              storage.clearProjects();
              toast.success("Project cache cleared");
            }}
            className="block w-full rounded border border-border px-3 py-2 text-left font-mono text-xs text-muted-foreground hover:border-danger hover:text-danger"
          >
            Clear project cache
          </button>
        </Section>
      </div>
    </div>
  );
}

function FamilyWalletProfile() {
  return <WalletProfile />;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded border border-border bg-surface">
      <div className="border-b border-border px-4 py-2.5">
        <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {title}
        </h2>
      </div>
      <div className="space-y-3 py-4 px-5 sm:px-8 lg:px-12">{children}</div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 font-mono text-[10.5px] uppercase tracking-wider text-meta">{label}</div>
      <div className="font-mono text-xs">{children}</div>
    </div>
  );
}

function Toggle({
  label,
  title,
  value,
  onChange,
}: {
  label: string;
  title?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label
      className="flex cursor-pointer items-center justify-between font-mono text-xs"
      title={title}
    >
      <span className="text-foreground">{label}</span>
      <button
        type="button"
        onClick={() => onChange(!value)}
        className={`inline-flex h-5 w-9 items-center rounded-full border border-border transition ${
          value ? "bg-primary" : "bg-background"
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-foreground transition ${
            value ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </button>
    </label>
  );
}

// Dark / Light theme selector (Appearance).
function ThemeToggle() {
  const theme = useTheme((s) => s.theme);
  const setTheme = useTheme((s) => s.setTheme);
  const opts: { id: Theme; label: string }[] = [
    { id: "dark", label: "Dark" },
    { id: "light", label: "Light" },
  ];
  return (
    <div className="inline-flex rounded border border-border bg-surface p-0.5">
      {opts.map((o) => (
        <button
          key={o.id}
          onClick={() => setTheme(o.id)}
          className={`rounded px-3 py-1 font-mono text-xs transition ${
            theme === o.id
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
