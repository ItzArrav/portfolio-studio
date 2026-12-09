import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Menu, X } from "lucide-react";
import LogoMark from "./LogoMark";
import AccountMenu from "./AccountMenu";
import StudioExtras from "./StudioExtras";
import { fetchMe, logout } from "../lib/api";
import "./StudioHeader.css";

export default function StudioHeader({ page }: { page: "jobs" | "resume" }) {
  const [open, setOpen] = useState(false);
  const [isSuperadmin, setIsSuperadmin] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const burgerRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();

  useEffect(() => {
    let alive = true;
    fetchMe()
      .then((user) => alive && setIsSuperadmin(user.role === "superadmin"))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || burgerRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function signOut() {
    await logout().catch(() => {});
    window.location.href = "/login";
  }

  const close = () => setOpen(false);

  return (
    <header className="studio-nav">
      <div className="shell studio-nav-inner">
        <Link to="/studio" className="brand studio-brand" onClick={close}>
          <LogoMark />
          <span className="brand-name">
            <span className="brand-full">
              {page === "resume" ? (
                <>
                  Resume <span className="brand-thin">Builder</span>
                </>
              ) : (
                <>
                  Portfolio <span className="brand-thin">Jobs</span>
                </>
              )}
            </span>
            <span className="brand-mobile">
              {page === "resume" ? "Resume" : "Portfolio Jobs"}
            </span>
          </span>
        </Link>

        <div className="studio-nav-actions">
          <AccountMenu />
          {page === "resume" && (
            <Link to="/studio" className="studio-cv-nav" onClick={close}>
              Job search
            </Link>
          )}
          <StudioExtras current={page === "resume" ? "resume" : undefined} />
          <button
            ref={burgerRef}
            type="button"
            className="studio-burger"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            aria-controls="studio-mobile-menu"
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </div>

      {open && (
        <div className="studio-mobile-menu" id="studio-mobile-menu" ref={menuRef}>
          <Link
            to="/studio/resume"
            className={page === "resume" ? "is-current" : ""}
            aria-current={page === "resume" ? "page" : undefined}
            onClick={close}
          >
            Builder
          </Link>
          <Link
            to="/studio"
            className={page === "jobs" ? "is-current" : ""}
            aria-current={page === "jobs" ? "page" : undefined}
            onClick={close}
          >
            Job search
          </Link>
          <span className="studio-mobile-group">Extras</span>
          <Link to="/studio/workspace" onClick={close}>
            Workspace
          </Link>
          <Link to="/studio/analytics" onClick={close}>
            Analytics
          </Link>
          {isSuperadmin && (
            <Link to="/studio/users" onClick={close}>
              Users
            </Link>
          )}
          <button type="button" className="studio-mobile-logout" onClick={signOut}>
            Log out
          </button>
        </div>
      )}
    </header>
  );
}
