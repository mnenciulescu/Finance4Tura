import { describe, it, expect, beforeEach, vi } from "vitest";
import { takeDriveAuthResult, clearDriveAuth, driveAuthUrl, onceForCode } from "../features/account/admin/driveAuth";

const put = (pending: object | null, result: object | null) => {
  localStorage.clear();
  if (pending) localStorage.setItem("driveAuth.pending", JSON.stringify(pending));
  if (result) localStorage.setItem("driveAuth.result", JSON.stringify(result));
};

describe("backup Drive renewal", () => {
  beforeEach(() => localStorage.clear());

  it("no answer → nothing to resume", () => {
    expect(takeDriveAuthResult()).toBeNull();
  });

  it("a matching answer gives the code; reading twice is safe until cleared", () => {
    put({ state: "s", at: 1000 }, { code: "c", state: "s", error: null });
    expect(takeDriveAuthResult(2000)).toEqual({ code: "c", error: null });
    expect(takeDriveAuthResult(2000)).toEqual({ code: "c", error: null });
    clearDriveAuth();
    expect(takeDriveAuthResult(2000)).toBeNull();
  });

  it("rejects an answer older than 10 minutes or with another state", () => {
    put({ state: "s", at: 0 }, { code: "c", state: "s", error: null });
    expect(takeDriveAuthResult(10 * 60_000 + 1)!.code).toBeNull();
    put({ state: "s", at: 0 }, { code: "c", state: "x", error: null });
    expect(takeDriveAuthResult(1)!.code).toBeNull();
    put(null, { code: "c", state: "s", error: null });
    expect(takeDriveAuthResult(1)!.code).toBeNull();
  });

  it("explains a refusal and a missing code", () => {
    put({ state: "s", at: 0 }, { code: null, state: "s", error: "access_denied" });
    expect(takeDriveAuthResult(1)).toEqual({ code: null, error: "Google Drive access was not allowed." });
    put({ state: "s", at: 0 }, { code: null, state: "s", error: null });
    expect(takeDriveAuthResult(1)!.error).toMatch(/no code/);
  });

  it("asks Google for an offline Drive grant back to /drive-auth.html", () => {
    const url = new URL(driveAuthUrl("id", "st"));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "id", state: "st", response_type: "code", access_type: "offline", prompt: "consent",
      scope: "https://www.googleapis.com/auth/drive", redirect_uri: `${window.location.origin}/drive-auth.html`,
    });
  });

  it("sends a code to the server only once", async () => {
    const fn = vi.fn(() => Promise.resolve(1));
    await Promise.all([onceForCode("k", fn), onceForCode("k", fn)]);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
