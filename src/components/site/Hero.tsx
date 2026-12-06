import { Suspense, lazy, useEffect, useState } from "react";
import { ArrowUpRight, MapPin, Sparkles } from "lucide-react";
import type { PublicProfile, Theme } from "../../shared/profile";
import { THEME_META } from "../../shared/profile";
import { focusOf } from "../../lib/domain";
import { AccentText, Appear, Marquee } from "../ui";
import { scrollToId } from "../../lib/scroll";

const HeroScene = lazy(() => import("../three/HeroScene"));

function RoleRotator({ roles }: { roles: string[] }) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (roles.length < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % roles.length), 3200);
    return () => clearInterval(timer);
  }, [roles.length]);

  if (!roles.length) return null;
  return (
    <span className="role-rotator">
      <span className="role-rotator-label">Independent</span>
      <span className="role-rotator-window">
        <span className="role-roll" key={roles[index]}>
          {roles[index]}
        </span>
      </span>
    </span>
  );
}

export default function Hero({ profile, theme }: { profile: PublicProfile; theme: Theme }) {
  const sentences = profile.identity.summary.split(/(?<=[.!?])\s+/).filter(Boolean);
  const lede = sentences.slice(0, 2).join(" ").slice(0, 300);
  const skills = [...profile.skills.primary, ...profile.skills.secondary].slice(0, 12);
  const focus = focusOf(profile);
  const scene = focus.scene;
  const chips = [...focus.keywords, ...profile.skills.primary].slice(0, 3);
  const palette = THEME_META[theme];
  const longTagline =
    profile.identity.tagline.replace(/\*/g, "").length > 58 ||
    profile.identity.tagline.split(/\s+/).length > 10;

  return (
    <section className="hero" id="top">
      <div className="hero-atmosphere" aria-hidden="true">
        <div className="hero-glow hero-glow-a" />
        <div className="hero-glow hero-glow-b" />
        <div className="hero-lines" />
      </div>

      <div className="shell hero-inner">
        <div className="hero-copy">
          <Appear>
            <RoleRotator roles={profile.roles.length ? profile.roles : [profile.identity.headline]} />
          </Appear>

          <h1 className={`hero-title display ${longTagline ? "is-long" : ""}`}>
            <AccentText text={profile.identity.tagline} delay={0.08} stagger={0.045} />
          </h1>

          <Appear delay={0.5}>
            <p className="hero-lede">{lede}</p>
          </Appear>

          <Appear delay={0.62}>
            <div className="hero-actions">
              <button className="btn btn-accent btn-lg" onClick={() => scrollToId("contact")}>
                Start a project <ArrowUpRight size={18} />
              </button>
              <button className="btn btn-ghost btn-lg" onClick={() => scrollToId("work")}>
                See the work
              </button>
            </div>
          </Appear>

          <Appear delay={0.74}>
            <div className="hero-foot">
              <div className="hero-stats">
                {profile.stats.map((stat) => (
                  <div className="hero-stat" key={stat.label}>
                    <span className="hero-stat-value">{stat.value}</span>
                    <span className="hero-stat-label">{stat.label}</span>
                  </div>
                ))}
              </div>
              <div className="hero-meta">
                <span>
                  <MapPin size={13} /> {profile.identity.location || "Remote, worldwide"}
                </span>
                <span className="availability-pill">
                  <span className="pulse-dot" /> {profile.availability}
                </span>
              </div>
            </div>
          </Appear>
        </div>

        <div className="hero-visual">
          <div className="orb-frame">
            <Suspense fallback={<div className="orb-fallback" />}>
              <HeroScene
              key={`${theme}-${scene}`}
              variant={scene}
              className="hero-scene"
              accent={palette.accent}
              accent2={palette.accent2}
            />
            </Suspense>
          </div>

          <div className="floating-chip chip-a">
            <Sparkles size={14} />
            <span>{chips[0] || "Product engineering"}</span>
          </div>
          <div className="floating-chip chip-b">
            <span className="chip-index">01</span>
            <span>{chips[1] || "AI integration"}</span>
          </div>
          <div className="floating-chip chip-c">
            <span className="pulse-dot" />
            <span>{chips[2] || "Available worldwide"}</span>
          </div>

          <div className="orb-caption">
            <span className="mono">Portfolio / {new Date().getFullYear()}</span>
            <span className="mono">{profile.identity.name}</span>
          </div>
        </div>
      </div>

      <Marquee items={skills.length ? skills : ["Design", "Build", "Ship"]} className="hero-marquee" speed={46} />
    </section>
  );
}
