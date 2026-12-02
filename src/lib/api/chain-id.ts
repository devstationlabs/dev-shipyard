import { z } from "zod";
import { qieMainnet, qieTestnet } from "@/lib/chains";

// The networks a server function may be asked about. chainConfig() answers
// Mainnet for any id it does not know, so an unchecked chainId (say 1) would
// quietly verify or read against QIE Mainnet's explorer instead of failing.

export const QIE_CHAIN_IDS = [qieMainnet.id, qieTestnet.id] as const;

export const qieChainId = z
  .number()
  .int()
  .refine((id) => (QIE_CHAIN_IDS as readonly number[]).includes(id), {
    message: "Unknown network: use QIE Mainnet (1990) or QIE Testnet (1983).",
  });
