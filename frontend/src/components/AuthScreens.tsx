import { useState } from "react";
import { CheckCircle2, Circle, Eye, EyeOff } from "lucide-react";
import { api, setToken, type AuthSession } from "../api/client";

const MIN_PASSWORD_LENGTH = 12;
const WELL_KNOWN_DEFAULTS = ["changemenow123!", "changeme123!", "admin123456", "password1234", "administrator1"];
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function passwordRules(password: string, email: string) {
  const localPart = email.split("@")[0]?.trim().toLowerCase() ?? "";
  return [
    { label: `${MIN_PASSWORD_LENGTH}+ characters`, ok: password.length >= MIN_PASSWORD_LENGTH },
    { label: "Contains letter", ok: /[A-Za-z]/.test(password) },
    { label: "Contains number", ok: /\d/.test(password) },
    {
      label: "Not default",
      ok: password.length > 0 && !WELL_KNOWN_DEFAULTS.includes(password.trim().toLowerCase()),
    },
    {
      label: "Does not contain your email name",
      ok: password.length > 0 && !(localPart.length >= 4 && password.toLowerCase().includes(localPart)),
    },
  ];
}

function allRulesPass(password: string, email: string): boolean {
  return passwordRules(password, email).every((r) => r.ok);
}

function PasswordChecklist({ password, email }: { password: string; email: string }) {
  return (
    <ul className="pw-rules" aria-label="Password requirements">
      {passwordRules(password, email).map((rule) => (
        <li key={rule.label} className={rule.ok ? "ok" : ""}>
          {rule.ok ? <CheckCircle2 size={14} aria-hidden /> : <Circle size={14} aria-hidden />}
          <span>{rule.label}</span>
          <span className="sr-only">{rule.ok ? " (done)" : " (not yet)"}</span>
        </li>
      ))}
    </ul>
  );
}

function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  autoFocus,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  autoFocus?: boolean;
  error?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <label className="field">
      <span>{label}</span>
      <span className="password-box">
        <input
          type={visible ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          required
        />
        <button
          type="button"
          className="icon-btn"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          title={visible ? "Hide password" : "Show password"}
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </span>
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

function ErrorAlert({ message }: { message: string }) {
  return message ? (
    <div className="alert err" role="alert">
      {message}
    </div>
  ) : null;
}

function AuthCard({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="auth-brand">
          <span className="auth-logo" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
              <path
                d="M4 6L12 3L20 6V12C20 16.97 16.58 21.42 12 22.5C7.42 21.42 4 16.97 4 12V6Z"
                stroke="#E11D48"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <path
                d="M9 12L11 14L15.5 9.5"
                stroke="#F43F5E"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600, letterSpacing: "-0.4px" }}>{title}</h1>
            <p className="kpi-sub" style={{ margin: "2px 0 0" }}>
              {subtitle}
            </p>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

type Mode = "signin" | "signup" | "forgot";

export function AuthPage({
  setupRequired,
  setupTokenRequired,
  initialError,
  onSignedIn,
}: {
  setupRequired: boolean;
  setupTokenRequired: boolean;
  initialError: string;
  onSignedIn: (session: AuthSession) => void;
}) {
  const [mode, setMode] = useState<Mode>(setupRequired ? "signup" : "signin");

  const subtitle =
    mode === "forgot" ? "Password Recovery" : setupRequired ? "First-Time Admin Setup" : "Admin Console";

  return (
    <AuthCard title="Flow Credit Tracker" subtitle={subtitle}>
      {mode !== "forgot" && (
        <div className="tabs" role="tablist" aria-label="Sign in or sign up">
          <span
            className={`tabs-indicator ${mode === "signup" ? "right" : ""}`}
            aria-hidden="true"
          />
          <button
            type="button"
            role="tab"
            aria-selected={mode === "signin"}
            className={`tab ${mode === "signin" ? "active" : ""}`}
            onClick={() => setMode("signin")}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "signup"}
            className={`tab ${mode === "signup" ? "active" : ""}`}
            onClick={() => setMode("signup")}
          >
            Sign up
          </button>
        </div>
      )}

      {mode === "signin" && (
        <SignInForm
          key="signin"
          initialError={initialError}
          onSignedIn={onSignedIn}
          onForgot={() => setMode("forgot")}
          onNeedAccount={() => setMode("signup")}
          setupRequired={setupRequired}
        />
      )}
      {mode === "signup" && (
        <SignUpForm
          key="signup"
          setupRequired={setupRequired}
          setupTokenRequired={setupTokenRequired}
          onSignedIn={onSignedIn}
          onHaveAccount={() => setMode("signin")}
        />
      )}
      {mode === "forgot" && (
        <ForgotPasswordForm key="forgot" onReset={onSignedIn} onBack={() => setMode("signin")} />
      )}
    </AuthCard>
  );
}

function SignInForm({
  initialError,
  onSignedIn,
  onForgot,
  onNeedAccount,
  setupRequired,
}: {
  initialError: string;
  onSignedIn: (session: AuthSession) => void;
  onForgot: () => void;
  onNeedAccount: () => void;
  setupRequired: boolean;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const session = await api.login(email.trim(), password, remember);
      setToken(session.access_token, remember && !session.must_change_password);
      setPassword("");
      onSignedIn(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit}>
      {setupRequired && (
        <div className="notice">
          No admin account exists yet.{" "}
          <button type="button" className="link-btn" onClick={onNeedAccount}>
            Create the first one
          </button>
          .
        </div>
      )}
      <label className="field">
        <span>Email</span>
        <input
          type="email"
          autoComplete="username"
          placeholder="admin@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoFocus
        />
      </label>
      <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
      <div className="auth-row">
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>Stay signed in on this device</span>
        </label>
        <button type="button" className="link-btn" onClick={onForgot}>
          Forgot password?
        </button>
      </div>
      <ErrorAlert message={error} />
      <button className="btn primary full" type="submit" disabled={busy}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
      <footer className="auth-footer">
        Password recovery uses a one-time reset code (<span className="mono">RST-XXXX-XXXX-XXXX</span>) generated by
        another admin or the server CLI.
      </footer>
    </form>
  );
}

function SignUpForm({
  setupRequired,
  setupTokenRequired,
  onSignedIn,
  onHaveAccount,
}: {
  setupRequired: boolean;
  setupTokenRequired: boolean;
  onSignedIn: (session: AuthSession) => void;
  onHaveAccount: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const needsCode = !setupRequired;
  const mismatch = confirm.length > 0 && confirm !== password;
  const canSubmit =
    name.trim().length > 0 &&
    EMAIL_PATTERN.test(email.trim()) &&
    allRulesPass(password, email) &&
    password === confirm &&
    (!needsCode || inviteCode.trim().length > 0) &&
    (!setupRequired || !setupTokenRequired || setupToken.trim().length > 0);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setError("");
    setBusy(true);
    try {
      const session = setupRequired
        ? await api.setup({
            display_name: name.trim(),
            email: email.trim(),
            password,
            setup_token: setupTokenRequired ? setupToken.trim() : undefined,
          })
        : await api.signup({
            display_name: name.trim(),
            email: email.trim(),
            password,
            invite_code: inviteCode.trim(),
          });
      setToken(session.access_token, false);
      onSignedIn(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the account");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit}>
      <div className="notice">
        {setupRequired
          ? "You are creating the first admin account. No invite code is needed."
          : "Admin accounts are invite-only. Enter the one-time invite code from an existing admin."}
      </div>
      <label className="field">
        <span>Your Name</span>
        <input
          value={name}
          placeholder="Your full name"
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          required
          autoFocus
        />
      </label>
      <label className="field">
        <span>Email</span>
        <input
          type="email"
          placeholder="admin@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="username"
          required
        />
      </label>
      {needsCode && (
        <label className="field">
          <span>Invite Code</span>
          <input
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
            placeholder="INV-XXXX-XXXX-XXXX"
            autoComplete="off"
            spellCheck={false}
            className="mono"
            required
          />
        </label>
      )}
      <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="new-password" />
      <PasswordChecklist password={password} email={email} />
      <PasswordField
        label="Confirm Password"
        value={confirm}
        onChange={setConfirm}
        autoComplete="new-password"
        error={mismatch ? "Passwords do not match" : undefined}
      />
      {setupRequired && setupTokenRequired && (
        <label className="field">
          <span>Setup Token</span>
          <input value={setupToken} onChange={(e) => setSetupToken(e.target.value)} required />
          <span className="kpi-sub">Set as ADMIN_SETUP_TOKEN on the server.</span>
        </label>
      )}
      <ErrorAlert message={error} />
      <button className="btn primary full" type="submit" disabled={!canSubmit || busy}>
        {busy ? "Creating…" : setupRequired ? "Create admin account" : "Create account"}
      </button>
      {!setupRequired && (
        <p className="kpi-sub" style={{ margin: 0, textAlign: "center" }}>
          Already have an account?{" "}
          <button type="button" className="link-btn" onClick={onHaveAccount}>
            Sign in
          </button>
        </p>
      )}
    </form>
  );
}

function ForgotPasswordForm({ onReset, onBack }: { onReset: (session: AuthSession) => void; onBack: () => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const mismatch = confirm.length > 0 && confirm !== password;
  const canSubmit =
    EMAIL_PATTERN.test(email.trim()) && code.trim().length > 0 && allRulesPass(password, email) && password === confirm;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setError("");
    setBusy(true);
    try {
      const session = await api.resetPassword(email.trim(), code.trim(), password);
      setToken(session.access_token, false);
      onReset(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset the password");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit}>
      <div className="notice">
        Ask another admin to generate a reset code under <strong>Users &amp; Devices → Admin Access</strong>, or run{" "}
        <code className="mono">python -m app.manage reset-code your@email</code> on the server.
      </div>
      <label className="field">
        <span>Email</span>
        <input
          type="email"
          placeholder="admin@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="username"
          required
          autoFocus
        />
      </label>
      <label className="field">
        <span>Reset Code</span>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="RST-XXXX-XXXX-XXXX"
          autoComplete="off"
          spellCheck={false}
          className="mono"
          required
        />
      </label>
      <PasswordField label="New Password" value={password} onChange={setPassword} autoComplete="new-password" />
      <PasswordChecklist password={password} email={email} />
      <PasswordField
        label="Confirm New Password"
        value={confirm}
        onChange={setConfirm}
        autoComplete="new-password"
        error={mismatch ? "Passwords do not match" : undefined}
      />
      <ErrorAlert message={error} />
      <button className="btn primary full" type="submit" disabled={!canSubmit || busy}>
        {busy ? "Saving…" : "Reset password & sign in"}
      </button>
      <button type="button" className="btn full" onClick={onBack}>
        Back to sign in
      </button>
    </form>
  );
}

export function ChangePasswordForm({
  email,
  forced,
  onChanged,
  onCancel,
}: {
  email: string;
  forced: boolean;
  onChanged: (session: AuthSession) => void;
  onCancel?: () => void;
}) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const mismatch = confirm.length > 0 && confirm !== next;
  const canSubmit = current.length > 0 && allRulesPass(next, email) && next === confirm && next !== current;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setError("");
    setBusy(true);
    try {
      const session = await api.changePassword(current, next);
      setToken(session.access_token);
      onChanged(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the password");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit}>
      {forced && (
        <div className="notice">
          You signed in with a default password. Choose your own strong password to continue.
        </div>
      )}
      <PasswordField
        label="Current Password"
        value={current}
        onChange={setCurrent}
        autoComplete="current-password"
        autoFocus
      />
      <PasswordField label="New Password" value={next} onChange={setNext} autoComplete="new-password" />
      <PasswordChecklist password={next} email={email} />
      <PasswordField
        label="Confirm New Password"
        value={confirm}
        onChange={setConfirm}
        autoComplete="new-password"
        error={mismatch ? "Passwords do not match" : undefined}
      />
      <ErrorAlert message={error} />
      <div className="form-row" style={{ justifyContent: "flex-end" }}>
        {onCancel && (
          <button className="btn" type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button className="btn primary" type="submit" disabled={!canSubmit || busy}>
          {busy ? "Saving…" : "Change password"}
        </button>
      </div>
      <p className="kpi-sub" style={{ margin: 0 }}>
        Changing your password signs you out on every other device.
      </p>
    </form>
  );
}

export function ForcedPasswordChangeScreen({
  email,
  onChanged,
  onSignOut,
}: {
  email: string;
  onChanged: (session: AuthSession) => void;
  onSignOut: () => void;
}) {
  return (
    <AuthCard title="Choose a New Password" subtitle={email || "Admin Console"}>
      <ChangePasswordForm email={email} forced onChanged={onChanged} />
      <button className="btn full" type="button" onClick={onSignOut}>
        Sign out
      </button>
    </AuthCard>
  );
}
