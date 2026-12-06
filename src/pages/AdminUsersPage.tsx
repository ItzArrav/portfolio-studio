import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  KeyRound,
  Loader2,
  Mail,
  Plus,
  Shield,
  Trash2,
  UserPlus,
} from "lucide-react";
import {
  addAllowlistEmail,
  createUser,
  deleteUser,
  fetchAllowlist,
  fetchMe,
  fetchUsers,
  removeAllowlistEmail,
  updateUser,
  type AdminUser,
  type AllowlistEntry,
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
  const [allowlist, setAllowlist] = useState<AllowlistEntry[]>([]);
  const [allowEmail, setAllowEmail] = useState("");
  const [allowNote, setAllowNote] = useState("");

  useEffect(() => {
    let alive = true;
    Promise.all([fetchUsers(), fetchMe(), fetchAllowlist()])
      .then(([list, me, allowed]) => {
        if (!alive) return;
        setUsers(list);
        setMeId(me.id);
        setAllowlist(allowed);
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

  async function addAllowed(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy("allow");
    try {
      const entry = await addAllowlistEmail({ email: allowEmail, note: allowNote });
      setAllowlist((current) =>
        [...current, entry].sort((a, b) => a.email.localeCompare(b.email)),
      );
      setAllowEmail("");
      setAllowNote("");
      setNotice(`Allowlisted ${entry.email}. They can now create an account.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function removeAllowed(entry: AllowlistEntry) {
    if (!window.confirm(`Remove ${entry.email} from the allowlist?`)) return;
    setError("");
    setNotice("");
    setBusy(`allow:${entry.email}`);
    try {
      await removeAllowlistEmail(entry.email);
      setAllowlist((current) => current.filter((item) => item.email !== entry.email));
      setNotice(`Removed ${entry.email}.`);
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

        <section className="admin-allow">
          <div className="admin-allow-head">
            <div>
              <h2>Email allowlist</h2>
              <p>
                Only these emails can create their own account. Adding an email does not
                create the account; the person still signs up with their own password.
              </p>
            </div>
            <span className="admin-allow-count">
              {allowlist.filter((entry) => !entry.usedBy).length} available
            </span>
          </div>
          <form className="admin-allow-form" onSubmit={addAllowed}>
            <div>
              <Mail size={15} />
              <input
                type="email"
                value={allowEmail}
                onChange={(event) => setAllowEmail(event.target.value)}
                placeholder="person@example.com"
                autoComplete="off"
                required
              />
            </div>
            <input
              value={allowNote}
              onChange={(event) => setAllowNote(event.target.value)}
              placeholder="Note (optional)"
              className="admin-allow-note-input"
            />
            <button type="submit" disabled={busy === "allow"}>
              {busy === "allow" ? <Loader2 className="spin" size={14} /> : <Plus size={14} />}
              Add email
            </button>
          </form>
          {allowlist.length ? (
            <ul className="admin-allow-list">
              {allowlist.map((entry) => (
                <li key={entry.email} className={entry.usedBy ? "is-used" : ""}>
                  <div>
                    <strong>{entry.email}</strong>
                    {entry.note && <span className="admin-allow-note">{entry.note}</span>}
                  </div>
                  <div className="admin-allow-meta">
                    {entry.usedBy ? (
                      <span className="admin-allow-badge">Used by {entry.usedBy}</span>
                    ) : (
                      <span className="admin-allow-badge is-open">Available</span>
                    )}
                    <button
                      type="button"
                      onClick={() => removeAllowed(entry)}
                      disabled={busy === `allow:${entry.email}`}
                      title="Remove from allowlist"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="admin-allow-empty">
              No emails yet. Self-registration is closed until you add one.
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
                  <th>Last login</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {users.map((user) => {
                  const self = user.id === meId;
                  return (
                    <tr key={user.id}>
                      <td>
                        <strong>{user.username}</strong>
                        {self && <span className="admin-self">you</span>}
                        {user.email && <span className="admin-email">{user.email}</span>}
                      </td>
                      <td>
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
                      <td>
                        <button
                          type="button"
                          className={`admin-status ${user.active ? "is-on" : "is-off"}`}
                          disabled={self || busy === user.id}
                          onClick={() => patch(user, { active: !user.active })}
                        >
                          {user.active ? "Active" : "Disabled"}
                        </button>
                      </td>
                      <td>{new Date(user.createdAt).toLocaleDateString()}</td>
                      <td>
                        {user.lastLoginAt
                          ? new Date(user.lastLoginAt).toLocaleString(undefined, {
                              dateStyle: "medium",
                              timeStyle: "short",
                            })
                          : "Never"}
                      </td>
                      <td className="admin-actions">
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
