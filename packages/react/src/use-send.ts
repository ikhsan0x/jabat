import { JabatError, RpcError, RpcErrorCode } from "@jabat/core";
import { useEffect, useState } from "react";
import { useJabat, useJabatStore } from "./provider.tsx";
import { listTokens, type Token } from "./tokens/tokens.ts";
import {
  type Asset,
  prepareTransfer,
  type Transfer,
  TransferError,
  writeAmount,
} from "./transfer.ts";

export type SendStep =
  /** The user fills in the form. */
  | { readonly name: "form" }
  /** The user picks what to send. */
  | { readonly name: "assets" }
  /** The user checks the transfer once more. */
  | { readonly name: "review"; readonly transfer: Transfer }
  /** The wallet asks the user. */
  | { readonly name: "waiting"; readonly transfer: Transfer }
  | { readonly name: "sent"; readonly transfer: Transfer; readonly id: string };

export interface Send {
  readonly step: SendStep;
  /** What to send, or `null` for the network's own currency. */
  readonly token: Token | null;
  readonly recipient: string;
  readonly amount: string;
  /** Whether everything is to be sent. The amount is then only a guess until the review. */
  readonly isMax: boolean;
  /** Whether the transfer is being checked. */
  readonly isChecking: boolean;
  readonly problem: TransferError | null;
  chooseAsset(): void;
  setToken(token: Token | null): void;
  setRecipient(recipient: string): void;
  setAmount(amount: string): void;
  /** Takes everything there is, which is this much. */
  setMax(value: bigint, asset: Asset): void;
  /** Checks the transfer, and shows it to the user if it can work. */
  review(asset: Asset): Promise<void>;
  /** Sends exactly what the user has seen. */
  confirm(transfer: Transfer): Promise<void>;
  /** Goes back to the form, which is still filled in. */
  edit(): void;
}

/** Everything that happens between opening the form and the answer of the wallet. */
export function useSend(): Send {
  const { session, chainId, address } = useJabat();
  const { networkOf, ethereum } = useJabatStore();
  const [step, setStep] = useState<SendStep>({ name: "form" });
  const [token, setToken] = useState<Token | null>(null);
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [isMax, setIsMax] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [problem, setProblem] = useState<TransferError | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Another account or network starts over.
  useEffect(() => {
    setStep({ name: "form" });
    setToken(null);
    setAmount("");
    setIsMax(false);
    setProblem(null);
  }, [chainId, address]);

  const type = (next: string): void => {
    // The number pads of many countries have only a comma. A second one makes the amount invalid.
    setAmount(next.replaceAll(",", "."));
    setIsMax(false);
    setProblem(null);
  };

  const review = async (asset: Asset): Promise<void> => {
    if (!chainId || !address || isChecking) return;
    setIsChecking(true);
    setProblem(null);
    try {
      const network = networkOf(chainId);
      const transfer = await prepareTransfer({
        network,
        ethereum,
        from: address,
        asset,
        recipient,
        amount: isMax ? "max" : amount,
        tokens: await listTokens(network).catch(() => []),
      });
      setStep({ name: "review", transfer });
    } catch (error) {
      setProblem(toProblem(error));
    } finally {
      setIsChecking(false);
    }
  };

  const confirm = async (transfer: Transfer): Promise<void> => {
    if (!session) return;
    setStep({ name: "waiting", transfer });
    setProblem(null);
    try {
      const { chainId, transaction } = transfer;
      const params = [transaction];
      const id = await session.request({ chainId, method: "eth_sendTransaction", params });
      setStep({ name: "sent", transfer, id: String(id) });
    } catch (error) {
      setProblem(toProblem(error));
      setStep({ name: "review", transfer });
    }
  };

  return {
    step,
    token,
    recipient,
    amount,
    isMax,
    isChecking,
    problem,
    chooseAsset: () => setStep({ name: "assets" }),
    setToken: (next) => {
      setToken(next);
      type("");
      setStep({ name: "form" });
    },
    setRecipient: (next) => {
      setRecipient(next);
      setProblem(null);
    },
    setAmount: type,
    setMax: (value, { decimals }) => {
      type(writeAmount(value, decimals));
      setIsMax(true);
    },
    review,
    confirm,
    edit: () => {
      setProblem(null);
      setStep({ name: "form" });
    },
  };
}

function toProblem(error: unknown): TransferError {
  if (error instanceof TransferError) return error;
  if (error instanceof RpcError) {
    return new TransferError(
      null,
      error.code === RpcErrorCode.UserRejected
        ? "You declined it in your wallet. Nothing was sent."
        : `Your wallet did not send it: ${error.message.slice(0, 200)}`,
    );
  }
  if (error instanceof JabatError && error.code === "blocked") {
    return new TransferError(null, "Your browser blocked the window of your wallet. Try again.");
  }
  if (error instanceof JabatError && error.code === "timeout") {
    return new TransferError(
      null,
      "Your wallet did not answer in time. Look there before you try again.",
    );
  }
  return new TransferError(null, "Something went wrong. Look in your wallet before you try again.");
}
