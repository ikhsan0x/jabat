import type { BrowserContext, Page } from "@playwright/test";
import type { Demo } from "./demo.ts";

export const KISINODE_ACCOUNT = "0xac74e0f0bcd5b0fa3bbbbf1d8d2b0ab4a5a7ba67";
export const KISINODE_HASH = `0x${"cd".repeat(32)}`;

/** Stands in for the wallet of Kisinode, on its own address and with its messages. */
export async function installKisinode(context: BrowserContext): Promise<void> {
  const results = {
    connect: { account: KISINODE_ACCOUNT },
    send: KISINODE_HASH,
    signMessage: `0x${"ab".repeat(2420 + 1312)}`,
  };
  const page = `<!doctype html>
    <html lang="en">
      <title>Kisinode</title>
      <h1>Kisinode</h1>
      <p id="origin"></p>
      <pre id="request"></pre>
      <button id="approve">Approve</button>
      <button id="reject">Reject</button>
      <script>
        const results = ${JSON.stringify(results)};
        const find = (id) => document.getElementById(id);
        let request;
        const answer = (outcome) => {
          const { id } = request.data;
          opener.postMessage({ kisinode: 1, type: "answer", id, ...outcome }, request.origin);
          close();
        };
        addEventListener("message", (event) => {
          if (event.source !== opener || request) return;
          request = event;
          find("origin").textContent = event.origin;
          const { method, params } = event.data;
          find("request").textContent = JSON.stringify({ method, params });
        });
        find("approve").onclick = () => answer({ result: results[request.data.method] });
        find("reject").onclick = () => answer({ error: { code: 4001, message: "No" } });
        opener.postMessage({ kisinode: 1, type: "ready" }, "*");
      </script>
    </html>`;
  await context.route("https://kisinode.kevincode.space/connect", (route) =>
    route.fulfill({ contentType: "text/html", body: page }),
  );
}

/** Does something that opens the wallet. Returns its window and what it was asked for. */
export async function openKisinode(
  demo: Demo,
  act: () => Promise<void>,
): Promise<{ readonly wallet: Page; readonly request: { method: string; params: object } }> {
  const [wallet] = await Promise.all([demo.page.waitForEvent("popup"), act()]);
  const request = wallet.locator("#request");
  await request.filter({ hasText: "method" }).waitFor();
  return { wallet, request: JSON.parse(await request.innerText()) };
}
