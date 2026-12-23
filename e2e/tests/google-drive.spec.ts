import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { GOOGLE_URL } from "../ports.ts";
import { serveSite } from "../serve-site.ts";
import { addressOf, FingerprintReader } from "../support/fingerprint.ts";
import { GoogleAccount } from "../support/google.ts";
import { expect, test } from "../support/test.ts";

const openWith = (page: Page): Promise<void> =>
  page.getByRole("button", { name: "Continue with Google Drive" }).click();

const createWithGoogle = async (page: Page): Promise<string> => {
  await openWith(page);
  await page.getByRole("button", { name: "Create with fingerprint" }).click();
  await expect(page.getByText("In Google Drive")).toBeVisible();
  return addressOf(page);
};

/** Returns the backup, which has to be the only one. */
const readBackup = (google: GoogleAccount): { passkeys: { rpId: string }[] } => {
  expect(google.files.size).toBe(1);
  return JSON.parse([...google.files.values()][0]?.content ?? "{}");
};

test("keeps an encrypted backup in Google Drive", async ({ page, context }) => {
  const google = new GoogleAccount();
  await google.answerFor(context);
  await FingerprintReader.addTo(page);
  await page.goto(`${GOOGLE_URL}/passkey`);
  const address = await createWithGoogle(page);
  expect(google.redirects).toEqual([`${GOOGLE_URL}/passkey`]);
  expect(context.pages(), "the window of Google closed itself").toHaveLength(1);
  readBackup(google);

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await openWith(page);
  await page.getByRole("button", { name: "Open with fingerprint" }).click();
  await expect(page.locator("code.address")).toHaveText(address);
});

test.describe("when the wallet moves to another domain", () => {
  let server: Server;
  /** Whether the old domain says that its passkeys may be used on the new one. */
  let isListed = true;

  test.beforeAll(async () => {
    const folder = mkdtempSync(join(tmpdir(), "jabat-"));
    const [key, certificate] = [join(folder, "key.pem"), join(folder, "certificate.pem")];
    // Browsers look at the old domain only with HTTPS, so this takes a certificate.
    const request = "req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2";
    const names = "subjectAltName=DNS:old.test,DNS:new.test";
    execFileSync(
      "openssl",
      [...request.split(" "), "-subj", "/CN=old.test", "-addext", names, "-keyout", key].concat([
        "-out",
        certificate,
      ]),
      { stdio: "pipe" },
    );
    const site = serveSite(join(import.meta.dirname, "../.google"), "new.test");
    server = createServer(
      { key: readFileSync(key), cert: readFileSync(certificate) },
      (request, response) => {
        const isQuestion = request.url === "/.well-known/webauthn";
        if (!isQuestion) return site(request, response);
        if (request.headers.host !== "old.test" || !isListed) return response.writeHead(404).end();
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ origins: ["https://new.test"] }));
      },
    );
    rmSync(folder, { recursive: true });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });

  test.afterAll(() => {
    server.close();
  });

  // The browser has to find the domains, and that is decided when it starts.
  const moved = test.extend<{ movedPage: Page }>({
    movedPage: async ({ playwright, networks }, use) => {
      const { port } = server.address() as AddressInfo;
      const rules = ["old.test", "new.test"].map((name) => `MAP ${name} 127.0.0.1:${port}`);
      const browser = await playwright.chromium.launch({
        args: [`--host-resolver-rules=${rules.join(", ")}`, "--ignore-certificate-errors"],
        // Nothing else can be reached, because there is no such proxy.
        proxy: { server: "http://127.0.0.1:9", bypass: "*.test" },
      });
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      await networks.answerFor(context);
      await use(await context.newPage());
      await browser.close();
    },
  });

  moved("opens it with the passkey of the old one", async ({ movedPage: page }) => {
    isListed = true;
    const google = new GoogleAccount();
    await google.answerFor(page.context());
    await FingerprintReader.addTo(page);
    await page.goto("https://old.test/passkey");
    const address = await createWithGoogle(page);
    const vault = await page.evaluate(() => {
      const record = JSON.parse(localStorage.getItem("jabat-passkey-wallet") ?? "{}");
      return JSON.stringify(record.vault);
    });

    await page.goto("https://new.test/passkey");
    await openWith(page);
    await page.getByRole("button", { name: "Open with fingerprint" }).click();
    await expect(page.getByRole("heading", { name: "This wallet has moved" })).toBeVisible();
    await page.getByRole("button", { name: "Add a passkey" }).click();
    await expect(page.getByText("In Google Drive")).toBeVisible();
    expect(await addressOf(page)).toBe(address);
    const domains = readBackup(google).passkeys.map(({ rpId }) => rpId);
    expect(domains).toEqual(["old.test", "new.test"]);

    await test.step("works after the old domain is gone", async () => {
      isListed = false;
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await openWith(page);
      await page.getByRole("button", { name: "Open with fingerprint" }).click();
      await expect(page.locator("code.address")).toHaveText(address);
    });

    await test.step("explains it if the old domain does not know the new one", async () => {
      await page.evaluate(() => localStorage.clear());
      await page.goto("about:blank");
      const link = Buffer.from(vault).toString("base64url");
      await page.goto(`https://new.test/passkey#vault=${link}`);
      await page.getByRole("button", { name: "Open with fingerprint" }).click();
      await expect(page.getByText(/belongs to another address/)).toBeVisible();
    });
  });
});
