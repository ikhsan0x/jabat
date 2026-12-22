import type { ExtensionWallet } from "@jabat/core";
import { useEffect, useState } from "react";
import { isInstalled, isPhone, type SuggestedWallet } from "./suggested-wallet.ts";

/**
 * Loads the catalog when it is first needed. Leaves out what is already installed, and what
 * this device cannot run.
 */
export function useSuggestedWallets(
  isEnabled: boolean,
  installed: readonly ExtensionWallet[],
): readonly SuggestedWallet[] {
  const [catalog, setCatalog] = useState<readonly SuggestedWallet[]>([]);

  useEffect(() => {
    if (!isEnabled) return;
    let isCurrent = true;
    import("./catalog.ts").then(
      (module) => {
        if (isCurrent) setCatalog(module.catalog.filter(({ hasApp }) => hasApp || !isPhone()));
      },
      // The suggestions are optional: installed wallets and pairing work without them.
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, [isEnabled]);

  return catalog.filter((suggestion) => !isInstalled(suggestion, installed));
}
