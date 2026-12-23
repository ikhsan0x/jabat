import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Page } from "@playwright/test";
import type { AxeResults, RunOptions } from "axe-core";
import { Demo } from "../support/demo.ts";
import { ACCOUNT, BrowserExtension } from "../support/extension.ts";
import { makeRich } from "../support/money.ts";
import { expect, test } from "../support/test.ts";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

/** Looks for things that keep people out, such as text with too little contrast. */
async function findBarriers(page: Page): Promise<string[]> {
  await page.evaluate(axe);
  const { violations } = await page.evaluate(() => {
    const { axe } = window as unknown as {
      axe: { run(context: Document, options: RunOptions): Promise<AxeResults> };
    };
    return axe.run(document, { resultTypes: ["violations"] });
  });
  return violations.flatMap(({ id, nodes }) => nodes.map(({ target }) => `${id}: ${target}`));
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`in ${colorScheme} colors`, () => {
    test.use({ colorScheme, contextOptions: { reducedMotion: "reduce" } });

    for (const path of ["/", "/terms", "/privacy", "/docs/", "/docs/react", "/demo", "/vanilla/"]) {
      test(`${path} is open to everyone`, async ({ page }) => {
        await page.goto(path);
        await page.waitForTimeout(300);
        expect(await findBarriers(page)).toEqual([]);
      });
    }

    test("the windows are open to everyone", async ({ page, networks }) => {
      const demo = new Demo(page);
      makeRich(networks, ACCOUNT, "sari.eth");
      await demo.openWallets();
      await page.waitForTimeout(400);
      expect(await findBarriers(page), "the wallets").toEqual([]);
      await demo.connect(new BrowserExtension());
      await demo.account.click();
      await expect(demo.dialog.getByText("$4,000.00")).toBeVisible();
      await page.waitForTimeout(400);
      expect(await findBarriers(page), "the account").toEqual([]);
      await demo.dialog.getByRole("button", { name: "Send", exact: true }).click();
      await expect(demo.dialog.getByLabel("Amount")).toBeVisible();
      expect(await findBarriers(page), "the form to send").toEqual([]);
    });
  });
}
