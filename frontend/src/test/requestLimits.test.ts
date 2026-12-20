import { describe, expect, it } from "vitest";
import client, { MAX_IN_FLIGHT } from "../api/client";
import { retryDelay, shouldRetry } from "../app/queryClient";

describe("API request limits", () => {
  it("runs at most MAX_IN_FLIGHT calls at once and releases slots on success and failure", async () => {
    let active = 0, peak = 0, n = 0;
    const adapter = async (config: any) => {
      active++; peak = Math.max(peak, active);
      await new Promise(r => setTimeout(r, 5));
      active--;
      const i = n++;
      if (i % 3 === 0) return Promise.reject(Object.assign(new Error("boom"), { config, response: { status: 500 } }));
      return { data: i, status: 200, statusText: "OK", headers: {}, config };
    };
    const calls = Array.from({ length: 15 }, () => client.get("/x", { adapter }).then(() => "ok", () => "err"));
    const results = await Promise.all(calls);
    expect(results).toHaveLength(15);
    expect(results).toContain("err");
    expect(peak).toBe(MAX_IN_FLIGHT);
    // Every slot came back: a further batch still runs.
    await expect(client.get("/x", { adapter: async (config: any) => ({ data: 1, status: 200, statusText: "OK", headers: {}, config }) })).resolves.toBeTruthy();
  });

  it("retries throttling, server errors and lost connections, not other 4xx", () => {
    expect(shouldRetry(0, { response: { status: 429 } })).toBe(true);
    expect(shouldRetry(0, { response: { status: 502 } })).toBe(true);
    expect(shouldRetry(0, new Error("Network Error"))).toBe(true);
    expect(shouldRetry(0, { response: { status: 400 } })).toBe(false);
    expect(shouldRetry(0, { response: { status: 404 } })).toBe(false);
    expect(shouldRetry(3, { response: { status: 500 } })).toBe(false);
    expect(retryDelay(0)).toBeGreaterThanOrEqual(1000);
    expect(retryDelay(10)).toBeLessThanOrEqual(8400);
  });
});
