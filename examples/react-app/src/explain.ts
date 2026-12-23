import type { WalletRequest } from "@jabat/core";
import { useEffect, useState } from "react";
import {
  type Address,
  createPublicClient,
  decodeFunctionData,
  erc20Abi,
  formatEther,
  formatUnits,
  type Hex,
  http,
  isAddress,
} from "viem";
import { networks } from "./networks.ts";

/** What one transaction does, in words. */
export interface Explanation {
  readonly title: string;
  readonly facts: readonly string[];
  /** What the user should know before they agree. */
  readonly warning?: string;
}

/** Amounts above this one are never meant to be used up. */
const UNLIMITED = 2n ** 128n;

/**
 * Says what each step of a request does, or `null` if it sends nothing. It is `undefined` until that
 * is known. What a contract is asked to do comes from the data itself. What the app calls it does not
 * count.
 */
export function useExplanation(request: WalletRequest): readonly Explanation[] | null | undefined {
  const [steps, setSteps] = useState<readonly Explanation[] | null>();
  useEffect(() => {
    let isCurrent = true;
    setSteps(undefined);
    const calls = stepsOf(request);
    void Promise.all(calls.map((call) => explain(request.chainId, call))).then((next) => {
      if (isCurrent) setSteps(next.length > 0 ? next : null);
    });
    return () => {
      isCurrent = false;
    };
  }, [request]);
  return steps;
}

interface Step {
  readonly to?: string;
  readonly value?: Hex;
  readonly data?: Hex;
}

function stepsOf({ method, params }: WalletRequest): readonly Step[] {
  const first: unknown = Array.isArray(params) ? params[0] : null;
  if (typeof first !== "object" || first === null) return [];
  if (method === "eth_sendTransaction") return [first];
  if (method !== "wallet_sendCalls") return [];
  const { calls } = first as { calls?: unknown };
  return Array.isArray(calls) ? calls.filter((call) => typeof call === "object" && call) : [];
}

async function explain(chainId: string, { to, value, data }: Step): Promise<Explanation> {
  if (!to || !isAddress(to, { strict: false })) {
    return {
      title: "Create a contract",
      facts: [],
      warning: "This wallet cannot tell what it does.",
    };
  }
  const amount = `${formatEther(BigInt(value ?? 0))} ETH`;
  if (!data || data === "0x") return { title: `Send ${amount}`, facts: [`To ${to}`] };
  try {
    return await explainToken(chainId, to, data);
  } catch {
    return {
      title: "Use a contract",
      facts: [`Contract ${to}`, `Along with ${amount}`, `Data ${data}`],
      warning: "This wallet cannot tell what it does. Only go on if you trust the app.",
    };
  }
}

async function explainToken(chainId: string, token: Address, data: Hex): Promise<Explanation> {
  const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data });
  if (functionName !== "transfer" && functionName !== "approve") throw new Error("Not known");
  const client = createPublicClient({ transport: http(networks[chainId]?.rpcUrl ?? undefined) });
  const contract = { address: token, abi: erc20Abi } as const;
  const [symbol, decimals] = await Promise.all([
    client.readContract({ ...contract, functionName: "symbol" }),
    client.readContract({ ...contract, functionName: "decimals" }),
  ]);
  const [other, value] = args;
  const amount = `${formatUnits(value, decimals)} ${symbol}`;
  // Anyone can call their token USDC, so the address says more than the symbol.
  const tokenFact = `Token ${token}`;
  if (functionName === "transfer") {
    return { title: `Send ${amount}`, facts: [`To ${other}`, tokenFact] };
  }
  const isUnlimited = value >= UNLIMITED;
  return {
    title: value === 0n ? `Take back access to ${symbol}` : `Let someone take your ${symbol}`,
    facts: [
      `Who ${other}`,
      `How much ${isUnlimited ? "all of it, at any time" : amount}`,
      tokenFact,
    ],
    ...(isUnlimited && {
      warning: `They could take all your ${symbol}, now and later. Decline, unless you trust them completely.`,
    }),
  };
}
