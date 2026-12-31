import { KISINODE_CHAIN_ID } from "@jabat/core";
import { useEffect, useState } from "react";
import { kisinodeNameOf } from "./networks/kisinode.ts";
import { useJabat, useJabatStore } from "./provider.tsx";

/**
 * Returns the ENS name of an address, or of the account in use. Returns `null` until it is known, if
 * there is none, and if the app names no RPC URL for Ethereum.
 *
 * While Kisinode is in use, it returns the name there, such as `budi.kisi`. That needs its RPC URL.
 *
 * It is only a name. Send requests and funds to the address.
 */
export function useName(address?: string): string | null {
  const { ethereum, networkOf } = useJabatStore();
  const { address: own, chainId } = useJabat();
  const asked = address ?? own;
  const kisinode = chainId === KISINODE_CHAIN_ID ? networkOf(chainId) : null;
  const question = `${kisinode ? "kisinode" : "ens"}:${asked}`;
  const [answer, setAnswer] = useState<{ question: string; name: string | null } | null>(null);

  useEffect(() => {
    if (!asked) return;
    let isCurrent = true;
    // An address of Kisinode is nobody's on Ethereum.
    const search = !kisinode
      ? ethereum.nameOf(asked)
      : kisinode.rpcUrl
        ? kisinodeNameOf(kisinode, asked).catch(() => null)
        : Promise.resolve(null);
    void search.then((name) => {
      if (isCurrent) setAnswer({ question, name });
    });
    return () => {
      isCurrent = false;
    };
  }, [ethereum, kisinode, asked, question]);

  return answer?.question === question ? answer.name : null;
}
