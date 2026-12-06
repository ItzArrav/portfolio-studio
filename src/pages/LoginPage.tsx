import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AlertCircle, ArrowRight, Loader2, Lock, Mail, User } from "lucide-react";
import { login, registerAccount } from "../lib/api";
import "./LoginPage.css";
import LogoMark from "../components/LogoMark";

type Mode = "login" | "register";

export default function LoginPage() {
  const [mode, setMode] = useState<Mode>("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const location = useLocation();

  const requested = new URLSearchParams(location.search).get("next") || "/studio";
  const next = requested.startsWith("/") ? requested : "/studio";

  function switchMode(nextMode: Mode) {
    setMode(nextMode);
    setError("");
    setConfirm("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (!username.trim() || !password) {
      setError("Enter your username and password.");
      return;
    }
    if (mode === "register" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      setError("Enter the email address the superadmin invited.");
      return;
    }
    if (mode === "register" && password !== confirm) {
      setError("The passwords do not match.");
      return;
    }
    if (mode === "register" && password.length < 8) {
      setError("Use a password with at least 8 characters.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "register") {
        await registerAccount(username, email.trim(), password);
      } else {
        await login(username, password);
      }
      navigate(next, { replace: true });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="auth-root" data-theme="ember">

      <main className="auth-card">
        <Link to="/" className="auth-brand">
          <LogoMark />
          <span className="brand-name">
            Portfolio <span className="brand-thin">Jobs</span>
          </span>
        </Link>

        <span className="auth-kicker">
          <Lock size={12} /> Private workspace
        </span>
        <h1>{mode === "login" ? "Sign in" : "Create account"}</h1>
        <p className="auth-lede">
          {mode === "login"
            ? "Profiles, resume builds, job alerts and applications stay under one account."
            : "Registration is invite-only. Ask the superadmin to add your email first."}
        </p>

        <form className="auth-form" onSubmit={submit}>
          <label className="auth-field">
            <span>{mode === "login" ? "Username or email" : "Username"}</span>
            <div>
              <User size={15} />
              <input
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
                autoFocus
                required
              />
            </div>
          </label>
          {mode === "register" && (
            <label className="auth-field">
              <span>Invited email</span>
              <div>
                <Mail size={15} />
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="email"
                  placeholder="you@example.com"
                  required
                />
              </div>
            </label>
          )}

          <label className="auth-field">
            <span>Password</span>
            <div>
              <Lock size={15} />
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
              />
            </div>
          </label>
          {mode === "register" && (
            <label className="auth-field">
              <span>Confirm password</span>
              <div>
                <Lock size={15} />
                <input
                  type="password"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  autoComplete="new-password"
                  required
                />
              </div>
            </label>
          )}

          {error && (
            <p className="auth-error">
              <AlertCircle size={14} /> {error}
            </p>
          )}

          <button className="btn btn-accent auth-submit" type="submit" disabled={busy}>
            {busy ? <Loader2 className="spin" size={15} /> : <ArrowRight size={15} />}
            {busy
              ? mode === "login"
                ? "Signing in"
                : "Creating account"
              : mode === "login"
                ? "Sign in"
                : "Create account"}
          </button>
        </form>

        <p className="auth-switch">
          {mode === "login" ? "New here?" : "Already have an account?"}{" "}
          <button
            type="button"
            onClick={() => switchMode(mode === "login" ? "register" : "login")}
          >
            {mode === "login" ? "Create an account" : "Sign in"}
          </button>
        </p>

        <p className="auth-foot">
          Sessions last 30 days. <Link to="/">Back to home</Link>
        </p>
      </main>
    </div>
  );
}
