import type { BrowserContext } from "@playwright/test";
import { FakeExtension } from "../../packages/react/test/fake-extension.ts";

export const ACCOUNT = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
export const OTHER_ACCOUNT = "0x00000000219ab540356cBB839Cbe05303d7705Fa";

const ICON = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>";

type Answer = { readonly result: unknown } | { readonly code: number; readonly message: string };

interface Bridge {
  /** Passes a question on to the test. */
  askExtension(call: { method: string; params?: unknown }): Promise<Answer>;
  /** Is called by the test when something changes in the extension. */
  tellPage?: (event: string, value: unknown) => void;
}

/** An extension that is installed in the browser, and answers from within the test. */
export class BrowserExtension extends FakeExtension {
  readonly name: string;
  /** Runs before the user approves the connection. Throw to decline it. */
  onConnect: () => unknown = () => {};

  constructor(name = "Test Fox", accounts: readonly string[] = [ACCOUNT, OTHER_ACCOUNT]) {
    super(accounts);
    this.name = name;
    this.known.add(11155111);
  }

  /** Returns how often it was asked for something. */
  count(method: string): number {
    return this.calls.filter((call) => call.method === method).length;
  }

  async addTo(context: BrowserContext): Promise<void> {
    await context.exposeFunction(
      "askExtension",
      async (call: { method: string; params?: unknown }): Promise<Answer> => {
        try {
          if (call.method === "eth_requestAccounts") await this.onConnect();
          return { result: await this.provider.request(call) };
        } catch (error) {
          const { code = -32603, message = "" } = error as { code?: number; message?: string };
          return { code, message };
        }
      },
    );
    for (const event of ["accountsChanged", "chainChanged"]) {
      this.handlers.set(event, (value) => {
        for (const page of context.pages()) {
          void page
            .evaluate((change) => (window as unknown as Bridge).tellPage?.(...change), [
              event,
              value,
            ] as const)
            .catch(() => {});
        }
      });
    }
    await context.addInitScript(announce, { name: this.name, icon: ICON });
  }
}

/** Runs in the page, before anything else. */
function announce(info: { name: string; icon: string }): void {
  const bridge = window as unknown as Bridge;
  const handlers = new Map<string, (value: unknown) => void>();
  bridge.tellPage = (event, value) => handlers.get(event)?.(value);
  const provider = {
    on: (event: string, handler: (value: unknown) => void) => void handlers.set(event, handler),
    removeListener: (event: string) => void handlers.delete(event),
    request: async (call: { method: string; params?: unknown }) => {
      const answer = await bridge.askExtension(call);
      if ("result" in answer) return answer.result;
      throw Object.assign(new Error(answer.message), { code: answer.code });
    },
  };
  const detail = Object.freeze({
    info: { ...info, uuid: "test", rdns: "example.test.fox" },
    provider,
  });
  const say = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
  window.addEventListener("eip6963:requestProvider", say);
  say();
}
