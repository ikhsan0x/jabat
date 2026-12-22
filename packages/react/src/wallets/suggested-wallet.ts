import type { ExtensionWallet } from "@jabat/core";

/** An extension wallet that the user could install. */
export interface SuggestedWallet {
  readonly name: string;
  /** Every id that the extension announces itself with. */
  readonly rdns: readonly string[];
  readonly icon: string;
  readonly website: string;
  /** Id in the Chrome Web Store. */
  readonly chromeId: string;
  /** Whether there is a phone app too. */
  readonly hasApp: boolean;
}

export function isInstalled(
  suggestion: SuggestedWallet,
  installed: readonly ExtensionWallet[],
): boolean {
  return installed.some((wallet) => "rdns" in wallet && suggestion.rdns.includes(wallet.rdns));
}

export interface InstallAdvice {
  readonly url: string;
  readonly label: string;
  readonly text: string;
  /** Extensions reach a page only after it was loaded again. */
  readonly needsReload: boolean;
}

/** Returns how to get the wallet on this device. */
export function installAdvice({ chromeId, website }: SuggestedWallet): InstallAdvice {
  if (isPhone()) {
    return {
      url: website,
      label: "Get the app",
      text: "To connect, open this page in the app's own browser, if it has one.",
      needsReload: false,
    };
  }
  // Chrome, Edge, Brave, Opera and others all install from the Chrome Web Store.
  const isChromium = /Chrome\//.test(navigator.userAgent);
  return {
    url: isChromium ? `https://chromewebstore.google.com/detail/${chromeId}` : website,
    label: isChromium ? "Install extension" : "Open website",
    text: "It is not in this browser yet. Install it, then reload this page.",
    needsReload: true,
  };
}

/** Phone browsers run no wallet extensions, only the wallets' own apps can help there. */
export function isPhone(): boolean {
  return /Android|iPhone|iPad|Mobile/.test(navigator.userAgent);
}
