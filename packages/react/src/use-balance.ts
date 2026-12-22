import { useCallback, useEffect, useState } from "react";
import { formatAmount } from "./networks/network.ts";
import { fetchBalance } from "./networks/rpc.ts";
import { useJabat, useJabatStore } from "./provider.tsx";

const REFRESH_MS = 30_000;

export interface Balance {
  /** `unavailable` when no wallet is connected, or the network has no RPC URL. */
  readonly status: "unavailable" | "loading" | "ready" | "failed";
  /** In the smallest unit of the currency, such as wei. */
  readonly value: bigint | null;
  /** Shortened for display, with the symbol, such as `1.2345 ETH`. */
  readonly text: string | null;
  refresh(): void;
}

interface Answer {
  readonly question: string;
  /** `null` if the network did not answer. */
  readonly value: bigint | null;
}

/**
 * Returns what the account in use has of the network's own currency.
 *
 * Asks again every 30 seconds while the page is visible, and after every transaction.
 */
export function useBalance(): Balance {
  const { networkOf } = useJabatStore();
  const { chainId, address, activity } = useJabat();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [round, setRound] = useState(0);
  const refresh = useCallback(() => setRound((last) => last + 1), []);

  const network = chainId ? networkOf(chainId) : null;
  const canAsk = network?.rpcUrl && address;
  const question = canAsk ? `${chainId}:${address}` : null;
  const finished = activity.filter(({ status }) => status !== "pending").length;

  // biome-ignore lint/correctness/useExhaustiveDependencies: A finished transaction and `refresh` only ask again.
  useEffect(() => {
    if (!network || !address || !question) return;
    let isCurrent = true;
    const ask = async (): Promise<void> => {
      const value = await fetchBalance(network, address).catch(() => null);
      if (!isCurrent) return;
      // A balance that was right a moment ago is better than none.
      setAnswer((last) =>
        value === null && last?.question === question ? last : { question, value },
      );
    };
    const askIfVisible = (): void => {
      if (document.visibilityState === "visible") void ask();
    };
    void ask();
    const timer = setInterval(askIfVisible, REFRESH_MS);
    document.addEventListener("visibilitychange", askIfVisible);
    return () => {
      isCurrent = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", askIfVisible);
    };
  }, [network, address, question, finished, round]);

  if (!network || !question) return { status: "unavailable", value: null, text: null, refresh };
  if (answer?.question !== question) return { status: "loading", value: null, text: null, refresh };
  const { value } = answer;
  if (value === null) return { status: "failed", value, text: null, refresh };
  const text = `${formatAmount(value, network.decimals)} ${network.symbol}`.trim();
  return { status: "ready", value, text, refresh };
}
