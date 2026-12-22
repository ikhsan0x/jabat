import { useCallback, useEffect, useState } from "react";
import { formatDollars } from "./networks/ethereum.ts";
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
  /** The value in dollars, such as `$1,234.56`, or `null` if the price is not known. */
  readonly usd: string | null;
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
  const { networkOf, ethereum } = useJabatStore();
  const { chainId, address, activity } = useJabat();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [price, setPrice] = useState<Answer | null>(null);
  const [round, setRound] = useState(0);
  const refresh = useCallback(() => setRound((last) => last + 1), []);

  const network = chainId ? networkOf(chainId) : null;
  const canAsk = network?.rpcUrl && address;
  const question = canAsk ? `${chainId}:${address}` : null;
  const feed = network?.usdFeed ?? null;
  const finished = activity.filter(({ status }) => status !== "pending").length;

  // biome-ignore lint/correctness/useExhaustiveDependencies: A finished transaction and `refresh` only ask again.
  useEffect(() => {
    if (!network || !address || !question) return;
    let isCurrent = true;
    const askForPrice = async (): Promise<void> => {
      const value = feed && (await ethereum.priceOf(feed));
      if (feed && isCurrent) setPrice({ question: feed, value: value || null });
    };
    const ask = async (): Promise<void> => {
      void askForPrice();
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
  }, [network, address, question, feed, ethereum, finished, round]);

  const nothing = { value: null, text: null, usd: null, refresh };
  if (!network || !question) return { status: "unavailable", ...nothing };
  if (answer?.question !== question) return { status: "loading", ...nothing };
  const { value } = answer;
  if (value === null) return { status: "failed", ...nothing };
  const text = `${formatAmount(value, network.decimals)} ${network.symbol}`.trim();
  const known = price?.question === feed ? price?.value : null;
  const usd = known ? formatDollars(value, network.decimals, known) : null;
  return { status: "ready", value, text, usd, refresh };
}
