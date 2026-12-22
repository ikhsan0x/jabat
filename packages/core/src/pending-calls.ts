import { JabatError } from "./errors.ts";

/** Calls to a wallet that are waiting for the user. Each one ends, whatever the wallet does. */
export class PendingCalls {
  readonly #failures = new Set<(error: Error) => void>();

  /** Runs a call. Rejects if it takes too long, or if {@link abandon} is called in the meantime. */
  run<T>(call: () => Promise<T>, timeoutMs: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const finish = (): void => {
        clearTimeout(timer);
        this.#failures.delete(fail);
      };
      const fail = (error: Error): void => {
        finish();
        reject(error);
      };
      const timer = setTimeout(() => {
        fail(new JabatError("timeout", "The wallet did not answer in time"));
      }, timeoutMs);
      this.#failures.add(fail);
      // Starts the call in here, so that one that throws at once ends the same way.
      new Promise<T>((settle) => settle(call())).then((result) => {
        finish();
        resolve(result);
      }, fail);
    });
  }

  /** Ends every call that is waiting. */
  abandon(error: Error): void {
    for (const fail of [...this.#failures]) fail(error);
  }
}
