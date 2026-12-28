/**
 * renew-drive-backup-token.mjs
 * Renews the Google Drive refresh token used by Admin → Back Up All Tables.
 *
 * 1. Reads the OAuth client (client_id, client_secret) from SSM
 *    /finance4tura/gdrive-oauth2 (or takes new ones from the environment).
 * 2. Opens Google's sign-in in your browser; sign in with the Google account
 *    that owns the 4TURA_DB_Backups folder and allow Drive access.
 * 3. Catches the answer on http://127.0.0.1:<port>, exchanges it for a
 *    refresh token, checks that the token can see the backup folder, and only
 *    then saves { client_id, client_secret, refresh_token } back to SSM.
 * Nothing secret is printed.
 *
 * Usage (from the repo root, with AWS credentials for eu-central-1):
 *   node scripts/renew-drive-backup-token.mjs
 *   GDRIVE_CLIENT_ID=… GDRIVE_CLIENT_SECRET=… node scripts/renew-drive-backup-token.mjs   # new OAuth client
 *   node scripts/renew-drive-backup-token.mjs --web-client ~/Downloads/client_secret_….json
 *     stores the "Web application" client that the backup screen in the app
 *     uses to renew access itself (Renew Google Drive Access); no sign-in.
 *
 * The stored parameter: client_id / client_secret / refresh_token (the pair
 * in use), desktop_client_id / desktop_client_secret (this script's client)
 * and web_client_id / web_client_secret (the app's).
 *
 * The OAuth client must accept a loopback redirect: a "Desktop app" client
 * does so on any port; a "Web application" client needs
 * http://127.0.0.1:8085/ in its Authorized redirect URIs (PORT=… to change).
 *
 * Refresh tokens of an OAuth app whose consent screen is in "Testing" status
 * expire after 7 days. The app stays in Testing (owner's choice): renew from
 * the backup screen (Renew Google Drive Access) or with this script.
 */

import http from "node:http";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../backend/package.json", import.meta.url));
const { SSMClient, GetParameterCommand, PutParameterCommand } = require("@aws-sdk/client-ssm");

const PARAM = "/finance4tura/gdrive-oauth2";
const PORT = Number(process.env.PORT || 8085);
const REDIRECT = `http://127.0.0.1:${PORT}/`;
// Full Drive access: the backup writes into a folder the app did not create
// (drive.file could not see it).
const SCOPE = "https://www.googleapis.com/auth/drive";
const ssm = new SSMClient({ region: "eu-central-1" });

const template = readFileSync(new URL("../backend/template.yaml", import.meta.url), "utf8");
const FOLDER_ID = template.match(/GDRIVE_BACKUP_FOLDER_ID:\s*"([^"]+)"/)?.[1];
if (!FOLDER_ID) throw new Error("GDRIVE_BACKUP_FOLDER_ID not found in backend/template.yaml");

async function stored() {
  const res = await ssm.send(new GetParameterCommand({ Name: PARAM, WithDecryption: true }));
  return JSON.parse(res.Parameter.Value);
}

/** The desktop (loopback) client: from the environment, else the stored one. */
function desktopClient(creds) {
  if (process.env.GDRIVE_CLIENT_ID && process.env.GDRIVE_CLIENT_SECRET) {
    return { client_id: process.env.GDRIVE_CLIENT_ID, client_secret: process.env.GDRIVE_CLIENT_SECRET };
  }
  const client_id = creds.desktop_client_id ?? creds.client_id;
  const client_secret = creds.desktop_client_secret ?? creds.client_secret;
  if (!client_id || !client_secret) throw new Error(`${PARAM} has no client_id / client_secret`);
  return { client_id, client_secret };
}

/** --web-client <file>: store the app's web client; the token in use is kept. */
async function storeWebClient(file) {
  const json = JSON.parse(readFileSync(file, "utf8"));
  const web = json.web;
  if (!web?.client_id || !web?.client_secret) throw new Error(`${file} is not a "Web application" client (no "web" section).`);
  if (!web.redirect_uris?.some(u => u.endsWith("/drive-auth.html"))) {
    console.warn("Warning: none of its redirect URIs ends in /drive-auth.html; add https://d34ylrmixnmvem.cloudfront.net/drive-auth.html in Google Cloud Console.");
  }
  const creds = await stored();
  const next = {
    ...creds,
    desktop_client_id: creds.desktop_client_id ?? creds.client_id,
    desktop_client_secret: creds.desktop_client_secret ?? creds.client_secret,
    web_client_id: web.client_id,
    web_client_secret: web.client_secret,
  };
  await ssm.send(new PutParameterCommand({ Name: PARAM, Type: "SecureString", Overwrite: true, Value: JSON.stringify(next) }));
  console.log(`Stored the web client in ${PARAM}. The backup screen can now renew Google Drive access itself.`);
}

/** Waits for Google's redirect and returns the authorization code. */
function waitForCode(state) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, REDIRECT);
      if (url.pathname !== "/") { res.writeHead(404).end(); return; }
      const finish = (ok, text) => {
        res.writeHead(ok ? 200 : 400, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><meta charset="utf-8"><title>4TURA backup</title><p style="font:16px system-ui;margin:2rem">${text}</p>`);
        server.close();
      };
      if (url.searchParams.get("state") !== state) { finish(false, "Unexpected answer (state mismatch). Run the script again."); reject(new Error("state mismatch")); return; }
      const error = url.searchParams.get("error");
      if (error) { finish(false, `Google returned: ${error}. You can close this tab.`); reject(new Error(`Google returned: ${error}`)); return; }
      finish(true, "Done — you can close this tab and go back to the terminal.");
      resolve(url.searchParams.get("code"));
    });
    server.on("error", reject);
    server.listen(PORT, "127.0.0.1");
    setTimeout(() => { server.close(); reject(new Error("No answer from Google within 5 minutes")); }, 5 * 60_000).unref();
  });
}

async function main() {
  const webFlag = process.argv.indexOf("--web-client");
  if (webFlag !== -1) {
    if (!process.argv[webFlag + 1]) throw new Error("--web-client needs the downloaded client JSON file");
    return storeWebClient(process.argv[webFlag + 1]);
  }
  const creds = await stored().catch(() => ({}));
  const { client_id, client_secret } = desktopClient(creds);
  const state = randomBytes(16).toString("hex");
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.search = new URLSearchParams({
    client_id, redirect_uri: REDIRECT, response_type: "code", scope: SCOPE,
    access_type: "offline", prompt: "consent", state,
  }).toString();

  const codePromise = waitForCode(state);
  console.log("Opening Google sign-in in your browser. If it does not open, paste this URL:\n");
  console.log(auth.toString() + "\n");
  execFile(process.platform === "darwin" ? "open" : "xdg-open", [auth.toString()], () => {});
  const code = await codePromise;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id, client_secret, redirect_uri: REDIRECT, grant_type: "authorization_code" }),
  });
  const tokens = await tokenRes.json();
  if (!tokenRes.ok) throw new Error(`Token exchange failed: ${tokens.error} ${tokens.error_description ?? ""}`);
  if (!tokens.refresh_token) throw new Error("Google returned no refresh token. Remove the app's access at https://myaccount.google.com/permissions and run again.");

  // Check before saving: the token must see the backup folder.
  const folderRes = await fetch(`https://www.googleapis.com/drive/v3/files/${FOLDER_ID}?fields=id,name&supportsAllDrives=true`, {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!folderRes.ok) throw new Error(`Signed in, but this account cannot open the backup folder (${folderRes.status}). Sign in with the account that owns it. SSM was not changed.`);
  const folder = await folderRes.json();

  await ssm.send(new PutParameterCommand({
    Name: PARAM, Type: "SecureString", Overwrite: true,
    Value: JSON.stringify({
      ...creds,
      desktop_client_id: client_id, desktop_client_secret: client_secret,
      client_id, client_secret, refresh_token: tokens.refresh_token,
    }),
  }));
  console.log(`Saved a new refresh token to ${PARAM}. It can open the backup folder "${folder.name}".`);
  console.log("Now run Admin → Back Up All Tables.");
}

main().catch(e => { console.error(`\n${e.message}`); process.exit(1); });
