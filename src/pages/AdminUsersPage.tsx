import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  KeyRound,
  Loader2,
  Shield,
  Trash2,
  UserPlus,
} from "lucide-react";
import {
  createUser,
  deleteUser,
  disableTwoFactor,
  enableTwoFactor,
  fetchMe,
  fetchTwoFactorStatus,
  fetchUsers,
  setupTwoFactor,
  updateUser,
  type AdminUser,
  type UserRole,
} from "../lib/api";
import "./AdminUsersPage.css";
import LogoMark from "../components/LogoMark";

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [meId, setMeId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("user");
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [twoFactorSetup, setTwoFactorSetup] = useState<{
    secret: string;
    otpauth: string;
  } | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [twoFactorBusy, setTwoFactorBusy] = useState(false);
  const [twoFactorError, setTwoFactorError] = useState("");

  useEffect(() => {
    let alive = true;
    Promise.all([fetchUsers(), fetchMe(), fetchTwoFactorStatus()])
      .then(([list, me, twoFactor]) => {
        if (!alive) return;
        setUsers(list);
        setMeId(me.id);
        setTwoFactorEnabled(twoFactor.enabled);
      })
      .catch((err) => alive && setError((err as Error).message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  async function reload() {
    setUsers(await fetchUsers());
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy("create");
    try {
      const user = await createUser({ username, email, password, role });
      setUsers((current) => [...current, user]);
      setUsername("");
      setEmail("");
      setPassword("");
      setRole("user");
      setNotice(`Created ${user.username}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function patch(user: AdminUser, changes: Parameters<typeof updateUser>[1]) {
    setError("");
    setNotice("");
    setBusy(user.id);
    try {
      const updated = await updateUser(user.id, changes);
      setUsers((current) =>
        current.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
      setNotice(`Updated ${updated.username}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function resetPassword(user: AdminUser) {
    const next = window.prompt(`New password for ${user.username} (at least 8 characters):`);
    if (!next) return;
    await patch(user, { password: next });
  }

  async function remove(user: AdminUser) {
    if (!window.confirm(`Delete ${user.username}? Their session will stop working.`)) return;
    setError("");
    setNotice("");
    setBusy(user.id);
    try {
      await deleteUser(user.id);
      setUsers((current) => current.filter((entry) => entry.id !== user.id));
      setNotice(`Deleted ${user.username}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  const superadmins = users.filter((user) => user.role === "superadmin" && user.active);
  const canRemoveAdmin = superadmins.length > 1;

  async function startTwoFactor() {
    setTwoFactorBusy(true);
    setTwoFactorError("");
    try {
      setTwoFactorSetup(await setupTwoFactor());
    } catch (err) {
      setTwoFactorError((err as Error).message);
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function confirmTwoFactor() {
    setTwoFactorBusy(true);
    setTwoFactorError("");
    try {
      await enableTwoFactor(twoFactorCode);
      setTwoFactorEnabled(true);
      setTwoFactorSetup(null);
      setTwoFactorCode("");
      setNotice("Two-factor authentication enabled.");
    } catch (err) {
      setTwoFactorError((err as Error).message);
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function turnOffTwoFactor() {
    setTwoFactorBusy(true);
    setTwoFactorError("");
    try {
      await disableTwoFactor(twoFactorCode);
      setTwoFactorEnabled(false);
      setTwoFactorSetup(null);
      setTwoFactorCode("");
      setNotice("Two-factor authentication disabled.");
    } catch (err) {
      setTwoFactorError((err as Error).message);
    } finally {
      setTwoFactorBusy(false);
    }
  }

  return (
    <div className="admin-page" data-theme="ember">
      <header className="admin-nav">
        <div className="admin-shell admin-nav-inner">
          <Link to="/studio" className="admin-brand">
            <LogoMark className="admin-mark" />
            Portfolio Jobs
          </Link>
          <nav>
            <Link to="/studio">
              <ArrowLeft size={13} /> Job search
            </Link>
          </nav>
        </div>
      </header>

      <main className="admin-shell">
        <header className="admin-head">
          <span className="admin-kicker">
            <Shield size={12} /> Superadmin
          </span>
          <h1>Users</h1>
          <p>
            Create and manage Studio accounts. Each account keeps its own profiles, job
            searches, applications and alerts.
          </p>
        </header>

        <section className="admin-2fa">
          <div className="admin-2fa-head">
            <div>
              <span className="admin-kicker">
                <Shield size={12} /> Account security
              </span>
              <h2>Two-factor authentication</h2>
              <p>
                {twoFactorEnabled
                  ? "Enabled. You will need your authenticator code when signing in."
                  : "Optional TOTP protection for this superadmin account."}
              </p>
            </div>
            {!twoFactorEnabled && !twoFactorSetup && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={startTwoFactor}
                disabled={twoFactorBusy}
              >
                {twoFactorBusy ? <Loader2 className="spin" size={14} /> : <Shield size={14} />}
                Set up 2FA
              </button>
            )}
          </div>

          {twoFactorSetup && !twoFactorEnabled && (
            <div className="admin-2fa-setup">
              <p>
                Add this secret to Google Authenticator, Authy, 1Password or any TOTP app.
              </p>
              <code>{twoFactorSetup.secret}</code>
              <a href={twoFactorSetup.otpauth}>Open in authenticator app</a>
              <div>
                <input
                  value={twoFactorCode}
                  onChange={(event) =>
                    setTwoFactorCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  inputMode="numeric"
                  placeholder="6-digit code"
                  maxLength={6}
                />
                <button
                  type="button"
                  className="btn btn-accent"
                  onClick={confirmTwoFactor}
                  disabled={twoFactorBusy || twoFactorCode.length !== 6}
                >
                  {twoFactorBusy ? <Loader2 className="spin" size={14} /> : <Check size={14} />}
                  Enable
                </button>
              </div>
            </div>
          )}

          {twoFactorEnabled && (
            <div className="admin-2fa-setup">
              <p>Enter a current authenticator code to turn 2FA off.</p>
              <div>
                <input
                  value={twoFactorCode}
                  onChange={(event) =>
                    setTwoFactorCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  inputMode="numeric"
                  placeholder="6-digit code"
                  maxLength={6}
                />
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={turnOffTwoFactor}
                  disabled={twoFactorBusy || twoFactorCode.length !== 6}
                >
                  {twoFactorBusy ? <Loader2 className="spin" size={14} /> : null}
                  Disable 2FA
                </button>
              </div>
            </div>
          )}

          {twoFactorError && (
            <p className="admin-2fa-error">
              <AlertCircle size={13} /> {twoFactorError}
            </p>
          )}
        </section>

        <form className="admin-create" onSubmit={create}>
          <label>
            <span>Username</span>
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="e.g. priya_s"
              autoComplete="off"
              required
            />
          </label>
          <label>
            <span>Email (optional)</span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="person@example.com"
              autoComplete="off"
            />
          </label>
          <label>
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 8 characters"
              autoComplete="new-password"
              required
            />
          </label>
          <label>
            <span>Role</span>
            <select value={role} onChange={(event) => setRole(event.target.value as UserRole)}>
              <option value="user">User</option>
              <option value="superadmin">Superadmin</option>
            </select>
          </label>
          <button type="submit" disabled={busy === "create"}>
            {busy === "create" ? <Loader2 className="spin" size={14} /> : <UserPlus size={14} />}
            Create user
          </button>
        </form>

        {(error || notice) && (
          <p className={error ? "admin-message is-error" : "admin-message"}>
            {error ? <AlertCircle size={14} /> : <Check size={14} />}
            {error || notice}
          </p>
        )}

        {loading ? (
          <p className="admin-loading">
            <Loader2 className="spin" size={16} /> Loading users
          </p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th>Last sign-in</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {users.map((user) => {
                  const self = user.id === meId;
                  return (
                    <tr key={user.id}>
                      <td data-label="User">
                        <strong>{user.username}</strong>
                        {self && <span className="admin-self">you</span>}
                        {user.email && <span className="admin-email">{user.email}</span>}
                      </td>
                      <td data-label="Role">
                        <select
                          value={user.role}
                          disabled={self || busy === user.id}
                          onChange={(event) =>
                            patch(user, { role: event.target.value as UserRole })
                          }
                        >
                          <option value="user">User</option>
                          <option value="superadmin">Superadmin</option>
                        </select>
                      </td>
                      <td data-label="Status">
                        <button
                          type="button"
                          className={`admin-status ${user.active ? "is-on" : "is-off"}`}
                          disabled={self || busy === user.id}
                          onClick={() => patch(user, { active: !user.active })}
                        >
                          {user.active ? "Active" : "Disabled"}
                        </button>
                      </td>
                      <td data-label="Created">{new Date(user.createdAt).toLocaleDateString()}</td>
                      <td data-label="Last sign-in">
                        {user.lastLoginAt
                          ? new Date(user.lastLoginAt).toLocaleString(undefined, {
                              dateStyle: "medium",
                              timeStyle: "short",
                            })
                          : "No sign-in yet"}
                      </td>
                      <td className="admin-actions" data-label="Actions">
                        <button
                          type="button"
                          onClick={() => resetPassword(user)}
                          disabled={busy === user.id}
                          title="Reset password"
                        >
                          <KeyRound size={13} /> Reset
                        </button>
                        <button
                          type="button"
                          className="is-danger"
                          onClick={() => remove(user)}
                          disabled={self || busy === user.id || (user.role === "superadmin" && !canRemoveAdmin)}
                          title={self ? "You cannot delete your own account" : "Delete user"}
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="admin-foot">
          At least one active superadmin is required. You cannot change your own role,
          deactivate yourself or delete your own account.
        </p>
      </main>
    </div>
  );
}
