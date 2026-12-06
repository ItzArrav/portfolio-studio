import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, Route, Routes, useParams } from "react-router-dom";
import { ArrowLeft, Sparkles } from "lucide-react";
import type { PublicProfile } from "./shared/profile";
import { fetchMe, fetchProfile, fetchSite } from "./lib/api";
import PortfolioPage from "./pages/PortfolioPage";
import StudioPage from "./pages/StudioPage";
import JobsPage from "./pages/JobsPage";
import ResumeBuilderPage from "./pages/ResumeBuilderPage";
import LoginPage from "./pages/LoginPage";
import LandingPage from "./pages/LandingPage";
import AdminUsersPage from "./pages/AdminUsersPage";

function Loader({ label = "Loading portfolio" }: { label?: string }) {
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

function NotFound({ message }: { message: string }) {
  return (
    <div className="not-found" data-theme="ember">
      <div className="grain" />
      <div className="not-found-inner">
        <span className="eyebrow">
          <span className="eyebrow-num">404</span> Nothing here
        </span>
        <h1 className="display">
          This page went <em>off-brief.</em>
        </h1>
        <p>{message}</p>
        <div className="not-found-actions">
          <Link className="btn btn-accent" to="/">
            <ArrowLeft size={15} /> Back to the portfolio
          </Link>
          <Link className="btn btn-ghost" to="/studio">
            Open Portfolio Studio
          </Link>
        </div>
      </div>
      <div className="not-found-orb" aria-hidden="true" />
    </div>
  );
}

function HomeRoute() {
  const [profile, setProfile] = useState<PublicProfile | null | undefined>(undefined);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetchSite()
      .then((r) => alive && setProfile(r.profile))
      .catch((err) => alive && setError((err as Error).message));
    return () => {
      alive = false;
    };
  }, []);

  if (error) return <NotFound message={error} />;
  if (profile === undefined) return <Loader />;
  if (profile === null) return <StudioPage />;
  return <PortfolioPage profile={profile} />;
}

function PortfolioRoute() {
  const { slug = "" } = useParams();
  const [profile, setProfile] = useState<PublicProfile | undefined>(undefined);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let alive = true;
    setProfile(undefined);
    setNotFound(false);
    fetchProfile(slug)
      .then((p) => alive && setProfile(p))
      .catch(() => alive && setNotFound(true));
    return () => {
      alive = false;
    };
  }, [slug]);

  if (notFound) return <NotFound message="That portfolio link doesn't exist, or it hasn't been published yet." />;
  if (!profile) return <Loader label="Loading portfolio" />;
  return <PortfolioPage profile={profile} mode="slug" />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/portfolio" element={<HomeRoute />} />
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
        path="/studio/portfolio"
        element={
          <RequireAuth>
            <StudioPage />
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
        path="/studio/users"
        element={
          <RequireAuth>
            <AdminUsersPage />
          </RequireAuth>
        }
      />
      <Route path="/studio/cv" element={<Navigate to="/studio" replace />} />
      <Route path="/studio/cv/:id" element={<Navigate to="/studio" replace />} />
      <Route path="/p/:slug" element={<PortfolioRoute />} />
      <Route path="*" element={<NotFound message="The link may be wrong, or the page may have moved." />} />
    </Routes>
  );
}
