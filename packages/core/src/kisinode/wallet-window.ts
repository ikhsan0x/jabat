import { JabatError, RpcError, RpcErrorCode } from "../errors.ts";
import { isRecord } from "../protocol.ts";

const NAME = "kisinode";
const WIDTH = 420;
const HEIGHT = 720;
const CHECK_MS = 400;

/**
 * Asks the Kisinode wallet in a window of its own. The window shows its real address, and the wallet
 * learns from the browser which website is asking.
 *
 * It takes one request, answers it and closes. KIP-7 of Kisinode describes the messages.
 */
export class WalletWindow {
  readonly #url: string;
  readonly #origin: string;
  /** Gives up on the request that is waiting. There is one window, so there is one request. */
  #giveUp: () => void = () => {};

  constructor(url: string) {
    this.#url = url;
    this.#origin = new URL(url).origin;
  }

  /** Has to be called from a click, or the browser does not allow the window. */
  ask(method: string, params: object = {}): Promise<unknown> {
    this.#giveUp();
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - WIDTH) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - HEIGHT) / 2));
    // Phones ignore the size, and open a tab.
    const features = `popup,width=${WIDTH},height=${HEIGHT},left=${left},top=${top}`;
    const opened = window.open(`${this.#url}/connect`, NAME, features);
    if (!opened) {
      const message = "The browser did not allow the window of the wallet. Ask from a click";
      return Promise.reject(new JabatError("blocked", message));
    }
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const finish = (): void => {
        clearInterval(timer);
        window.removeEventListener("message", handleMessage);
      };
      const fail = (message: string): void => {
        finish();
        reject(new RpcError(RpcErrorCode.UserRejected, message));
      };
      const handleMessage = ({ source, origin, data }: MessageEvent): void => {
        if (source !== opened || origin !== this.#origin) return;
        if (!isRecord(data) || data.kisinode !== 1) return;
        if (data.type === "ready") {
          opened.postMessage({ kisinode: 1, type: "request", id, method, params }, this.#origin);
        } else if (data.type === "answer" && data.id === id) {
          finish();
          if (isRecord(data.error)) {
            reject(new RpcError(Number(data.error.code), String(data.error.message)));
          } else resolve(data.result);
        }
      };
      let wasClosed = false;
      // Nothing tells when a window is closed. An answer may still be on its way then.
      const timer = setInterval(() => {
        if (wasClosed) fail("The user closed the wallet");
        wasClosed = opened.closed;
      }, CHECK_MS);
      window.addEventListener("message", handleMessage);
      this.#giveUp = () => fail("Another request took the place of this one");
    });
  }
}
