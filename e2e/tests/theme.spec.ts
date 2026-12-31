import { findBarriers } from "../support/accessibility.ts";
import { Demo } from "../support/demo.ts";
import { ACCOUNT, BrowserExtension } from "../support/extension.ts";
import { makeRich } from "../support/money.ts";
import { isOnScreen, scan } from "../support/screen.ts";
import { expect, test } from "../support/test.ts";

/** The background of the window in each theme. */
const THEMES = {
  Light: "rgb(255, 255, 255)",
  Dark: "rgb(29, 32, 38)",
  Midnight: "rgb(0, 0, 0)",
  Sogan: "rgb(251, 244, 230)",
  Rimba: "rgb(16, 36, 27)",
  Senja: "rgb(36, 26, 56)",
};

let demo: Demo;

test.beforeEach(({ page, networks }) => {
  demo = new Demo(page);
  makeRich(networks, ACCOUNT, "sari.eth");
});

const press = (name: string | RegExp) => demo.dialog.getByRole("button", { name }).click();

test("is chosen in the window, before connecting and after", { tag: "@everywhere" }, async ({
  page,
}) => {
  await new BrowserExtension().addTo(page.context());
  await demo.openWallets();
  await press("Settings");
  const small = demo.dialog
    .locator(".jabat-theme")
    .evaluateAll((all) =>
      all.filter((one) => one.getBoundingClientRect().height < 44).map((one) => one.textContent),
    );
  expect(await small, "everything is large enough for a finger").toEqual([]);
  await page.waitForTimeout(400);
  expect(await isOnScreen(demo.dialog.getByRole("button", { name: "Senja" }))).toBe(true);

  // With the keyboard, the themes come right after the button.
  await page.keyboard.press("Tab");
  await expect(demo.dialog.getByRole("button", { name: "Automatic" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(demo.dialog).toHaveCSS("background-color", THEMES.Dark);

  await press("Sogan");
  await expect(demo.dialog).toHaveCSS("background-color", THEMES.Sogan);
  await press("Settings");
  await press("Test Fox");
  await press("Not now");
  await page.reload();
  await demo.account.click();
  await expect(demo.dialog).toHaveCSS("background-color", THEMES.Sogan);
  await press("Settings");
  await expect(demo.dialog.getByRole("button", { name: "Sogan" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await press("Midnight");
  await expect(demo.dialog).toHaveCSS("background-color", THEMES.Midnight);
  await press("Back");
  await expect(demo.dialog.getByText("sari.eth")).toBeVisible();
});

test("leaves the page alone, and its colors in the window until the user chooses", async ({
  page,
}) => {
  await demo.open();
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(":root { --jabat-surface: rgb(1, 2, 3); --jabat-accent: rgb(4, 5, 6); }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
  await demo.connectButton.click();
  await expect(demo.dialog).toHaveCSS("background-color", "rgb(1, 2, 3)");
  await press("Settings");
  await press("Rimba");
  await expect(demo.dialog).toHaveCSS("background-color", THEMES.Rimba);
  await expect(page.locator("header > .jabat-button")).toHaveCSS(
    "background-color",
    "rgb(4, 5, 6)",
  );
  await press("Automatic");
  await expect(demo.dialog).toHaveCSS("background-color", "rgb(1, 2, 3)");
});

test("works without a framework too", async ({ page }) => {
  await page.goto("/vanilla/");
  await demo.connectButton.click();
  await press("Settings");
  await press("Senja");
  await expect(demo.dialog).toHaveCSS("background-color", THEMES.Senja);
  await page.reload();
  await demo.connectButton.click();
  await expect(demo.dialog).toHaveCSS("background-color", THEMES.Senja);
});

test.describe("everyone can use", () => {
  // Codes need a sharp screen.
  test.use({ deviceScaleFactor: 2, contextOptions: { reducedMotion: "reduce" } });

  for (const [name, background] of Object.entries(THEMES)) {
    test(`the windows in ${name}`, async ({ page }) => {
      await demo.openWallets();
      await press("Settings");
      await press(name);
      await expect(demo.dialog).toHaveCSS("background-color", background);
      await page.waitForTimeout(300);
      expect(await findBarriers(page), "the themes").toEqual([]);
      await press(/^Phone wallet/);
      const link = await demo.readLink();
      await expect.poll(() => scan(page.locator(".jabat-qr")).catch(() => "")).toBe(link);
      expect(await findBarriers(page), "the wallets").toEqual([]);

      await demo.connect(new BrowserExtension());
      await demo.account.click();
      await expect(demo.dialog.getByText("$4,000.00")).toBeVisible();
      await page.waitForTimeout(300);
      expect(await findBarriers(page), "the account").toEqual([]);
      await press("Receive");
      await expect
        .poll(() => scan(page.locator(".jabat-qr")).catch(() => ""))
        .toMatch(new RegExp(ACCOUNT, "i"));
      await press("Back");
      await press("Send");
      await expect(demo.dialog.getByLabel("Amount")).toBeVisible();
      expect(await findBarriers(page), "the form to send").toEqual([]);
    });
  }
});
