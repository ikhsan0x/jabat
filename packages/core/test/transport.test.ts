import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WebSocketTransport } from "../src/index.ts";

/** A socket whose network has died: it looks open, and nothing comes back. */
class SilentSocket extends EventTarget {
  static readonly OPEN = 1;
  readyState = SilentSocket.OPEN;

  constructor() {
    super();
    queueMicrotask(() => this.dispatchEvent(new Event("open")));
  }

  send(): void {}
  close(): void {}
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", SilentSocket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("gives up on a connection that looks open but does not answer", async () => {
  const transport = await WebSocketTransport.connect("wss://relay.example");
  const onClose = vi.fn();
  transport.onClose(onClose);
  const ping = expect(transport.ping()).rejects.toMatchObject({ code: "disconnected" });
  await vi.advanceTimersByTimeAsync(9_999);
  expect(onClose).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await ping;
  expect(onClose).toHaveBeenCalledOnce();
  await expect(transport.ping()).rejects.toMatchObject({ code: "disconnected" });
});
