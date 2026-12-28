/**
 * Renewing the backup's Google Drive access from the app (the Google OAuth app
 * stays in Testing mode, so its refresh token lasts 7 days).
 *
 * The page goes to Google's consent screen; Google sends the answer to
 * `/drive-auth.html` (public/), which stores it and comes back here. The
 * Admin screen then hands the code to `POST /admin/backup/authorize`.
 */

const PENDING = "driveAuth.pending";
const RESULT = "driveAuth.result";
const MAX_AGE_MS = 10 * 60_000;
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";

/** Page navigation (stubbed in tests: jsdom cannot leave the page). */
export const leavePage = { to: (url: string) => window.location.assign(url) };

export const driveRedirectUri = () => `${window.location.origin}/drive-auth.html`;

export interface DriveAuthResult { code: string | null; error: string | null }

const read = (key: string) => {
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
};
const drop = (...k: string[]) => { try { k.forEach(x => localStorage.removeItem(x)); } catch { /* storage blocked */ } };

/** The Google consent URL; offline + consent so Google always returns a refresh token. */
export function driveAuthUrl(clientId: string, state: string) {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: driveRedirectUri(),
    response_type: "code",
    scope: DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  }).toString();
  return url.toString();
}

/** Leaves for Google's consent screen; returns false if storage is blocked. */
export function startDriveAuth(clientId: string, returnTo = window.location.pathname + window.location.search) {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
  try {
    localStorage.setItem(PENDING, JSON.stringify({ state, returnTo, at: Date.now() }));
    localStorage.removeItem(RESULT);
  } catch {
    return false;
  }
  leavePage.to(driveAuthUrl(clientId, state));
  return true;
}

/**
 * Google's answer, if it belongs to a renewal this browser started in the
 * last 10 minutes (the state must match). Only reads; `clearDriveAuth()` once
 * it is used (reading twice is safe, e.g. StrictMode's double initializer).
 */
export function takeDriveAuthResult(now = Date.now()): DriveAuthResult | null {
  const result = read(RESULT);
  return result ? check(read(PENDING), result, now) : null;
}

export const clearDriveAuth = () => drop(PENDING, RESULT);

function check(pending: any, result: any, now: number): DriveAuthResult {
  if (!pending || pending.state !== result.state || now - pending.at > MAX_AGE_MS) {
    return { code: null, error: "The answer from Google did not match a renewal started here. Try again." };
  }
  if (result.error) return { code: null, error: result.error === "access_denied" ? "Google Drive access was not allowed." : `Google returned: ${result.error}` };
  return { code: result.code, error: result.code ? null : "Google returned no code. Try again." };
}

const inflight = new Map<string, Promise<unknown>>();

/** Runs `fn` once per code: Google's codes work only once (and StrictMode runs effects twice). */
export function onceForCode<T>(code: string, fn: () => Promise<T>): Promise<T> {
  if (!inflight.has(code)) inflight.set(code, fn());
  return inflight.get(code) as Promise<T>;
}
