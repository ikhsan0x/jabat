import { useEffect, useState } from "react";
import { useJabatStore } from "./provider.tsx";

/** Returns what one unit costs in dollars, with eight decimals, or `null` while it is not known. */
export function usePrice(feed: string | null): bigint | null {
  const { ethereum } = useJabatStore();
  const [answer, setAnswer] = useState<{ feed: string; price: bigint | null } | null>(null);

  useEffect(() => {
    if (!feed) return;
    let isCurrent = true;
    void ethereum.priceOf(feed).then((price) => {
      if (isCurrent) setAnswer({ feed, price });
    });
    return () => {
      isCurrent = false;
    };
  }, [ethereum, feed]);

  return answer && answer.feed === feed ? answer.price : null;
}
