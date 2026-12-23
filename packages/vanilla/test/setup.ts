import { afterAll } from "vitest";

// Preact runs effects a moment after drawing. The page has to be there until the last of them.
afterAll(() => new Promise((resolve) => setTimeout(resolve, 100)));
