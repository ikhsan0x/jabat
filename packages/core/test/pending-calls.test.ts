import { describe, expect, it } from "vitest";
import { PendingCalls } from "../src/pending-calls.ts";

const never = () => new Promise<never>(() => {});

describe("PendingCalls", () => {
  it("passes on results and failures", async () => {
    const calls = new PendingCalls();
    await expect(calls.run(async () => "done", 1_000)).resolves.toBe("done");
    await expect(calls.run(() => Promise.reject(new Error("no")), 1_000)).rejects.toThrow("no");
    const throwAtOnce = () => {
      throw new Error("at once");
    };
    await expect(calls.run(throwAtOnce, 1_000)).rejects.toThrow("at once");
  });

  it("gives up after a while", async () => {
    await expect(new PendingCalls().run(never, 5)).rejects.toMatchObject({ code: "timeout" });
  });

  it("ends every call that is waiting", async () => {
    const calls = new PendingCalls();
    const waiting = [calls.run(never, 60_000), calls.run(never, 60_000)];
    calls.abandon(new Error("over"));
    for (const call of waiting) await expect(call).rejects.toThrow("over");
  });
});
