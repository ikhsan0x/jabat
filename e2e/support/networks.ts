import type { BrowserContext, Route } from "@playwright/test";
import { encodeAbiParameters, type Hex, keccak256, pad, stringToHex, toHex } from "viem";
import { FakeChain } from "../../packages/react/test/fake-chain.ts";

const ENS_RESOLVER = "0xeeeeeeee14d718c2b47d9923deab1335e144eeee";
/** `reverse(bytes,uint256)` */
const REVERSE = "0x5d78a217";

const FIRST_BLOCK = 16;
const NOTHING = pad("0x0", { size: 32 });
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };

interface Question {
  readonly id: number;
  readonly method: string;
  readonly params: readonly unknown[];
}

class UnknownMethodError extends Error {}

/** One of the networks of the demo. Wallets can also send transactions to it. */
export class Network extends FakeChain {
  readonly #chainId: number;
  /** The names that addresses have chosen for themselves. */
  readonly ownNames: Record<string, string> = {};
  /** What was sent to it, signed. */
  readonly transactions: { readonly hash: Hex; readonly raw: Hex }[] = [];
  nonce = 5;
  /** How long it takes until a transaction that was sent here is confirmed. */
  confirmAfterMs = 300;
  /** Is asked before each estimate, and can refuse the transaction by throwing. */
  onEstimate: () => void = () => {};

  constructor(chainId: number) {
    super();
    this.#chainId = chainId;
  }

  readonly answer = async (route: Route): Promise<void> => {
    const body = route.request().postData();
    if (!body) return route.fulfill({ status: 204, headers: CORS });
    const questions = JSON.parse(body) as Question | Question[];
    const json = Array.isArray(questions)
      ? await Promise.all(questions.map((question) => this.#answerOne(question)))
      : await this.#answerOne(questions);
    return route.fulfill({ json, headers: CORS });
  };

  async #answerOne({ id, method, params }: Question): Promise<object> {
    try {
      const result = this.#answerWallet(method, params);
      if (result !== undefined) return { jsonrpc: "2.0", id, result };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code = error instanceof UnknownMethodError ? -32601 : 3;
      return { jsonrpc: "2.0", id, error: { code, message } };
    }
    const response = await this.fetch("", { body: JSON.stringify({ method, params }) });
    return { jsonrpc: "2.0", id, ...((await response.json()) as object) };
  }

  /** What only wallets ask. The rest is up to the network that the other tests use too. */
  #answerWallet(method: string, params: readonly unknown[]): unknown {
    switch (method) {
      case "eth_chainId":
        return toHex(this.#chainId);
      case "eth_getTransactionCount":
        return toHex(this.nonce + this.transactions.length);
      case "eth_blockNumber":
        // Wallets look for the receipt again when there is a new block.
        return toHex(FIRST_BLOCK + Object.keys(this.receipts).length);
      case "eth_getBlockByNumber":
        return block;
      case "eth_maxPriorityFeePerGas":
        return toHex(this.gasPrice);
      case "eth_estimateGas":
        this.onEstimate();
        return undefined;
      case "eth_sendRawTransaction":
        return this.#send(params[0] as Hex);
      case "eth_getTransactionByHash":
        return null;
      case "eth_getTransactionReceipt": {
        const hash = params[0] as string;
        return this.receipts[hash] ? { ...receipt, transactionHash: hash } : undefined;
      }
      case "eth_call": {
        const { to, data } = params[0] as { to: string; data?: string };
        const isReverse = to.toLowerCase() === ENS_RESOLVER && data?.startsWith(REVERSE);
        return isReverse ? this.#findOwnName(data ?? "") : undefined;
      }
      // The endpoint does not know it, and wallets have to work without.
      case "eth_fillTransaction":
        throw new UnknownMethodError(`the method ${method} does not exist/is not available`);
      default:
        return undefined;
    }
  }

  #send(raw: Hex): Hex {
    const hash = keccak256(raw);
    this.transactions.push({ hash, raw });
    setTimeout(() => {
      this.receipts[hash] = "0x1";
    }, this.confirmAfterMs);
    return hash;
  }

  #findOwnName(data: string): Hex {
    const owner = Object.keys(this.ownNames).find((address) => data.includes(address.slice(2)));
    const name = owner ? (this.ownNames[owner] ?? "") : "";
    return encodeAbiParameters([{ type: "string" }], [name]);
  }
}

/** The networks that the website talks to. */
export class Networks {
  readonly ethereum = new Network(1);
  readonly optimism = new Network(10);
  readonly sepolia = new Network(11155111);
  readonly kisinode = new Network(5474);

  async answerFor(context: BrowserContext): Promise<void> {
    await context.route("https://ethereum-rpc.publicnode.com/", this.ethereum.answer);
    await context.route("https://optimism-rpc.publicnode.com/", this.optimism.answer);
    await context.route("https://ethereum-sepolia-rpc.publicnode.com/", this.sepolia.answer);
    await context.route("https://rpc.kevincode.space/", this.kisinode.answer);
  }
}

const block = {
  baseFeePerGas: toHex(1_000_000_000n),
  difficulty: "0x0",
  extraData: "0x",
  gasLimit: toHex(30_000_000n),
  gasUsed: "0x0",
  hash: pad("0x1", { size: 32 }),
  logsBloom: pad("0x0", { size: 256 }),
  miner: pad("0x0", { size: 20 }),
  mixHash: NOTHING,
  nonce: pad("0x0", { size: 8 }),
  number: toHex(FIRST_BLOCK),
  parentHash: NOTHING,
  receiptsRoot: NOTHING,
  sha3Uncles: NOTHING,
  size: "0x1",
  stateRoot: NOTHING,
  timestamp: "0x66000000",
  transactions: [],
  transactionsRoot: NOTHING,
  uncles: [],
};

const receipt = {
  blockHash: block.hash,
  blockNumber: block.number,
  contractAddress: null,
  cumulativeGasUsed: "0x5208",
  effectiveGasPrice: "0x1",
  from: pad("0x0", { size: 20 }),
  gasUsed: "0x5208",
  logs: [],
  logsBloom: block.logsBloom,
  status: "0x1",
  to: pad("0x0", { size: 20 }),
  transactionIndex: "0x0",
  type: "0x2",
};

/** How the DNS writes a name, which is also how ENS does. */
export function encodeName(name: string): Hex {
  const labels = name.split(".").map((label) => {
    const text = stringToHex(label).slice(2);
    return (text.length / 2).toString(16).padStart(2, "0") + text;
  });
  return `0x${labels.join("")}00`;
}
