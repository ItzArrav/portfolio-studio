import { useEffect, useMemo, useState } from "react";
import type { PublicProfile, Theme } from "../shared/profile";
import { THEMES, THEME_META } from "../shared/profile";
import Nav from "../components/site/Nav";
import Hero from "../components/site/Hero";
import {
  About,
  Contact,
  Experience,
  Faq,
  FocusBand,
  Footer,
  Process,
  Services,
  Work,
} from "../components/site/Sections";
import AIChat from "../components/site/AIChat";
import Cursor from "../components/Cursor";
import { ScrollProgress, useSectionObserver } from "../components/ui";
import { initSmoothScroll } from "../lib/scroll";

export default function PortfolioPage({
  profile,
  mode = "home",
}: {
  profile: PublicProfile;
  mode?: "home" | "slug";
}) {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved = localStorage.getItem(`theme:${profile.slug}`) as Theme | null;
      if (saved && THEMES.includes(saved)) return saved;
    } catch {
      /* ignore */
    }
    return profile.theme;
  });

  const sectionIds = useMemo(
    () => ["services", "work", "about", "experience", "process", "faq", "contact"].filter((id) => {
      if (id === "work") return profile.projects.length > 0 || profile.experience.length > 0;
      if (id === "process") return profile.process.length > 0;
      if (id === "faq") return profile.faq.length > 0;
      if (id === "about") return true;
      return true;
    }),
    [profile],
  );
  const active = useSectionObserver(sectionIds);

  useEffect(() => {
    const destroy = initSmoothScroll();
    return destroy;
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(`theme:${profile.slug}`, theme);
    } catch {
      /* ignore */
    }
  }, [theme, profile.slug]);

  useEffect(() => {
    window.scrollTo(0, 0);
    const title = profile.seo.title || `${profile.identity.name} — ${profile.identity.headline}`;
    const description = profile.seo.description || profile.identity.summary.slice(0, 158);
    document.title = title;
    const setMeta = (attr: "name" | "property", key: string, value: string) => {
      let el = document.querySelector(`meta[${attr}="${key}"]`);
      if (!el) {
        el = document.createElement("meta");
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.setAttribute("content", value);
    };
    setMeta("name", "description", description);
    setMeta("property", "og:title", title);
    setMeta("property", "og:description", description);
    setMeta("property", "og:type", "profile");
    setMeta("property", "og:url", window.location.href);
    setMeta("name", "twitter:card", "summary_large_image");
  }, [profile]);

  const meta = THEME_META[theme];
  const requestedTemplate = new URLSearchParams(window.location.search).get("template");
  const template =
    requestedTemplate === "editorial" ||
    requestedTemplate === "index" ||
    requestedTemplate === "poster" ||
    requestedTemplate === "gallery"
      ? requestedTemplate
      : profile.template || "editorial";

  return (
    <div
      className="portfolio-root"
      data-theme={theme}
      data-template={template}
      style={
        {
          "--accent-live": meta.accent,
          "--accent-2-live": meta.accent2,
        } as React.CSSProperties
      }
    >
      <div className="grain" aria-hidden="true" />
      <Cursor />
      <ScrollProgress />
      <Nav profile={profile} active={active} theme={theme} onTheme={setTheme} />
      <main>
        <Hero profile={profile} theme={theme} />
        {template === "editorial" && (
          <>
            <FocusBand profile={profile} />
            <Services profile={profile} />
            <Work profile={profile} />
            <About profile={profile} />
            <Experience profile={profile} />
            <Process profile={profile} />
            <Faq profile={profile} />
            <Contact profile={profile} />
          </>
        )}
        {template === "index" && (
          <>
            <Work profile={profile} />
            <Experience profile={profile} />
            <About profile={profile} />
            <Services profile={profile} />
            <Contact profile={profile} />
          </>
        )}
        {template === "poster" && (
          <>
            <Work profile={profile} />
            <About profile={profile} />
            <Experience profile={profile} />
            <Services profile={profile} />
            <Process profile={profile} />
            <Contact profile={profile} />
          </>
        )}
        {template === "gallery" && (
          <>
            <Work profile={profile} />
            <About profile={profile} />
            <Experience profile={profile} />
            <Services profile={profile} />
            <Contact profile={profile} />
          </>
        )}
      </main>
      <Footer profile={profile} />
      <AIChat profile={profile} />
    </div>
  );
}
