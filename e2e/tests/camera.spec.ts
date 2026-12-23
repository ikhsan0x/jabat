import { writeFileSync } from "node:fs";
import { PNG } from "pngjs";
import { Demo } from "../support/demo.ts";
import { useLocalRelay } from "../support/relay.ts";
import { expect, test } from "../support/test.ts";

const [WIDTH, HEIGHT, CODE] = [1280, 720, 380];

/** Turns a picture of a QR code into what a camera would see, on a gray wall. */
function film(picture: Buffer): Buffer {
  const { width, data } = PNG.sync.read(picture);
  const light = Buffer.alloc(WIDTH * HEIGHT, 120);
  const color = Buffer.alloc((WIDTH * HEIGHT) / 2, 128);
  const [left, top] = [(WIDTH - CODE) / 2, (HEIGHT - CODE) / 2];
  for (let y = 0; y < CODE; y++) {
    for (let x = 0; x < CODE; x++) {
      const scale = width / CODE;
      const point = 4 * (Math.floor(y * scale) * width + Math.floor(x * scale));
      light[(y + top) * WIDTH + x + left] = 16 + Math.round(((data[point] ?? 0) * 219) / 255);
    }
  }
  const header = Buffer.from(`YUV4MPEG2 W${WIDTH} H${HEIGHT} F10:1 Ip A1:1 C420jpeg\n`);
  const frame = Buffer.concat([Buffer.from("FRAME\n"), light, color]);
  return Buffer.concat([header, frame, frame, frame]);
}

test("connects a phone that scans the code with its camera", async ({
  page,
  context,
  playwright,
  baseURL,
}, testInfo) => {
  const demo = new Demo(page);
  await demo.openWallets();
  await demo.readLink();
  await page.waitForTimeout(400);
  const video = testInfo.outputPath("camera.y4m");
  writeFileSync(video, film(await page.locator(".jabat-qr").screenshot()));

  // The camera is chosen when a browser starts, so the phone is one of its own.
  const phone = await playwright.chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-video-capture=${video}`,
    ],
  });
  const phoneContext = await phone.newContext({ permissions: ["camera"] });
  await useLocalRelay(phoneContext);
  const wallet = await phoneContext.newPage();
  await wallet.goto(`${baseURL}/wallet`);
  await wallet.getByRole("button", { name: "Scan code" }).click();
  await expect(wallet.getByText("Connect to Jabat demo?")).toBeVisible();
  await wallet.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(demo.account).toBeVisible();
  expect(context.pages()).toHaveLength(1);
  await phone.close();
});

test("explains it if there is no camera", async ({ page }) => {
  await page.goto("/wallet");
  await page.getByRole("button", { name: "Scan code" }).click();
  await expect(page.getByText("The camera is not available")).toBeVisible();
});
