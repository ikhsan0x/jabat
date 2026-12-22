/** The account and the network that the app works with right now. */
export interface Selection {
  /** CAIP-2 id. */
  readonly chainId: string;
  readonly address: string;
}

/** Splits a CAIP-10 id into its network and its address. */
export function parseAccount(account: string): Selection {
  const [namespace, reference, ...address] = account.split(":");
  return { chainId: `${namespace}:${reference}`, address: address.join(":") };
}

/** Returns the wish as far as the wallet allows it, and the first of what it allows otherwise. */
export function select(accounts: readonly string[], wish: Partial<Selection>): Selection {
  const allowed = accounts.map(parseAccount);
  const onChain = allowed.filter(({ chainId }) => chainId === wish.chainId);
  const candidates =
    onChain.length > 0 ? onChain : allowed.filter(({ chainId }) => chainId === allowed[0]?.chainId);
  const chosen = candidates.find(({ address }) => address === wish.address) ?? candidates[0];
  return chosen ?? { chainId: "", address: "" };
}
