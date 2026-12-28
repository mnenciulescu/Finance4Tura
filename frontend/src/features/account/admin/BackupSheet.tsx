import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Button, Icon, Notice, ScreenSkeleton, Sheet } from "../../../ui";
import { backupAuthorize, backupPreview, backupPrepare, backupRunTable } from "../../../api/adminBackup";
import { clearDriveAuth, driveRedirectUri, onceForCode, startDriveAuth, type DriveAuthResult } from "./driveAuth";
import s from "./Admin.module.css";

interface Drive { ok: boolean; expired?: boolean; message?: string; authClientId: string | null }

type RowStatus = "pending" | "running" | "ok" | "error";
interface Row { name: string; count: number; status: RowStatus; rows?: number; error?: string; }
interface State {
  phase: "loading" | "renewing" | "preview" | "running" | "done";
  drive?: Drive;
  folderName?: string;
  folderUrl?: string | null;
  folderError?: string;
  rows: Row[];
}

const message = (e: any, fallback: string) => e?.response?.data?.message || e?.message || fallback;

/**
 * Backup ALL tables to Google Drive with per-table progress. When Google Drive
 * access has expired, the sheet offers **Renew Google Drive Access** (Google's
 * consent screen, then back here); `resume` is Google's answer on return.
 */
export function BackupSheet({ isOpen, onClose, resume = null }: { isOpen: boolean; onClose: () => void; resume?: DriveAuthResult | null }) {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renewed, setRenewed] = useState<string | null>(null);
  const location = useLocation();

  useEffect(() => {
    if (!isOpen) return;
    let live = true;
    setError(null);
    setRenewed(null);
    const preview = () => backupPreview()
      .then((data: any) => live && setState({
        phase: "preview",
        folderName: data.folderName,
        folderUrl: null,
        drive: data.drive,
        rows: data.tables.map((t: any) => ({ name: t.name, count: t.count, error: t.error, status: t.error ? "error" : "pending" })),
      }))
      .catch((e: any) => { if (live) { setError(message(e, "Preview failed")); setState(null); } });

    if (resume) {
      clearDriveAuth();
      setState({ phase: "renewing", rows: [] });
      const renew = resume.code
        ? onceForCode(resume.code, () => backupAuthorize(resume.code!, driveRedirectUri())).then(
            (r: any) => live && setRenewed(`Google Drive access renewed${r?.folderName ? ` (folder ${r.folderName})` : ""}.`),
            (e: any) => live && setError(message(e, "Renewal failed")))
        : Promise.resolve(live && setError(resume.error));
      renew.then(preview);
    } else {
      setState({ phase: "loading", rows: [] });
      preview();
    }
    return () => { live = false; };
  }, [isOpen, resume]);

  const renew = () => {
    const clientId = state?.drive?.authClientId;
    if (clientId && !startDriveAuth(clientId, location.pathname + location.search)) setError("This browser blocks storage, so the renewal cannot come back here.");
  };
  const driveDown = state?.phase === "preview" && state.drive && !state.drive.ok;

  const run = async () => {
    if (!state) return;
    setState(st => st && { ...st, phase: "running" });
    let folderId: string;
    try {
      const prep: any = await backupPrepare();
      folderId = prep.folderId;
      setState(st => st && { ...st, folderName: prep.folderName, folderUrl: prep.folderUrl });
    } catch (e: any) {
      setState(st => st && { ...st, phase: "done", folderError: e?.response?.data?.message || e?.message || "Folder creation failed" });
      return;
    }
    for (const name of state.rows.map(r => r.name)) {
      setState(st => st && { ...st, rows: st.rows.map(r => (r.name === name ? { ...r, status: "running" } : r)) });
      const result: any = await backupRunTable(name, folderId).catch((e: any) => ({
        table: name, rows: 0, ok: false, error: e?.response?.data?.message || e?.message,
      }));
      setState(st => st && {
        ...st,
        rows: st.rows.map(r => (r.name === name ? { ...r, status: result.ok ? "ok" : "error", rows: result.rows, error: result.error } : r)),
      });
    }
    setState(st => st && { ...st, phase: "done" });
  };

  const running = state?.phase === "running";
  const title = !state || state.phase === "loading" || state.phase === "renewing" || state.phase === "preview" ? "Back Up All Tables"
    : state.phase === "running" ? "Backup in progress…"
    : state.folderError ? "Backup failed"
    : state.rows.every(r => r.status === "ok") ? "Backup complete" : "Backup completed with errors";

  return (
    <Sheet isOpen={isOpen} onClose={() => { if (!running) onClose(); }} veto={() => running} title={title}>
      <div className={s.sheetBody}>
        {error && <Notice>{error}</Notice>}
        {renewed && <Notice tone="info">{renewed}</Notice>}
        {state?.phase === "loading" && <ScreenSkeleton blocks={1} />}
        {state?.phase === "renewing" && <p className={s.note}>Saving the new Google Drive access…</p>}
        {state && state.phase !== "loading" && state.phase !== "renewing" && (
          <>
            {state.folderError && <Notice>{state.folderError}</Notice>}
            {driveDown && (
              <Notice>
                {state.drive!.expired
                  ? "Google Drive access has expired (the Google app is in Testing mode, so access lasts 7 days). Renew it to back up."
                  : `Google Drive is not reachable: ${state.drive!.message}`}
                {!state.drive!.authClientId && " Renewing from here needs the web sign-in client: run scripts/renew-drive-backup-token.mjs --web-client <file> once, or run the script without it to renew from the terminal."}
              </Notice>
            )}
            {state.phase === "preview" && !driveDown && (
              <p className={s.note}>Saves to Google Drive folder <strong>{state.folderName}</strong>. This exports data for <strong>all users</strong>.</p>
            )}
            {state.phase !== "preview" && state.folderName && (
              <p className={s.note}>
                Folder: <strong>{state.folderName}</strong>
                {state.folderUrl && <> · <a href={state.folderUrl} target="_blank" rel="noreferrer">Open in Drive</a></>}
              </p>
            )}
            {!state.folderError && (
              <ul className={s.backupRows}>
                {state.rows.map(r => (
                  <li key={r.name} className={s.backupRow}>
                    <span className={s.backupName}>{r.name}</span>
                    <span className={s.muted}>
                      {r.count === -1 ? "—" : r.status === "pending" || r.status === "running" ? r.count : r.rows ?? r.count} {state.phase === "preview" ? "items" : "rows"}
                    </span>
                    <span className={s.backupStatus} aria-label={r.status}>
                      {r.status === "running" ? <span className={s.spinner} /> :
                        r.status === "ok" ? <Icon name="checkCircle" size={20} className={s.ok} /> :
                        r.status === "error" ? <Icon name="warning" size={20} className={s.bad} /> :
                        <span className={s.muted}>—</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className={s.backupActions}>
              {state.phase === "preview" ? (
                <>
                  <Button variant="gray" size="large" block onClick={onClose}>Cancel</Button>
                  {driveDown
                    ? state.drive!.authClientId && <Button variant="filled" size="large" block onClick={renew}>Renew Google Drive Access</Button>
                    : <Button variant="filled" size="large" block onClick={run}>Back Up Now</Button>}
                </>
              ) : (
                <Button variant="filled" size="large" block disabled={running} onClick={onClose}>{running ? "Working…" : "Done"}</Button>
              )}
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
