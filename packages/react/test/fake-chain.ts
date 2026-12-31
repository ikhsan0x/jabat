import {
  type Address,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionResult,
  erc20Abi,
  getAddress,
  type Hex,
  hexToString,
  isAddressEqual,
  parseAbi,
  parseAbiParameters,
  stringToHex,
  zeroAddress,
} from "viem";

const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
const multicallAbi = parseAbi([
  "struct Call { address target; bool allowFailure; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3(Call[] calls) view returns (Result[])",
]);
const KISINODE_NAMES = "0x4b49534900000000000000000000000000000005";
const kisinodeNamesAbi = parseAbi([
  "function resolve(bytes32 name) view returns (address)",
  "function nameOf(address account) view returns (bytes32)",
]);
const feedAbi = parseAbi([
  "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
]);
const resolverAbi = parseAbi([
  "function resolve(bytes name, bytes data) view returns (bytes result, address resolver)",
]);

interface FakeToken {
  readonly decimals: number;
  readonly balances: Record<string, bigint>;
  readonly symbol?: string;
  /** What `transfer` answers. Old tokens answer nothing. */
  answer?: Hex;
}

/** The network says no, like an endpoint does it. */
export class Refusal extends Error {}

/** Answers JSON-RPC requests like a network. The other side of the conversation is written by viem. */
export class FakeChain {
  readonly balances: Record<string, bigint> = {};
  readonly tokens: Record<string, FakeToken> = {};
  readonly prices: Record<string, bigint> = {};
  readonly names: Record<string, Address> = {};
  readonly codes: Record<string, Hex> = {};
  /** Names of Kisinode without `.kisi`, and who they lead to. */
  readonly kisinodeNames: Record<string, Address> = {};
  /** How many transactions accounts have sent. */
  readonly counts: Record<string, number> = {};
  /** `0x1` for each transaction that worked, and `0x0` for those that did not. */
  readonly receipts: Record<string, Hex> = {};
  gas = 21_000n;
  gasPrice = 1_000_000_000n;
  /** What an Optimism network adds, if it is one. */
  l1Fee: bigint | null = null;
  hasMulticall = true;
  /** The largest request that the endpoint takes, in characters. */
  limit: number = Number.POSITIVE_INFINITY;
  isDown = false;
  refusesTransfers = false;
  readonly calls: { method: string; params: readonly unknown[]; size: number }[] = [];

  readonly fetch = async (_url: unknown, init: RequestInit): Promise<Response> => {
    const body = String(init.body);
    const { method, params } = JSON.parse(body);
    this.calls.push({ method, params, size: body.length });
    if (this.isDown) throw new TypeError("Failed to fetch");
    if (body.length > this.limit) return new Response("Too large", { status: 413 });
    try {
      return Response.json({ result: this.#answer(method, params) });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return Response.json({ error: { code: 3, message: error.message } });
    }
  };

  #answer(method: string, params: readonly unknown[]): unknown {
    const [first] = params as [string & { to: string; data?: Hex }];
    switch (method) {
      case "eth_getBalance":
        return `0x${(this.balances[first.toLowerCase()] ?? 0n).toString(16)}`;
      case "eth_getTransactionCount":
        return `0x${(this.counts[first.toLowerCase()] ?? 0).toString(16)}`;
      case "eth_getCode":
        return this.codes[first.toLowerCase()] ?? "0x";
      case "eth_getTransactionReceipt":
        return this.receipts[first] ? { status: this.receipts[first] } : null;
      case "eth_gasPrice":
        return `0x${this.gasPrice.toString(16)}`;
      case "eth_estimateGas":
        if (this.refusesTransfers) throw new Refusal("execution reverted");
        return `0x${this.gas.toString(16)}`;
      case "eth_call":
        return this.#call(first.to, first.data ?? "0x");
      default:
        throw new Refusal(`The method ${method} does not exist`);
    }
  }

  #call(to: string, data: Hex): Hex {
    const address = to.toLowerCase();
    if (address === MULTICALL.toLowerCase()) {
      if (!this.hasMulticall) return "0x";
      const { args } = decodeFunctionData({ abi: multicallAbi, data });
      const results = args[0].map(({ target, callData, allowFailure }) => {
        if (!allowFailure) throw new Error("One failure must not be the end of all");
        try {
          return { success: true, returnData: this.#call(target, callData) };
        } catch (error) {
          if (!(error instanceof Refusal)) throw error;
          return { success: false, returnData: "0x08c379a0" as Hex };
        }
      });
      return encodeFunctionResult({
        abi: multicallAbi,
        functionName: "aggregate3",
        result: results,
      });
    }
    if (address === "0xeeeeeeee14d718c2b47d9923deab1335e144eeee") return this.#resolve(data);
    if (address === KISINODE_NAMES) return this.#askKisinodeNames(data);
    if (address === "0x420000000000000000000000000000000000000f") {
      return this.l1Fee === null ? "0x" : encodeAbiParameters([{ type: "uint256" }], [this.l1Fee]);
    }
    const price = this.prices[address];
    if (price !== undefined) {
      const now = BigInt(Math.floor(Date.now() / 1000));
      const result = [1n, price, now, now, 1n] as const;
      return encodeFunctionResult({ abi: feedAbi, functionName: "latestRoundData", result });
    }
    const token = this.tokens[address];
    if (!token) return "0x";
    const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data });
    if (functionName === "decimals") {
      return encodeFunctionResult({ abi: erc20Abi, functionName, result: token.decimals });
    }
    if (functionName === "symbol") {
      if (token.symbol === undefined) throw new Refusal("execution reverted");
      return encodeFunctionResult({ abi: erc20Abi, functionName, result: token.symbol });
    }
    if (functionName === "balanceOf") {
      const result = token.balances[args[0].toLowerCase()] ?? 0n;
      return encodeFunctionResult({ abi: erc20Abi, functionName, result });
    }
    if (this.refusesTransfers) throw new Refusal("execution reverted");
    return token.answer ?? encodeAbiParameters([{ type: "bool" }], [true]);
  }

  #askKisinodeNames(data: Hex): Hex {
    const { functionName, args } = decodeFunctionData({ abi: kisinodeNamesAbi, data });
    if (functionName === "resolve") {
      const result = this.kisinodeNames[hexToString(args[0], { size: 32 })] ?? zeroAddress;
      return encodeFunctionResult({ abi: kisinodeNamesAbi, functionName, result });
    }
    const [name = ""] =
      Object.entries(this.kisinodeNames).find(([, owner]) => isAddressEqual(owner, args[0])) ?? [];
    const result = stringToHex(name, { size: 32 });
    return encodeFunctionResult({ abi: kisinodeNamesAbi, functionName, result });
  }

  #resolve(data: Hex): Hex {
    const { args } = decodeFunctionData({ abi: resolverAbi, data });
    const address = this.names[args[0]];
    if (!address) throw new Refusal("ResolverNotFound");
    return encodeAbiParameters(parseAbiParameters("bytes, address"), [
      encodeAbiParameters([{ type: "address" }], [getAddress(address)]),
      address,
    ]);
  }
}
