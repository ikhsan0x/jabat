import type { Locator } from "@playwright/test";
import { devices } from "@playwright/test";
import { PNG } from "pngjs";
import decodeQrCode from "qr/decode.js";

/** For tests about phones only. The browser is always Chromium. */
const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];

export { phone };

/** Reads a QR code from the screen, like the camera of a phone. */
export async function scan(element: Locator): Promise<string> {
  // Codes with round corners need more than one pixel for each point of the screen.
  const { width, height, data } = PNG.sync.read(await element.screenshot());
  return decodeQrCode({ width, height, data });
}

/** Whether all of the element is on the screen. */
export async function isOnScreen(element: Locator): Promise<boolean> {
  return element.evaluate((node) => {
    const { top, right, bottom, left } = node.getBoundingClientRect();
    return top >= 0 && left >= 0 && right <= innerWidth + 1 && bottom <= innerHeight + 1;
  });
}
