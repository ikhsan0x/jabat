import type { BrowserContext, WebSocketRoute } from "@playwright/test";
import { PUBLIC_RELAY_URL, RELAY_URL } from "../ports.ts";

/** Leads connections to the public relay to the one that runs along with the tests. */
export async function useLocalRelay(context: BrowserContext): Promise<void> {
  await context.routeWebSocket(new RegExp(`^${PUBLIC_RELAY_URL}`), connect);
}

function connect(page: WebSocketRoute): void {
  const relay = new WebSocket(RELAY_URL);
  const waiting: string[] = [];
  relay.addEventListener("open", () => {
    for (const message of waiting.splice(0)) relay.send(message);
  });
  relay.addEventListener("message", ({ data }) => page.send(data));
  relay.addEventListener("close", () => void page.close());
  page.onMessage((message) => {
    // The protocol has text only.
    if (relay.readyState === WebSocket.OPEN) relay.send(String(message));
    else waiting.push(String(message));
  });
  page.onClose(() => relay.close());
}
