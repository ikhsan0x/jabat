import { KISINODE_CHAIN_ID, parseKisinodeAddress } from "@jabat/core";
import { checksumAddress } from "@jabat/core/sign-in";
import { encodeAddress, encodeNumber, readNumbers } from "./networks/abi.ts";
import type { EthereumReader } from "./networks/ethereum.ts";
import { addressOfKisinodeName, isKisinodeName } from "./networks/kisinode.ts";
import { formatAmount, type Network } from "./networks/network.ts";
import {
  callContracts,
  estimateGas,
  fetchBalance,
  fetchGasPrice,
  isContract,
  isUsed,
  RefusedError,
  simulate,
  type Transaction,
} from "./networks/rpc.ts";
import type { Token } from "./tokens/tokens.ts";

/** Something that can be sent: a token, or the network's own currency if there is no token. */
export interface Asset {
  readonly token: Token | null;
  readonly symbol: string;
  readonly decimals: number;
}

export interface TransferWish {
  readonly network: Network;
  readonly ethereum: EthereumReader;
  readonly from: string;
  readonly asset: Asset;
  /** An address or a name, as the user typed it. */
  readonly recipient: string;
  /** In whole units, as the user typed it, or everything there is. */
  readonly amount: string | "max";
  /** The tokens on the network that are known. Nothing must be sent to one of them. */
  readonly tokens: readonly Token[];
}

/** A transfer that has passed every check. It is exactly what the wallet is asked for. */
export interface Transfer {
  /** CAIP-2 id of the network that it was checked on. */
  readonly chainId: string;
  readonly asset: Asset;
  /** In the smallest unit. */
  readonly amount: bigint;
  /** With the capitals that protect against typing errors. */
  readonly to: string;
  /** The name that the user typed, if they typed one. */
  readonly name: string | null;
  /** About what the network takes, in its own currency. */
  readonly fee: bigint;
  /** What the user should think about first. */
  readonly warnings: readonly string[];
  readonly transaction: Transaction;
}

/** What is wrong with a transfer, in words for the user, and which field it is about. */
export class TransferError extends Error {
  override readonly name = "TransferError";
  readonly field: "recipient" | "amount" | null;

  constructor(field: TransferError["field"], message: string) {
    super(message);
    this.field = field;
  }
}

/** `transfer(address,uint256)` */
const TRANSFER = "0xa9059cbb";
/** `balanceOf(address)` */
const BALANCE_OF = "0x70a08231";
/** `decimals()` */
const DECIMALS = "0x313ce567";

/** Where networks that are built like Optimism tell what they pay to Ethereum for a transaction. */
const L1_FEE_ORACLE = "0x420000000000000000000000000000000000000F";
/** `getL1FeeUpperBound(uint256)`, which takes the size of the transaction without its signature. */
const L1_FEE_UPPER_BOUND = "0xf1c7a58b";
const TRANSACTION_SIZE = 200;

/**
 * A wallet only sends what leaves enough for the highest fee that it allows. That is usually twice the
 * current one, and viem adds a fifth to it. The rest is for prices that rise while the user decides.
 */
const FEE_RESERVE = 3n;

/** Addresses that nobody has the key for, but that people paste by accident. */
const NOBODY: ReadonlySet<string> = new Set([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
]);

/** Encodes what a token has to do. */
export function encodeTransfer(to: string, amount: bigint): string {
  return TRANSFER + encodeAddress(to) + encodeNumber(amount);
}

/** Reads what {@link encodeTransfer} or anyone else encoded, or returns `null`. */
export function decodeTransfer(data: string): { to: string; amount: bigint } | null {
  const [, to, amount] = /^0xa9059cbb0{24}([0-9a-f]{40})([0-9a-f]{64})$/i.exec(data) ?? [];
  return to && amount ? { to: `0x${to}`, amount: BigInt(`0x${amount}`) } : null;
}

/** Whether the data is `approve(address,uint256)`, which lets someone else take a token. */
export function decodeApproval(data: string): boolean {
  return /^0x095ea7b3[0-9a-f]{128}$/i.test(data);
}

/** Turns what the user typed into the smallest unit, without ever rounding. */
export function parseAmount(text: string, { symbol, decimals }: Asset): bigint {
  const [, whole = "", fraction = ""] = /^(\d*)(?:\.(\d*))?$/.exec(text.trim()) ?? [];
  if (whole + fraction === "") {
    throw new TransferError("amount", "Enter an amount, such as 0.5.");
  }
  if (fraction.length > decimals) {
    throw new TransferError("amount", `${symbol} has only ${decimals} digits after the point.`);
  }
  const amount = BigInt(whole + fraction.padEnd(decimals, "0"));
  if (amount === 0n) throw new TransferError("amount", "Enter more than zero.");
  return amount;
}

/** Turns the smallest unit into a number that {@link parseAmount} understands, without rounding. */
export function writeAmount(value: bigint, decimals: number): string {
  const digits = value.toString().padStart(decimals + 1, "0");
  const point = digits.length - decimals;
  return `${digits.slice(0, point)}.${digits.slice(point)}`.replace(/\.?0*$/, "");
}

/** Returns the address with its checksum. Throws if there is a mistake in it. */
export function parseAddress(text: string): string {
  if (!/^0x[0-9a-f]{40}$/i.test(text)) {
    throw new TransferError("recipient", "Enter an address, which has 42 characters, or a name.");
  }
  const address = checksumAddress(text);
  const digits = text.slice(2);
  const hasChecksum = digits !== digits.toLowerCase() && digits !== digits.toUpperCase();
  if (hasChecksum && text !== address) {
    throw new TransferError("recipient", "There is a mistake in this address. Copy it again.");
  }
  if (NOBODY.has(text.toLowerCase())) {
    throw new TransferError("recipient", "Nobody owns this address. What you send there is lost.");
  }
  return address;
}

/** Checks everything that can go wrong. Rejects with a {@link TransferError} if something would. */
export async function prepareTransfer(wish: TransferWish): Promise<Transfer> {
  const { network, from, asset, tokens } = wish;
  const { token } = asset;
  const { to, name } = await findRecipient(wish);
  const isKisinode = network.chainId === KISINODE_CHAIN_ID;
  const isTokenItself = [...tokens, ...(token ? [token] : [])].some(
    ({ address }) => address.toLowerCase() === to.toLowerCase(),
  );
  if (isTokenItself) {
    throw new TransferError(
      "recipient",
      "This is the address of a token, and not of a person. What you send there is lost.",
    );
  }
  // Tells about a mistake before the network is asked.
  const typed = wish.amount === "max" ? null : parseAmount(wish.amount, asset);

  // Whoever has one of the other form took it from there, so it exists.
  const isSuspicious = isKisinode && name === null && wish.recipient.trim().startsWith("0x");
  const [funds, balance, gasPrice, l1Fee, hasCode, isUnused] = await reach(
    network,
    Promise.all([
      fetchBalance(network, from),
      token ? fetchTokenBalance(network, from, token) : null,
      fetchGasPrice(network),
      fetchL1Fee(network),
      isContract(network, to),
      isSuspicious && isUsed(network, to).then((used) => !used),
    ]),
  );
  const available = balance ?? funds;
  if (typed !== null && typed > available) {
    const has = `${formatAmount(available, asset.decimals, 6)} ${asset.symbol}`;
    throw new TransferError("amount", `You have only ${has}.`);
  }

  const build = (amount: bigint): Transaction =>
    token
      ? { from, to: token.address, value: "0x0", data: encodeTransfer(to, amount) }
      : { from, to, value: `0x${amount.toString(16)}` };
  // How much gas it takes does not depend on the amount, and everything would leave none for it.
  const gas = await tryOut(network, build(typed ?? (token ? available : 1n)), asset);
  const fee = gas * gasPrice + l1Fee;
  const amount = typed ?? (token ? available : available - fee * FEE_RESERVE);
  if (amount <= 0n || funds < (token ? fee : amount + fee)) {
    const cost = `${formatAmount(fee, network.decimals, 6)} ${network.symbol}`;
    throw new TransferError(
      token ? null : "amount",
      `You need about ${cost} on ${network.name} for the fee.`,
    );
  }

  const isElsewhere =
    name !== null && !hasCode && !isKisinode && network.chainId !== "eip155:1"
      ? await wish.ethereum.isContract(to).catch(() => false)
      : false;
  const warnings = [
    to.toLowerCase() === from.toLowerCase() && "This is your own address.",
    hasCode &&
      "This is a contract, and not every contract can give back what it gets. Ask first, unless you know it.",
    isElsewhere &&
      `This name belongs to a contract on Ethereum, which may not exist on ${network.name}. Ask first.`,
    isUnused &&
      !hasCode &&
      `Nobody has used this address on ${network.name}. If it is from an Ethereum wallet, what you send is lost. Ask for one that starts with "kisi".`,
  ].filter((warning) => warning !== false);
  const { chainId } = network;
  return { chainId, asset, amount, to, name, fee, warnings, transaction: build(amount) };
}

async function findRecipient({
  recipient,
  ethereum,
  network,
}: TransferWish): Promise<Pick<Transfer, "to" | "name">> {
  const text = recipient.trim();
  if (network.chainId === KISINODE_CHAIN_ID) return findOnKisinode(network, text);
  if (text.startsWith("0x") || !text.includes(".")) return { to: parseAddress(text), name: null };
  if (!ethereum.isAvailable) {
    throw new TransferError("recipient", "Names do not work here. Enter an address.");
  }
  return resolve(text, (name) => ethereum.addressOf(name));
}

async function findOnKisinode(
  network: Network,
  text: string,
): Promise<Pick<Transfer, "to" | "name">> {
  if (isKisinodeName(text)) return resolve(text, (name) => addressOfKisinodeName(network, name));
  if (text.includes(".")) {
    throw new TransferError(
      "recipient",
      `This name leads to an account on Ethereum, which does not exist on ${network.name}. Enter an address or a name that ends in .kisi.`,
    );
  }
  if (!text.startsWith("kisi")) return { to: parseAddress(text), name: null };
  const address = parseKisinodeAddress(text);
  if (!address) {
    throw new TransferError("recipient", "There is a mistake in this address. Copy it again.");
  }
  return { to: parseAddress(checksumAddress(address)), name: null };
}

async function resolve(
  text: string,
  search: (name: string) => Promise<string | null>,
): Promise<Pick<Transfer, "to" | "name">> {
  let address: string | null;
  try {
    address = await search(text);
  } catch {
    throw new TransferError("recipient", "The name could not be looked up. Try again.");
  }
  if (!address) {
    throw new TransferError("recipient", "No address was found for this name. Enter the address.");
  }
  return { to: parseAddress(checksumAddress(address)), name: text.toLowerCase() };
}

/** Returns what the account has of the token, and makes sure that its decimals are right. */
async function fetchTokenBalance(network: Network, from: string, token: Token): Promise<bigint> {
  const [balance, decimals] = await callContracts(network, [
    { to: token.address, data: BALANCE_OF + encodeAddress(from) },
    { to: token.address, data: DECIMALS },
  ]);
  const [value] = readNumbers(balance ?? "");
  // With the wrong decimals, the amount would be a thousand times too large, or worse.
  if (value === undefined || readNumbers(decimals ?? "")[0] !== BigInt(token.decimals)) {
    throw new TransferError(null, `This app has wrong information about ${token.symbol}.`);
  }
  return value;
}

/** Returns what the network pays to Ethereum on top of the gas, or zero if it does not say. */
async function fetchL1Fee(network: Network): Promise<bigint> {
  const data = L1_FEE_UPPER_BOUND + encodeNumber(TRANSACTION_SIZE);
  const [answer] = await callContracts(network, [{ to: L1_FEE_ORACLE, data }]);
  return readNumbers(answer ?? "")[0] ?? 0n;
}

/** Returns how much gas the transaction takes, unless it would fail. */
async function tryOut(network: Network, transaction: Transaction, asset: Asset): Promise<bigint> {
  const refusal = new TransferError(null, `${network.name} would refuse this transfer.`);
  const [gas, answer] = await reach(
    network,
    Promise.all([
      estimateGas(network, transaction),
      asset.token ? simulate(network, transaction) : "",
    ]).catch((error: unknown) => {
      throw error instanceof RefusedError ? refusal : error;
    }),
  );
  // Some tokens say no instead of failing. The old ones say nothing at all.
  if (answer !== "" && readNumbers(answer)[0] === 0n) throw refusal;
  return gas;
}

/** Says so if the network does not answer. */
async function reach<T>(network: Network, answers: Promise<T>): Promise<T> {
  try {
    return await answers;
  } catch (error) {
    if (error instanceof TransferError) throw error;
    throw new TransferError(null, `${network.name} could not be reached. Try again.`);
  }
}
