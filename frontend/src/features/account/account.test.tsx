import { describe, it, expect, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../test/utils";

const deleteUser = vi.fn(() => Promise.resolve({}));
vi.mock("../../api/admin", () => ({
  listUsers: () => Promise.resolve([
    { username: "nenciulescu", email: "a@x", enabled: true, role: "admin", incomes: 3, expenses: 9 },
    { username: "ana", email: "ana@x", enabled: false, role: "normal", incomes: 1, expenses: 2 },
  ]),
  updateUserRole: vi.fn(() => Promise.resolve({})),
  deleteUser: (...a: any[]) => (deleteUser as any)(...a),
}));
vi.mock("../../api/fxRates", async orig => ({ ...(await orig<object>()), getFxRates: () => Promise.resolve({ rates: { EUR: { EUR: 1, USD: 1.08, RON: 4.97 }, USD: { EUR: 0.93, USD: 1, RON: 4.6 }, RON: { EUR: 0.2, USD: 0.22, RON: 1 } }, updatedAt: "2026-09-10T00:00:00Z" }) }));
const updateAi = vi.fn((body: object) => Promise.resolve({ configured: true, keyUpdatedAt: "2026-11-16T15:07:18Z", model: "claude-opus-5-5", maxSearches: 15, enabled: true, ...body }));
vi.mock("../../api/portfolioV2", async orig => ({
  ...(await orig<object>()),
  getPv2AiConfig: () => Promise.resolve({ configured: true, keyUpdatedAt: "2026-11-16T15:07:18Z", model: "claude-opus-5-5", maxSearches: 15, enabled: true }),
  updatePv2AiConfig: (body: object) => updateAi(body),
}));
const BACKUP_TABLES = ["Incomes", "Expenses", "PortfolioV2_Runs"];
const backupRunTable = vi.fn((table: string, _folderId: string) => Promise.resolve(
  table === "PortfolioV2_Runs" ? { table, rows: 0, ok: false, error: "Drive unavailable" } : { table, rows: 7, ok: true },
));
let backupDrive: object | undefined = { ok: true, authClientId: "web-id" };
const backupAuthorize = vi.fn((_code: string, _uri: string) => Promise.resolve({ ok: true, folderName: "4TURA_DB_Backups" }));
vi.mock("../../api/adminBackup", () => ({
  backupPreview: () => Promise.resolve({ folderName: "2026-12-28", tables: BACKUP_TABLES.map(name => ({ name, count: 7 })), drive: backupDrive }),
  backupAuthorize: (c: string, u: string) => backupAuthorize(c, u),
  backupPrepare: () => Promise.resolve({ folderId: "f1", folderName: "2026-12-28", folderUrl: "https://drive.google.com/drive/folders/f1" }),
  backupRunTable: (t: string, f: string) => backupRunTable(t, f),
}));
vi.mock("../../api/appSettings", async orig => ({ ...(await orig<object>()), getAppSettings: () => Promise.resolve({ googleLoginEnabled: false, createAccountEnabled: true }) }));

const { default: Settings } = await import("./settings/Settings");
const { leavePage } = await import("./admin/driveAuth");
const { default: Admin } = await import("./admin/Admin");
const { default: Login } = await import("../auth/Login");
const { AppSettingsProvider } = await import("../../context/AppSettingsContext");

describe("Settings", () => {
  it("switches theme immediately and remembers it", () => {
    renderApp(<Settings />, { route: "/settings" });
    fireEvent.click(screen.getByRole("radio", { name: /Dark/ }));
    expect(localStorage.getItem("uiTheme")).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(screen.getByRole("radio", { name: /Dark/ })).toHaveAttribute("aria-checked", "true");
  });

  it("sets the default income-amount visibility under the existing key", () => {
    renderApp(<Settings />, { route: "/settings" });
    fireEvent.click(screen.getByRole("switch", { name: "Show income amounts by default" }));
    expect(localStorage.getItem("incomePrivacy")).toBe("true");
  });
});

describe("Admin", () => {
  it("shows the FX matrix and the users with role and enabled state", async () => {
    renderApp(<Admin />, { route: "/admin" });
    const fx = await screen.findByRole("table", { name: "FX rate matrix" });
    expect(within(fx).getByText("4.97")).toBeInTheDocument();
    expect(await screen.findByText("ana")).toBeInTheDocument();
    expect(screen.getByText("Disabled")).toBeInTheDocument();
  });

  it("deletes a user only after the admin re-enters their password", async () => {
    const verifyPassword = vi.fn(async (p: string) => { if (p !== "right") throw new Error("bad"); return true; });
    renderApp(<Admin />, { route: "/admin", auth: { verifyPassword } });
    fireEvent.click(await screen.findByRole("button", { name: /ana@x/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete User and All Data" }));
    const alert = await screen.findByRole("alertdialog", { name: "Delete ana?" });
    fireEvent.click(within(alert).getByRole("button", { name: "Delete" }));
    expect(await within(alert).findByText("Please enter your password.")).toBeInTheDocument();
    fireEvent.change(within(alert).getByLabelText("Your password"), { target: { value: "wrong" } });
    fireEvent.click(within(alert).getByRole("button", { name: "Delete" }));
    expect(await within(alert).findByText("Wrong password. Please try again.")).toBeInTheDocument();
    expect(deleteUser).not.toHaveBeenCalled();
    fireEvent.change(within(alert).getByLabelText("Your password"), { target: { value: "right" } });
    fireEvent.click(within(alert).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteUser).toHaveBeenCalledWith("ana"));
  });

  it("saves the Portfolio v2 AI model as soon as it is picked", async () => {
    renderApp(<Admin />, { route: "/admin" });
    const picker = await screen.findByRole("radiogroup", { name: "Model" });
    await waitFor(() => expect(within(picker).getByRole("radio", { name: "Opus 5.5" })).toHaveAttribute("aria-checked", "true"));
    fireEvent.click(within(picker).getByRole("radio", { name: "Haiku 5.5" }));
    await waitFor(() => expect(updateAi).toHaveBeenCalledWith({ model: "claude-haiku-5-5" }));
    await waitFor(() => expect(within(picker).getByRole("radio", { name: "Haiku 5.5" })).toHaveAttribute("aria-checked", "true"));
  });

  it("backs up every table from the preview, one at a time, and reports failures per table", async () => {
    renderApp(<Admin />, { route: "/admin" });
    fireEvent.click(await screen.findByRole("button", { name: "Back Up All Tables" }));
    const sheet = await screen.findByRole("dialog", { name: "Back Up All Tables" });
    for (const t of BACKUP_TABLES) expect(await within(sheet).findByText(t)).toBeInTheDocument();
    expect(within(sheet).getByText("2026-12-28")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Back Up Now" }));
    expect(await screen.findByRole("dialog", { name: "Backup completed with errors" })).toBeInTheDocument();
    expect(backupRunTable.mock.calls).toEqual(BACKUP_TABLES.map(t => [t, "f1"]));
    expect(screen.getAllByLabelText("ok")).toHaveLength(2);
    expect(screen.getAllByLabelText("error")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Open in Drive" })).toHaveAttribute("href", "https://drive.google.com/drive/folders/f1");
  });

  it("offers to renew Google Drive access when it expired, and leaves for Google's consent screen", async () => {
    backupDrive = { ok: false, expired: true, message: "Google Drive access has expired or was revoked.", authClientId: "web-id" };
    const go = vi.spyOn(leavePage, "to").mockImplementation(() => {});
    try {
      renderApp(<Admin />, { route: "/admin" });
      fireEvent.click(await screen.findByRole("button", { name: "Back Up All Tables" }));
      const sheet = await screen.findByRole("dialog", { name: "Back Up All Tables" });
      expect(await within(sheet).findByText(/Google Drive access has expired/)).toBeInTheDocument();
      expect(within(sheet).queryByRole("button", { name: "Back Up Now" })).toBeNull();
      fireEvent.click(within(sheet).getByRole("button", { name: "Renew Google Drive Access" }));
      expect(go).toHaveBeenCalledTimes(1);
      const url = new URL(go.mock.calls[0][0]);
      expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
      expect(url.searchParams.get("client_id")).toBe("web-id");
      expect(url.searchParams.get("redirect_uri")).toBe(`${window.location.origin}/drive-auth.html`);
      expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/drive");
      expect(url.searchParams.get("access_type")).toBe("offline");
      expect(url.searchParams.get("prompt")).toBe("consent");
      const pending = JSON.parse(localStorage.getItem("driveAuth.pending")!);
      expect(pending.state).toBe(url.searchParams.get("state"));
      expect(pending.returnTo).toBe("/admin");
    } finally {
      go.mockRestore();
      backupDrive = { ok: true, authClientId: "web-id" };
    }
  });

  it("back from Google: reopens the backup, saves the new access once, then allows backing up", async () => {
    localStorage.setItem("driveAuth.pending", JSON.stringify({ state: "s1", returnTo: "/admin", at: Date.now() }));
    localStorage.setItem("driveAuth.result", JSON.stringify({ code: "the-code", state: "s1", error: null }));
    backupAuthorize.mockClear();
    renderApp(<Admin />, { route: "/admin" });
    const sheet = await screen.findByRole("dialog", { name: "Back Up All Tables" });
    expect(await within(sheet).findByText("Google Drive access renewed (folder 4TURA_DB_Backups).")).toBeInTheDocument();
    expect(await within(sheet).findByRole("button", { name: "Back Up Now" })).toBeInTheDocument();
    expect(backupAuthorize.mock.calls).toEqual([["the-code", `${window.location.origin}/drive-auth.html`]]);
    expect(localStorage.getItem("driveAuth.result")).toBeNull();
  });

  it("ignores an answer from Google that this browser did not ask for", async () => {
    localStorage.setItem("driveAuth.pending", JSON.stringify({ state: "mine", returnTo: "/admin", at: Date.now() }));
    localStorage.setItem("driveAuth.result", JSON.stringify({ code: "x", state: "other", error: null }));
    backupAuthorize.mockClear();
    renderApp(<Admin />, { route: "/admin" });
    const sheet = await screen.findByRole("dialog", { name: "Back Up All Tables" });
    expect(await within(sheet).findByText(/did not match a renewal started here/)).toBeInTheDocument();
    expect(backupAuthorize).not.toHaveBeenCalled();
  });

  it("does not let the admin change their own role", async () => {
    renderApp(<Admin />, { route: "/admin" });
    fireEvent.click(await screen.findByRole("button", { name: /a@x · 3 incomes/ }));
    expect(await screen.findByRole("switch", { name: "Admin role" })).toBeDisabled();
  });
});

describe("Login", () => {
  it("hides Google sign-in when switched off and checks the password confirmation on sign-up", async () => {
    const signUp = vi.fn(async () => ({}));
    renderApp(<AppSettingsProvider><Login /></AppSettingsProvider>, { auth: { user: null, signUp } });
    await waitFor(() => expect(screen.queryByText("or")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Create one" }));
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "b" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Account" }));
    expect(await screen.findByText("Passwords do not match.")).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();
  });

  it("shows and hides the password", () => {
    renderApp(<AppSettingsProvider><Login /></AppSettingsProvider>, { auth: { user: null } });
    const field = screen.getByLabelText("Password");
    expect(field).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(field).toHaveAttribute("type", "text");
  });
});
