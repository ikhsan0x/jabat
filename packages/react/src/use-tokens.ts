import { useCallback, useEffect, useState } from "react";
import { formatCents, formatDollars, valueInCents } from "./networks/ethereum.ts";
import { formatAmount } from "./networks/network.ts";
import { useJabat, useJabatStore } from "./provider.tsx";
import { fetchHoldings, type Holding, listTokens, type Token } from "./tokens/tokens.ts";

const REFRESH_MS = 30_000;
/** Looking through the whole list is a large question, so new tokens take a little longer. */
const ROUNDS_BETWEEN_SEARCHES = 10;

export interface TokenBalance {
  readonly token: Token;
  /** In the smallest unit of the token. */
  readonly value: bigint;
  /** Shortened for display, with the symbol, such as `12.5 USDC`. */
  readonly text: string;
  /** The value in dollars, such as `$12.49`, or `null` if the price is not known. */
  readonly usd: string | null;
}

export interface TokenBalances {
  /** `unavailable` when no wallet is connected, or the network has no RPC URL. */
  readonly status: "unavailable" | "loading" | "ready" | "failed";
  /** What the account has something of, the most valuable first. */
  readonly tokens: readonly TokenBalance[];
  /** What those are worth together whose price is known, or `null` if there are none. */
  readonly usd: string | null;
  refresh(): void;
}

/**
 * Returns the tokens that the account in use has. Jabat looks for those that it knows, and for those
 * in the config of the app.
 *
 * Asks again every 30 seconds while the page is visible, and after every transaction.
 */
export function useTokens(): TokenBalances {
  const { networkOf, ethereum, holdings: memory } = useJabatStore();
  const { chainId, address, activity } = useJabat();
  const [failed, setFailed] = useState<string | null>(null);
  const [prices, setPrices] = useState<ReadonlyMap<string, bigint>>(new Map());
  const [round, setRound] = useState(0);
  const [, redraw] = useState(0);
  const refresh = useCallback(() => setRound((last) => last + 1), []);

  const network = chainId ? networkOf(chainId) : null;
  const question = network?.rpcUrl && address ? `${chainId}:${address}` : null;
  const finished = activity.filter(({ status }) => status !== "pending").length;

  // biome-ignore lint/correctness/useExhaustiveDependencies: A finished transaction and `refresh` only ask again.
  useEffect(() => {
    if (!network || !address || !question) return;
    let isCurrent = true;
    let count = 0;
    const ask = async (): Promise<void> => {
      const last = memory.get(question);
      const isDue = count++ % ROUNDS_BETWEEN_SEARCHES === 0;
      try {
        const tokens = isDue || !last ? await listTokens(network) : last.map(({ token }) => token);
        const holdings = await fetchHoldings(network, address, tokens);
        memory.set(question, holdings);
        if (!isCurrent) return;
        setFailed(null);
        redraw((drawn) => drawn + 1);
        const feeds = holdings.flatMap(({ token }) => token.usdFeed ?? []);
        const known = network.isTestnet ? new Map() : await ethereum.pricesOf(feeds);
        if (isCurrent) setPrices(known);
      } catch {
        if (isCurrent) setFailed(question);
      }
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
  }, [network, address, question, memory, ethereum, finished, round]);

  const nothing = { tokens: [], usd: null, refresh };
  if (!question) return { status: "unavailable", ...nothing };
  const holdings = memory.get(question);
  // Balances that were right a moment ago are better than none.
  if (!holdings) return { status: failed === question ? "failed" : "loading", ...nothing };
  return { status: "ready", ...describe(holdings, prices), refresh };
}

function describe(
  holdings: readonly Holding[],
  prices: ReadonlyMap<string, bigint>,
): Pick<TokenBalances, "tokens" | "usd"> {
  const priced = holdings.map(({ token, value }) => {
    const price = prices.get(token.usdFeed ?? "") ?? null;
    const cents = price ? valueInCents(value, token.decimals, price) : null;
    return { token, value, price, cents };
  });
  // Those without a price come last, in the order of the list.
  priced.sort((one, other) => Number((other.cents ?? -1n) - (one.cents ?? -1n)));
  const total = priced.reduce((sum, { cents }) => sum + (cents ?? 0n), 0n);
  return {
    tokens: priced.map(({ token, value, price }) => ({
      token,
      value,
      text: `${formatAmount(value, token.decimals)} ${token.symbol}`,
      usd: price ? formatDollars(value, token.decimals, price) : null,
    })),
    usd: total > 0n ? formatCents(total) : null,
  };
}
