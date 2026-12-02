// Connects the Remix IDE (in an iframe on DevStation's Remix origin) to the
// DevStation wallet. Remix's wallet requests arrive by postMessage from the
// wallet script inside it (lib/remix-ide/bridge-script.ts) and are answered by
// lib/remix-ide/rpc.ts with the wallet connected in DevStation.
//
// Messages are taken only from that iframe's window at the Remix origin, and
// answers go only to that origin.

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { createPublicClient, numberToHex, type Hex } from "viem";
import { chainById, useNetworkPref } from "@/lib/active-chain";
import { rpcTransport } from "@/lib/chains";
import {
  BRIDGE_EVENT,
  BRIDGE_READY,
  BRIDGE_REQUEST,
  BRIDGE_RESULT,
} from "@/lib/remix-ide/bridge-script";
import { toast } from "sonner";
import { SIGNING, handleRemixRpc, toRpcError, type ConnectedWallet } from "@/lib/remix-ide/rpc";
import { trackRemixTx } from "@/lib/remix-ide/activity";

interface Eip1193 {
  request(args: { method: string; params?: unknown; origin?: string }): Promise<unknown>;
}

/** Shown on DevStation's approval screen for everything Remix asks to sign. */
export const REMIX_REQUESTER = "Remix IDE";
/** After the connect screen is dismissed, Remix's next asks to connect are
 *  declined for this long instead of opening it again straight away. */
const CONNECT_COOLDOWN_MS = 10_000;

const clients = new Map<number, ReturnType<typeof createPublicClient>>();
function publicClient(chainId: number) {
  let client = clients.get(chainId);
  if (!client) {
    const chain = chainById(chainId);
    if (!chain) throw Object.assign(new Error(`Unknown chain ${chainId}`), { code: 4901 });
    client = createPublicClient({ chain, transport: rpcTransport(chain) });
    clients.set(chainId, client);
  }
  return client;
}

export function useRemixWalletBridge(
  frame: RefObject<HTMLIFrameElement | null>,
  remixOrigin: string | null,
) {
  const { address, chainId, connector, isConnected } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const preferredChainId = useNetworkPref((s) => s.preferredChainId);
  const setPreferred = useNetworkPref((s) => s.setPreferred);

  // Requests are answered asynchronously; they must see the wallet as it is
  // when they run, not as it was when the listener was attached.
  const live = useRef({ address, chainId, connector, isConnected, preferredChainId });
  live.current = { address, chainId, connector, isConnected, preferredChainId };

  const [connectOpen, setConnectOpen] = useState(false);
  /** Remix asking to move onto Mainnet, waiting for an answer. */
  const [mainnetAsk, setMainnetAsk] = useState<((ok: boolean) => void) | null>(null);
  const connectDeclinedAt = useRef(0);
  /** The signing request from Remix being answered, if any: one at a time. */
  const signing = useRef<string | null>(null);
  const askingMainnet = useRef(false);
  const connectWaiters = useRef<Array<(ok: boolean) => void>>([]);
  const [requests, setRequests] = useState(0);
  /** The wallet script inside Remix said it is installed and talking. */
  const [bridgeReady, setBridgeReady] = useState(false);

  const settleConnect = useCallback((ok: boolean) => {
    const waiters = connectWaiters.current.splice(0);
    for (const w of waiters) w(ok);
  }, []);

  // A wallet appearing answers everyone waiting to connect.
  useEffect(() => {
    if (isConnected && address) {
      setConnectOpen(false);
      settleConnect(true);
    }
  }, [isConnected, address, settleConnect]);

  const closeConnect = useCallback(() => {
    setConnectOpen(false);
    // The connect screen closes as a wallet is created; give wagmi a moment
    // to report it before deciding the person declined.
    setTimeout(() => {
      if (!live.current.isConnected) connectDeclinedAt.current = Date.now();
      settleConnect(!!live.current.isConnected);
    }, 800);
  }, [settleConnect]);

  const post = useCallback(
    (message: unknown) => {
      const win = frame.current?.contentWindow;
      if (win && remixOrigin) win.postMessage(message, remixOrigin);
    },
    [frame, remixOrigin],
  );

  useEffect(() => {
    if (!remixOrigin) return;
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== remixOrigin) return;
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const m = event.data as {
        type?: unknown;
        id?: unknown;
        method?: unknown;
        params?: unknown;
        session?: unknown;
      };
      if (m && m.type === BRIDGE_READY) {
        setBridgeReady(true);
        return;
      }
      if (
        !m ||
        m.type !== BRIDGE_REQUEST ||
        typeof m.id !== "number" ||
        typeof m.method !== "string" ||
        typeof m.session !== "string"
      ) {
        return;
      }
      const { id, method, params, session } = m as {
        id: number;
        method: string;
        params: unknown;
        session: string;
      };
      const reply = (body: Record<string, unknown>) =>
        post({ type: BRIDGE_RESULT, session, id, ...body });
      setRequests((n) => n + 1);
      // One signing request from Remix at a time: a script in Remix cannot
      // queue up a stack of approvals to be clicked through.
      const isSigning = SIGNING.has(method);
      if (isSigning && signing.current) {
        reply({
          error: {
            code: -32002,
            message: "Another request is waiting for approval in DevStation.",
          },
        });
        return;
      }
      if (isSigning) signing.current = `${session}:${id}`;
      try {
        const result = await handleRemixRpc(method, params, {
          wallet: (): ConnectedWallet | null => {
            const s = live.current;
            if (!s.isConnected || !s.address || !s.connector || !s.chainId) return null;
            const conn = s.connector;
            return {
              address: s.address,
              chainId: s.chainId,
              request: async (m2, p2) => {
                const provider = (await conn.getProvider()) as Eip1193;
                return provider.request({ method: m2, params: p2, origin: REMIX_REQUESTER });
              },
            };
          },
          connect: () =>
            new Promise<boolean>((resolve) => {
              if (live.current.isConnected) return resolve(true);
              // Dismissed a moment ago: decline instead of reopening, so Remix
              // cannot keep the connect screen popping up.
              if (Date.now() - connectDeclinedAt.current < CONNECT_COOLDOWN_MS) {
                return resolve(false);
              }
              connectWaiters.current.push(resolve);
              setConnectOpen(true);
            }),
          confirmMainnet: () =>
            new Promise<boolean>((resolve) => {
              // One question at a time: a second ask while one is open is
              // declined rather than replacing (and stranding) the first.
              if (askingMainnet.current) return resolve(false);
              askingMainnet.current = true;
              setMainnetAsk(() => (ok: boolean) => {
                askingMainnet.current = false;
                setMainnetAsk(null);
                resolve(ok);
              });
            }),
          selectedChainId: () => live.current.preferredChainId,
          switchChain: async (target) => {
            // The wallet first: if it refuses (an approval is open), DevStation's
            // selected network stays where the wallet is.
            if (live.current.isConnected) await switchChainAsync({ chainId: target });
            setPreferred(target);
          },
          read: (target, m2, p2) =>
            publicClient(target).request({ method: m2, params: p2 } as never) as Promise<unknown>,
          sent: ({ hash, chainId: c, tx }) => {
            void trackRemixTx(hash as Hex, c, tx);
          },
        });
        reply({ result: result === undefined ? null : result });
      } catch (error) {
        const rpcError = toRpcError(error);
        reply({ error: rpcError });
        // Remix shows its errors in a terminal that is often collapsed: say
        // why a deploy or call did not go out here too. A rejection needs no
        // explanation.
        if (SIGNING.has(method) && rpcError.code !== 4001) {
          toast.error("Remix's transaction was not sent", { description: rpcError.message });
        }
      } finally {
        if (isSigning && signing.current === `${session}:${id}`) signing.current = null;
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [remixOrigin, frame, post, setPreferred, switchChainAsync]);

  // Tell Remix when the wallet or its network changes in DevStation.
  const reportedChain = isConnected && chainId ? chainId : preferredChainId;
  useEffect(() => {
    post({
      type: BRIDGE_EVENT,
      name: "accountsChanged",
      data: isConnected && address ? [address] : [],
    });
  }, [post, isConnected, address]);
  useEffect(() => {
    post({ type: BRIDGE_EVENT, name: "chainChanged", data: numberToHex(reportedChain) });
  }, [post, reportedChain]);

  /** Asks the script inside Remix to confirm it is there (after a reload of
   *  the frame, say). */
  const hello = useCallback(() => {
    setBridgeReady(false);
    post({ type: BRIDGE_EVENT, name: "hello" });
  }, [post]);

  return {
    connectOpen,
    closeConnect,
    openConnect: () => {
      connectDeclinedAt.current = 0;
      setConnectOpen(true);
    },
    /** Set while Remix is asking to move onto QIE Mainnet: call with the answer. */
    mainnetAsk,
    requests,
    bridgeReady,
    hello,
  };
}
