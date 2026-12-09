import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ArrowLeft, Sparkles } from "lucide-react";
import { fetchMe } from "./lib/api";
import JobsPage from "./pages/JobsPage";
import ResumeBuilderPage from "./pages/ResumeBuilderPage";
import LoginPage from "./pages/LoginPage";
import LandingPage from "./pages/LandingPage";
import AdminUsersPage from "./pages/AdminUsersPage";
import AnalyticsPage from "./pages/AnalyticsPage";
import WorkspacePage from "./pages/WorkspacePage";

function Loader({ label = "Loading" }: { label?: string }) {
  return (
    <div className="site-loader" data-theme="ember">
      <div className="loader-orb">
        <span />
      </div>
      <span className="loader-label">
        <Sparkles size={13} /> {label}
      </span>
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"loading" | "ok" | "no">("loading");

  useEffect(() => {
    let alive = true;
    fetchMe()
      .then(() => alive && setState("ok"))
      .catch(() => alive && setState("no"));
    return () => {
      alive = false;
    };
  }, []);

  if (state === "loading") return <Loader label="Checking session" />;
  if (state === "no") return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function PageTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    const titles: Record<string, string> = {
      "/": "Portfolio Jobs — resume-grounded job search",
      "/login": "Sign in · Portfolio Jobs",
      "/studio": "Job search · Portfolio Jobs",
      "/studio/jobs": "Job search · Portfolio Jobs",
      "/studio/resume": "Resume builder · Portfolio Jobs",
      "/studio/workspace": "Workspace · Portfolio Jobs",
      "/studio/analytics": "Analytics · Portfolio Jobs",
      "/studio/users": "Users · Portfolio Jobs",
    };
    document.title = titles[pathname] || "Portfolio Jobs";
  }, [pathname]);
  return null;
}

function NotFound({ message }: { message: string }) {
  return (
    <div className="not-found" data-theme="ember">
      <div className="grain" />
      <div className="not-found-inner">
        <span className="eyebrow">
          <span className="eyebrow-num">404</span> Nothing here
        </span>
        <h1 className="display">
          This page went <em>missing.</em>
        </h1>
        <p>{message}</p>
        <div className="not-found-actions">
          <Link className="btn btn-accent" to="/">
            <ArrowLeft size={15} /> Back to home
          </Link>
          <Link className="btn btn-ghost" to="/studio">
            Open job search
          </Link>
        </div>
      </div>
      <div className="not-found-orb" aria-hidden="true" />
    </div>
  );
}

export default function App() {
  return (
    <>
      <PageTitle />
      <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/studio"
        element={
          <RequireAuth>
            <JobsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/studio/jobs"
        element={
          <RequireAuth>
            <JobsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/studio/resume"
        element={
          <RequireAuth>
            <ResumeBuilderPage />
          </RequireAuth>
        }
      />
      <Route
        path="/studio/workspace"
        element={
          <RequireAuth>
            <WorkspacePage />
          </RequireAuth>
        }
      />
      <Route
        path="/studio/analytics"
        element={
          <RequireAuth>
            <AnalyticsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/studio/users"
        element={
          <RequireAuth>
            <AdminUsersPage />
          </RequireAuth>
        }
      />
      <Route path="/studio/cv" element={<Navigate to="/studio" replace />} />
      <Route path="/studio/cv/:id" element={<Navigate to="/studio" replace />} />
      <Route path="/portfolio" element={<Navigate to="/" replace />} />
      <Route path="/p/:slug" element={<Navigate to="/" replace />} />
      <Route
        path="*"
        element={<NotFound message="The link may be wrong, or the page may have moved." />}
      />
      </Routes>
    </>
  );
}
