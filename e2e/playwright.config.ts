import { defineConfig, devices } from "@playwright/test";
import { GOOGLE_PORT, SITE_URL } from "./ports.ts";

const isCi = Boolean(process.env.CI);

/** Without the browser that the device comes with, because everything runs in Chromium. */
const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];

/** Everything that people do on any screen. The other tests are about one kind of it. */
const everywhere = /@everywhere/;

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  forbidOnly: isCi,
  retries: isCi ? 1 : 0,
  reporter: isCi ? [["github"], ["list"], ["html", { open: "never" }]] : "list",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: SITE_URL,
    browserName: "chromium",
    actionTimeout: 10_000,
    trace: "on-first-retry",
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1200, height: 820 } } },
    { name: "phone", grep: everywhere, use: phone },
    { name: "small", grep: everywhere, use: { viewport: { width: 320, height: 568 } } },
  ],
  webServer: {
    command: "node server.ts",
    // The last one to be ready.
    url: `http://localhost:${GOOGLE_PORT}/demo`,
    timeout: 20_000,
    reuseExistingServer: !isCi,
  },
});
