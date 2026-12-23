import { test as base, expect, type Page } from "@playwright/test";
import { Networks } from "./networks.ts";
import { useLocalRelay } from "./relay.ts";

interface Fixtures {
  /** What the pages get to see of Ethereum, Optimism and Sepolia. */
  networks: Networks;
  /**
   * Messages in the console that this test expects, on top of none. All others make it fail, as
   * do requests to anywhere else, and pages that scroll sideways.
   */
  allowedMessages: RegExp[];
}

/** Every test runs without the internet: with a local relay, and networks that are made up. */
export const test = base.extend<Fixtures>({
  networks: async ({ browserName: _ }, use) => use(new Networks()),
  allowedMessages: [[], { option: true }],
  context: async ({ context, networks, allowedMessages }, use) => {
    const problems: string[] = [];
    await context.route(/^https?:\/\/(?!jabat\.localhost:|[a-z]+\.test[:/])/, (route) => {
      problems.push(`Request to ${route.request().url()}`);
      return route.abort();
    });
    // Has to come after the rule for all other addresses, because the last one wins.
    await networks.answerFor(context);
    await useLocalRelay(context);
    context.on("console", (message) => {
      if (message.type() !== "error" && message.type() !== "warning") return;
      if (allowedMessages.some((allowed) => allowed.test(message.text()))) return;
      problems.push(`Console: ${message.text()}`);
    });
    context.on("weberror", (error) => problems.push(`Error: ${error.error()}`));
    await use(context);
    for (const page of context.pages()) {
      const excess = await measureExcess(page);
      if (excess > 0) problems.push(`${page.url()} is ${excess}px too wide`);
    }
    expect(problems, "nothing went wrong along the way").toEqual([]);
  },
});

export { expect };

/**
 * Returns by how much the page is wider than the window. On phones, browsers make the window as wide
 * as the page, so that it has to be compared with the screen.
 */
async function measureExcess(page: Page): Promise<number> {
  if (page.isClosed()) return 0;
  const width = page.viewportSize()?.width;
  const content = await page.evaluate(() => document.documentElement.scrollWidth).catch(() => 0);
  return width ? content - width : 0;
}
