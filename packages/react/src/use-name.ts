import { useEffect, useState } from "react";
import { useJabat, useJabatStore } from "./provider.tsx";

/**
 * Returns the ENS name of an address, or of the account in use. Returns `null` until it is known, if
 * there is none, and if the app names no RPC URL for Ethereum.
 *
 * It is only a name. Send requests and funds to the address.
 */
export function useName(address?: string): string | null {
  const { ethereum } = useJabatStore();
  const { address: own } = useJabat();
  const asked = address ?? own;
  const [answer, setAnswer] = useState<{ address: string; name: string | null } | null>(null);

  useEffect(() => {
    if (!asked) return;
    let isCurrent = true;
    void ethereum.nameOf(asked).then((name) => {
      if (isCurrent) setAnswer({ address: asked, name });
    });
    return () => {
      isCurrent = false;
    };
  }, [ethereum, asked]);

  return answer && answer.address === asked ? answer.name : null;
}
