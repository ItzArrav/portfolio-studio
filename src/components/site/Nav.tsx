import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { Link } from "react-router-dom";
import type { PublicProfile, Theme } from "../../shared/profile";
import { THEMES, THEME_META } from "../../shared/profile";
import { scrollToId, scrollToTop } from "../../lib/scroll";

const LINKS = [
  { id: "services", label: "Services" },
  { id: "work", label: "Work" },
  { id: "experience", label: "Experience" },
  { id: "about", label: "About" },
];

export default function Nav({
  profile,
  active,
  theme,
  onTheme,
}: {
  profile: PublicProfile;
  active: string;
  theme: Theme;
  onTheme: (theme: Theme) => void;
}) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    document.body.classList.toggle("menu-open", open);
    return () => document.body.classList.remove("menu-open");
  }, [open]);

  const links = LINKS.filter(
    (link) => link.id !== "work" || profile.projects.length > 0 || profile.experience.length > 0,
  );

  const go = (id: string) => {
    setOpen(false);
    setTimeout(() => scrollToId(id), 50);
  };

  return (
    <>
      <header className={`nav ${scrolled ? "is-scrolled" : ""}`}>
        <div className="nav-inner shell">
          <div className="brand-group">
            <button className="brand" onClick={() => scrollToTop()} aria-label="Back to top">
              <span className="brand-mark">
                <span className="brand-mark-core" />
              </span>
              <span className="brand-name">{profile.identity.name}</span>
            </button>
            {profile.demo && (
              <Link to="/studio" className="demo-tag demo-tag-link">
                Demo<span className="demo-more"> · build yours</span>
              </Link>
            )}
          </div>

          <nav className="nav-links" aria-label="Primary">
            {links.map((link) => (
              <button
                key={link.id}
                className={`nav-link ${active === link.id ? "is-active" : ""}`}
                onClick={() => go(link.id)}
              >
                {link.label}
              </button>
            ))}
          </nav>

          <div className="nav-actions">
            <div className="theme-switch" role="group" aria-label="Colour theme">
              {THEMES.map((t) => (
                <button
                  key={t}
                  className={`theme-dot ${theme === t ? "is-active" : ""}`}
                  style={{ "--dot": THEME_META[t].accent } as React.CSSProperties}
                  onClick={() => onTheme(t)}
                  aria-label={`${THEME_META[t].label} theme`}
                  title={THEME_META[t].label}
                />
              ))}
            </div>
            <button className="btn btn-accent nav-cta" onClick={() => go("contact")}>
              Start a project <ArrowUpRight size={16} />
            </button>
            <button
              className="icon-btn nav-menu"
              onClick={() => setOpen((v) => !v)}
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
            >
              {open ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
      </header>

      <AnimatePresence>
        {open && (
          <motion.div
            className="mobile-menu"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
          >
            <div className="mobile-menu-inner shell">
              <p className="eyebrow">Navigate</p>
              {[...links, { id: "contact", label: "Contact" }].map((link, i) => (
                <motion.button
                  key={link.id}
                  className="mobile-link"
                  onClick={() => go(link.id)}
                  initial={{ opacity: 0, y: 22 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.05 + i * 0.05, duration: 0.4 }}
                >
                  <span className="mono-number">0{i + 1}</span>
                  {link.label}
                  <ArrowUpRight size={28} />
                </motion.button>
              ))}
              <div className="mobile-menu-foot">
                <a href={`mailto:${profile.identity.email}`}>{profile.identity.email}</a>
                <span>{profile.identity.location || "Remote, worldwide"}</span>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
