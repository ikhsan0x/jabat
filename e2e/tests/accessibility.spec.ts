import { findBarriers } from "../support/accessibility.ts";
import { Demo } from "../support/demo.ts";
import { ACCOUNT, BrowserExtension } from "../support/extension.ts";
import { makeRich } from "../support/money.ts";
import { expect, test } from "../support/test.ts";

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
