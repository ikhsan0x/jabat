import type { Page } from "@playwright/test";
import { legalPages, pages, sections } from "../../website/pages.ts";
import { PUBLIC_RELAY_URL } from "../ports.ts";
import { phone, scan } from "../support/screen.ts";
import { expect, test } from "../support/test.ts";

const PUBLIC_URL = "https://jabat.kevincode.space";

const scrollTo = (page: Page, top: number): Promise<void> =>
  page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), top);

/** Scrolls through the whole page like a reader, so that everything has been in view. */
const readThrough = async (page: Page, pauseMs = 60): Promise<void> => {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  const step = (page.viewportSize()?.height ?? 600) * 0.4;
  for (let top = 0; top < height; top += step) {
    await scrollTo(page, top);
    await page.waitForTimeout(pauseMs);
  }
};

/** Loads an address from within the page, because only browsers know where `jabat.localhost` is. */
const load = (page: Page, address: string) =>
  page.evaluate(async (url) => {
    const response = await fetch(url);
    const policy = response.headers.get("content-security-policy") ?? "";
    return { status: response.status, policy, text: await response.text() };
  }, address);

test("has no address that leads nowhere", async ({ page }) => {
  const links = new Set<string>();
  const files = ["/social.png", "/mark.svg", "/icon-512.png", "/app.svg", "/wallet.svg"];
  for (const path of ["/", ...pages.map((one) => one.path), "/demo", "/vanilla/"]) {
    await page.goto(path);
    const found = await page.locator("a[href]").evaluateAll((all) => all.map((a) => `${a}`));
    for (const link of found) links.add(link.replace(PUBLIC_URL, new URL(page.url()).origin));
  }
  const own = [...links].filter((link) => link.startsWith(new URL(page.url()).origin));
  expect(own.length).toBeGreaterThan(20);
  for (const link of [...own, ...files]) {
    const [address = "", hash] = link.split("#");
    const { status, text } = await load(page, address);
    expect(status, link).toBe(200);
    if (hash) expect(text, link).toContain(`id="${hash}"`);
  }
});

test("allows its pages nothing that they do not need", async ({ page }) => {
  await page.goto("/");
  for (const path of ["/", "/demo", "/passkey", "/docs/react", "/privacy"]) {
    const { policy } = await load(page, path);
    expect(policy, path).toContain("default-src 'self'");
    expect(policy, path).toContain(PUBLIC_RELAY_URL);
    expect(policy, path).toContain("frame-ancestors 'none'");
    expect(policy, path).not.toContain("unsafe");
  }
});

test("is as wide as the screen", { tag: "@everywhere" }, async ({ page }) => {
  const paths = ["/", "/demo", "/wallet", "/passkey", "/vanilla/", "/docs/", "/docs/protocol"];
  for (const path of [...paths, ...legalPages.map((one) => one.path)]) {
    await page.goto(path);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width, path).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  }
});

test.describe("the button to the top", () => {
  for (const path of ["/", "/privacy", "/docs/protocol"]) {
    test(`leads up on ${path}`, { tag: "@everywhere" }, async ({ page }) => {
      await page.goto(path);
      const button = page.getByRole("link", { name: "Back to top" });
      await expect(button).toBeHidden();
      await scrollTo(page, 1_500);
      await expect(button).toBeVisible();
      await page.waitForTimeout(300);
      const box = await button.boundingBox();
      const { width = 0, height = 0 } = page.viewportSize() ?? {};
      expect(width - (box?.x ?? 0) - (box?.width ?? 0)).toBeLessThanOrEqual(24);
      expect(height - (box?.y ?? 0) - (box?.height ?? 0)).toBeLessThanOrEqual(24);
      await button.click();
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
      await expect(button).toBeHidden();
      // The next press of the tab key goes on from there.
      await page.keyboard.press("Tab");
      await expect(page.getByRole("link", { name: "Jabat", exact: true }).first()).toBeFocused();
    });
  }

  test("shows how much has been read", async ({ page }) => {
    await page.goto("/");
    const readShare = (): Promise<number> =>
      page
        .locator(".to-top")
        .evaluate((node) => Number((node as HTMLElement).style.getPropertyValue("--read")));
    expect(await readShare()).toBe(0);
    await scrollTo(page, 1_000_000);
    await expect.poll(readShare).toBeGreaterThan(0.99);
  });
});

test.describe("the front page", () => {
  test("seals what visitors type, and opens it again", { tag: "@everywhere" }, async ({ page }) => {
    await page.goto("/");
    const input = page.getByLabel("The app sends");
    const cipher = page.locator(".cipher");
    const output = page.locator(".lane output");
    const example = await cipher.innerText();
    await input.scrollIntoViewIfNeeded();
    // It types a message by itself.
    await expect(cipher).not.toHaveText(example);
    await expect(input).toHaveValue("Please sign: Hello from Jabat");
    await expect(output).toHaveText("Please sign: Hello from Jabat");

    const message = "Terima kasih 🤝 <b>x</b>";
    await input.fill(message);
    await expect(output).toHaveText(message);
    const first = await cipher.innerText();
    expect(first).toMatch(/^[0-9a-f]+$/);
    expect(first).not.toContain(Buffer.from("Terima").toString("hex"));
    await input.fill("");
    await expect(output).toBeEmpty();
    await input.fill(message);
    await expect(output).toHaveText(message);
    const second = await cipher.innerText();
    expect(second, "the same words look different").not.toBe(first);
    expect(second).toHaveLength(first.length);
  });

  test("does not type over what the visitor types", async ({ page }) => {
    await page.goto("/");
    const input = page.getByLabel("The app sends");
    await input.scrollIntoViewIfNeeded();
    // It has begun, and is not done.
    await expect.poll(async () => (await input.inputValue()).length).toBeLessThan(20);
    await input.click();
    await expect(input).toHaveValue("Please sign: Hello from Jabat");
    await input.pressSequentially("!!");
    await expect(input).toHaveValue(/!!/);
    await page.waitForTimeout(1_500);
    await expect(input).toHaveValue(/!!/);
  });

  test("follows the steps up and down", { tag: "@everywhere" }, async ({ page }) => {
    await page.goto("/");
    const stage = page.locator(".flow-stage");
    await expect(stage).toHaveAttribute("data-step", "1");
    for (const step of ["1", "2", "3", "2", "1"]) {
      const top = await page.locator(`.flow-steps li[data-step="${step}"]`).evaluate((node) => {
        const { top, height } = node.getBoundingClientRect();
        return top + window.scrollY + height / 2 - window.innerHeight * 0.62;
      });
      await scrollTo(page, top);
      await expect(stage).toHaveAttribute("data-step", step);
    }
  });

  test("has a code in its drawing that leads to the demo", async ({ page }) => {
    await page.goto("/");
    await page.locator(".flow h2").scrollIntoViewIfNeeded();
    const code = page.locator(".stage .qr");
    await expect.poll(() => scan(code).catch(() => "")).toBe(`${PUBLIC_URL}/demo`);
  });

  test("shows its examples as tabs", { tag: "@everywhere" }, async ({ page }) => {
    await page.goto("/");
    const tab = (name: string) => page.getByRole("tab", { name });
    await tab("wagmi").click();
    await expect(page.getByRole("tabpanel")).toHaveCount(1);
    await expect(page.getByRole("tabpanel", { name: "wagmi" })).toContainText("@jabat/wagmi");
    await page.keyboard.press("ArrowRight");
    await expect(tab("Wallets")).toBeFocused();
    await expect(tab("Wallets")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowRight");
    await expect(tab("React")).toBeFocused();
    await page.keyboard.press("End");
    await expect(tab("Wallets")).toBeFocused();
  });

  test("copies the command", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await page.getByRole("button", { name: "Copy", exact: true }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toBe("npm install @jabat/react");
  });

  test("plays every drawing once, and then rests", async ({ page }) => {
    await page.goto("/");
    await readThrough(page);
    await expect(page.locator('[data-scene="wait"]')).toHaveCount(0);
    /** What moves by itself, and not with the scroll position. */
    const countMoving = (): Promise<number> =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter(
              ({ playState, timeline }) =>
                playState === "running" && timeline === document.timeline,
            ).length,
      );
    await expect.poll(countMoving, { timeout: 15_000 }).toBe(0);
  });

  test("does not move for those who want less motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await readThrough(page, 20);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    await expect(page.locator(".row.sent")).toContainText("Confirmed");
    await expect(page.locator(".row.sent")).toHaveCSS("opacity", "1");
  });
});

test.describe("without scripts", () => {
  test.use({ javaScriptEnabled: false });

  test("still has everything on the front page", async ({ page }) => {
    await page.goto("/");
    for (const heading of await page.getByRole("heading").all())
      await expect(heading).toBeVisible();
    await expect(page.locator(".panel pre")).toHaveCount(4);
    for (const example of await page.locator(".panel pre").all())
      await expect(example).toBeVisible();
    await expect(page.locator(".cipher")).toHaveText(/^[0-9a-f]{100,}$/);
    await expect(page.locator("[data-copy]"), "no button that does nothing").toBeHidden();
    await page.getByRole("link", { name: "Back to top" }).click();
    expect(new URL(page.url()).hash).toBe("#top");
  });
});

test.describe("the documentation on a phone", () => {
  test.use(phone);

  test("has a menu with all pages", async ({ page }) => {
    await page.goto("/docs/");
    const menu = page.locator("details.menu");
    await menu.locator("summary").tap();
    await expect(menu.getByRole("link")).toHaveCount(sections.flatMap((one) => one.pages).length);
    await menu.getByRole("link", { name: "Protocol" }).tap();
    await expect(page).toHaveURL(/\/docs\/protocol$/);
  });
});
