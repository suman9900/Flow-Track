import { useCallback, useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { api, type InviteItem, type UserDetail } from "../api/client";
import { formatDateTimeInIndia } from "../utils/date";
import { useActionError } from "../utils/useActionError";
import { useToast } from "./ToastProvider";

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success("Code copied to clipboard");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copy this value:", value);
    }
  }

  return (
    <button type="button" className="btn sm" onClick={() => void copy()} aria-label={label}>
      {copied ? <Check size={13} color="#10b981" /> : <Copy size={13} />}
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

interface IssuedCode {
  tag: string;
  code: string;
  expiresAt: string;
  hint: string;
}

const STATUS_BADGE: Record<InviteItem["status"], string> = { active: "ok", used: "", expired: "warn" };

export function AdminAccessCard({ users, currentEmail }: { users: UserDetail[]; currentEmail: string }) {
  const [invites, setInvites] = useState<InviteItem[]>([]);
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const { error, run } = useActionError();
  const toast = useToast();

  const loadInvites = useCallback(async () => {
    await run(async () => setInvites(await api.invites()));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void loadInvites();
  }, [loadInvites]);

  const otherAdmins = users.filter(
    (u) => u.role === "admin" && u.email && u.email.toLowerCase() !== currentEmail.toLowerCase(),
  );

  async function handleCreateInvite() {
    await run(async () => {
      const created = await api.createInvite();
      setIssued({
        tag: "Active Invite",
        code: created.code,
        expiresAt: created.expires_at,
        hint: "Send this one-time code to the new admin. They open the Sign up tab and enter it.",
      });
      setInvites(await api.invites());
      toast.success("Admin invite code created");
    });
  }

  async function handleRevoke(invite: InviteItem) {
    if (!window.confirm("Revoke this invite so it can no longer be used?")) return;
    await run(async () => {
      await api.revokeInvite(invite.id);
      setInvites(await api.invites());
      toast.info("Invite revoked");
    });
  }

  async function handleResetCode(user: UserDetail) {
    if (!window.confirm(`Create a one-time password reset code for ${user.email}?`)) return;
    await run(async () => {
      const created = await api.createResetCode(user.id);
      setIssued({
        tag: `Reset for ${created.target_email}`,
        code: created.code,
        expiresAt: created.expires_at,
        hint: 'They open Sign in → "Forgot password?" and enter their email, this code, and a new password.',
      });
      toast.success(`Reset code generated for ${created.target_email}`);
    });
  }

  return (
    <section className="card" aria-label="Admin Access Invite-Only" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <header className="header-bar">
        <div>
          <h2 className="card-title">Admin Access (Invite-Only)</h2>
          <div className="kpi-sub">
            Issue single-use invite codes or password reset tokens for co-administrators.
          </div>
        </div>
        <button type="button" className="btn primary" onClick={() => void handleCreateInvite()}>
          Generate Invite Code
        </button>
      </header>

      {error && <div className="alert err">{error}</div>}

      {issued && (
        <div className="callout-crimson view-enter">
          <div className="form-row" style={{ gap: 12 }}>
            <span className="badge crimson">{issued.tag}</span>
            <span className="mono" style={{ fontSize: 15, fontWeight: 600, letterSpacing: "0.04em" }}>
              {issued.code}
            </span>
            <span className="kpi-sub">Expires {formatDateTimeInIndia(issued.expiresAt)} · {issued.hint}</span>
          </div>
          <CopyButton value={issued.code} label="Copy code" />
        </div>
      )}

      <div className="grid-2">
        <div className="card flush inset">
          <div className="card-header" style={{ padding: "10px 14px" }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Invites</span>
            <span className="kpi-sub tabular">{invites.length}</span>
          </div>
          {invites.length === 0 ? (
            <div className="card-body" style={{ padding: 14 }}>
              <p className="kpi-sub" style={{ margin: 0 }}>
                No invites issued yet.
              </p>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Created</th>
                    <th>Used By</th>
                    <th className="num">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {invites.map((invite) => (
                    <tr key={invite.id}>
                      <td>
                        <span className={`badge ${STATUS_BADGE[invite.status]}`}>{invite.status}</span>
                      </td>
                      <td className="mono" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        {formatDateTimeInIndia(invite.created_at)}
                      </td>
                      <td style={{ fontSize: 12.5 }}>{invite.used_by_email ?? "—"}</td>
                      <td className="num">
                        {invite.status === "active" ? (
                          <button type="button" className="btn sm danger" onClick={() => void handleRevoke(invite)}>
                            Revoke
                          </button>
                        ) : (
                          <span style={{ color: "var(--text-muted)" }}>—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card flush inset">
          <div className="card-header" style={{ padding: "10px 14px" }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Other Admins</span>
            <span className="kpi-sub tabular">{otherAdmins.length}</span>
          </div>
          {otherAdmins.length === 0 ? (
            <div className="card-body" style={{ padding: 14 }}>
              <p className="kpi-sub" style={{ margin: 0 }}>
                No other admin accounts yet. Generate an invite code above to onboard a co-admin.
              </p>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th className="num">Recovery</th>
                  </tr>
                </thead>
                <tbody>
                  {otherAdmins.map((u) => (
                    <tr key={u.id}>
                      <td style={{ fontWeight: 500 }}>{u.display_name}</td>
                      <td className="mono" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        {u.email}
                      </td>
                      <td className="num">
                        <button type="button" className="btn sm" onClick={() => void handleResetCode(u)}>
                          Generate Reset Code
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
