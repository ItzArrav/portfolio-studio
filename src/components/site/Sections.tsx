import { useState, type ReactNode } from "react";
import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  BadgeCheck,
  Bot,
  Code2,
  ExternalLink,
  Gauge,
  Layers,
  Mail,
  MapPin,
  PenTool,
  Plus,
  Rocket,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import type { PublicProfile } from "../../shared/profile";
import { submitLead } from "../../lib/api";
import { copyFor, focusOf } from "../../lib/domain";
import { scrollToId } from "../../lib/scroll";
import { Reveal, TiltCard } from "../ui";

const ICONS: Record<string, LucideIcon> = {
  code: Code2,
  sparkles: Sparkles,
  layers: Layers,
  gauge: Gauge,
  bot: Bot,
  pen: PenTool,
  rocket: Rocket,
};

function SectionHead({
  index,
  eyebrow,
  title,
  copy,
}: {
  index: string;
  eyebrow: string;
  title: ReactNode;
  copy?: string;
}) {
  return (
    <div className="section-head">
      <Reveal className="section-head-left">
        <span className="eyebrow">
          <span className="eyebrow-num">{index}</span> {eyebrow}
        </span>
        <h2 className="display section-title">{title}</h2>
      </Reveal>
      {copy && (
        <Reveal delay={0.12} className="section-head-right">
          <p>{copy}</p>
        </Reveal>
      )}
    </div>
  );
}

export function FocusBand({ profile }: { profile: PublicProfile }) {
  const focus = focusOf(profile);
  const Icon = focus.icon;
  return (
    <section className="focus-band" aria-label="Specialisation">
      <div className="shell focus-band-inner">
        <div className="focus-identity">
          <span className="focus-icon">
            <Icon size={20} strokeWidth={1.6} />
          </span>
          <div>
            <span className="eyebrow">
              <span className="eyebrow-num">00</span> Specialisation
            </span>
            <h2 className="focus-label">{focus.label}</h2>
          </div>
        </div>
        <p className="focus-statement">{focus.statement}</p>
        <div className="focus-keywords">
          {focus.keywords.slice(0, 5).map((keyword) => (
            <span className="pill" key={keyword}>
              {keyword}
            </span>
          ))}
        </div>
        {profile.certifications.length > 0 && (
          <div className="focus-certs">
            <BadgeCheck size={13} />
            <span>Certified</span> {profile.certifications.join(" · ")}
          </div>
        )}
      </div>
    </section>
  );
}

export function Services({ profile }: { profile: PublicProfile }) {
  const copy = copyFor(focusOf(profile).domain);
  return (
    <section className="section services" id="services">
      <div className="shell">
        <SectionHead
          index="01"
          eyebrow="Services"
          title={
            <>
              {copy.services.a}
              <br />
              <em>{copy.services.b}</em>
            </>
          }
          copy={copy.services.copy}
        />

        <div className="service-grid">
          {profile.services.map((service, i) => {
            const Icon = ICONS[service.icon] || Sparkles;
            return (
              <Reveal key={service.title} delay={i * 0.09}>
                <TiltCard className="service-card">
                  <div className="card-spot" aria-hidden="true" />
                  <div className="service-top">
                    <span className="service-icon">
                      <Icon size={21} strokeWidth={1.6} />
                    </span>
                    <span className="service-number">0{i + 1}</span>
                  </div>
                  <h3>{service.title}</h3>
                  <p className="service-desc">{service.description}</p>
                  <ul className="service-list">
                    {service.deliverables.map((item) => (
                      <li key={item}>
                        <span className="tick" /> {item}
                      </li>
                    ))}
                  </ul>
                  <div className="service-foot">
                    <span className="service-for">{service.idealFor}</span>
                    <button className="text-link" onClick={() => scrollToId("contact")}>
                      Start here <ArrowRight size={15} />
                    </button>
                  </div>
                </TiltCard>
              </Reveal>
            );
          })}
        </div>

        <Reveal delay={0.15}>
          <div className="services-foot">
            <p>
              <span className="pulse-dot" />
              Currently taking on {profile.availability.toLowerCase()}.
            </p>
            <button className="text-link" onClick={() => scrollToId("contact")}>
              Tell me about your project <ArrowUpRight size={16} />
            </button>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function SplitSummary({ text }: { text: string }) {
  const paragraphs = text.split(/\n{2,}/).filter(Boolean);
  return (
    <>
      {paragraphs.map((p, i) => (
        <p className={i === 0 ? "about-lede" : ""} key={i}>
          {p}
        </p>
      ))}
    </>
  );
}

export function About({ profile }: { profile: PublicProfile }) {
  const copy = copyFor(focusOf(profile).domain);
  const initials = profile.identity.name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <section className="section about" id="about">
      <div className="shell about-grid">
        <div className="about-sticky">
          <Reveal>
            <span className="eyebrow">
              <span className="eyebrow-num">03</span> About
            </span>
            <h2 className="display section-title">
              {copy.about.a}
              <br />
              <em>{copy.about.b}</em>
            </h2>
          </Reveal>

          <Reveal delay={0.12}>
            <div className="profile-plate">
              <div className="plate-rings" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <div className="plate-monogram">{initials}</div>
              <div className="plate-info">
                <strong>{profile.identity.name}</strong>
                <span>{profile.identity.headline}</span>
              </div>
              <div className="plate-foot">
                <span>
                  <MapPin size={12} /> {profile.identity.location || "Remote"}
                </span>
                <span className="plate-status">
                  <span className="pulse-dot" /> Open
                </span>
              </div>
            </div>
          </Reveal>
        </div>

        <div className="about-body">
          <Reveal>
            <div className="about-copy">
              <SplitSummary text={profile.identity.summary} />
            </div>
          </Reveal>

          {profile.strengths.length > 0 && (
            <div className="strength-grid">
              {profile.strengths.map((s, i) => (
                <Reveal key={s.title} delay={0.06 * i}>
                  <div className="strength">
                    <span className="strength-num">0{i + 1}</span>
                    <h3>{s.title}</h3>
                    <p>{s.description}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          )}

          <Reveal delay={0.08}>
            <div className="skills-block">
              <div className="skills-head">
                <h3>{copy.toolkit}</h3>
                <span className="mono">{profile.skills.primary.length + profile.skills.secondary.length} tools</span>
              </div>
              <div className="skill-primary">
                {profile.skills.primary.map((skill) => (
                  <span className="pill pill-lg" key={skill}>
                    {skill}
                  </span>
                ))}
              </div>

              <div className="skill-groups">
                {profile.skills.groups.map((group) => (
                  <div className="skill-group" key={group.name}>
                    <span className="skill-group-name">{group.name}</span>
                    <div className="skill-tags">
                      {group.items.map((item) => (
                        <span className="pill" key={item}>
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {profile.skills.secondary.length > 0 && (
                <p className="skill-also">
                  <span>Also fluent in</span> {profile.skills.secondary.join(" · ")}
                </p>
              )}
            </div>
          </Reveal>

          {(profile.industries.length > 0 ||
            profile.education.length > 0 ||
            profile.certifications.length > 0) && (
            <Reveal delay={0.1}>
              <div className="about-facts">
                {profile.industries.length > 0 && (
                  <div className="fact">
                    <span className="fact-label">Industries</span>
                    <p>{profile.industries.join(" · ")}</p>
                  </div>
                )}
                {profile.education.map((ed) => (
                  <div className="fact" key={ed.school}>
                    <span className="fact-label">Education</span>
                    <p>
                      {ed.degree}
                      {ed.degree && ed.school ? " · " : ""}
                      {ed.school}
                      {ed.period ? ` · ${ed.period}` : ""}
                    </p>
                  </div>
                ))}
                {profile.certifications.length > 0 && (
                  <div className="fact">
                    <span className="fact-label">Certifications</span>
                    <p>{profile.certifications.join(" · ")}</p>
                  </div>
                )}
              </div>
            </Reveal>
          )}
        </div>
      </div>
    </section>
  );
}

export function Experience({ profile }: { profile: PublicProfile }) {
  if (!profile.experience.length) return null;
  const copy = copyFor(focusOf(profile).domain);
  return (
    <section className="section experience" id="experience">
      <div className="shell">
        <SectionHead
          index="04"
          eyebrow="Experience"
          title={
            <>
              {copy.experience.a}
              <br />
              <em>{copy.experience.b}</em>
            </>
          }
          copy={copy.experience.copy}
        />

        <div className="exp-list">
          {profile.experience.map((job, i) => (
            <Reveal key={`${job.company}-${job.period}-${i}`} delay={i * 0.04}>
              <article className="exp-item">
                <div className="exp-period">
                  <span className="mono">{job.period}</span>
                  {job.location && <span className="exp-location">{job.location}</span>}
                </div>
                <div className="exp-main">
                  <div className="exp-heading">
                    <h3>{job.role}</h3>
                    <span className="exp-company">{job.company}</span>
                  </div>
                  {job.summary && <p className="exp-summary">{job.summary}</p>}
                  {job.highlights.length > 0 && (
                    <ul className="exp-highlights">
                      {job.highlights.map((h) => (
                        <li key={h}>
                          <span className="exp-arrow">↗</span>
                          {h}
                        </li>
                      ))}
                    </ul>
                  )}
                  {job.tech.length > 0 && (
                    <div className="exp-tech">
                      {job.tech.map((t) => (
                        <span className="tech" key={t}>
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Work({ profile }: { profile: PublicProfile }) {
  const copy = copyFor(focusOf(profile).domain);
  const hasProjects = profile.projects.length > 0;
  const outcomes = profile.experience.flatMap((e) =>
    e.highlights.slice(0, 2).map((h) => ({ text: h, company: e.company, role: e.role })),
  ).slice(0, 3);

  if (!hasProjects && !outcomes.length) return null;

  return (
    <section className="section work" id="work">
      <div className="shell">
        <SectionHead
          index="02"
          eyebrow={hasProjects ? "Selected work" : "Selected outcomes"}
          title={
            <>
              {copy.work.a}
              <br />
              <em>{copy.work.b}</em>
            </>
          }
          copy={copy.work.copy}
        />

        {hasProjects ? (
          <div className={`project-grid ${profile.projects.length === 1 ? "is-single" : ""}`}>
            {profile.projects.map((project, i) => {
              const card = (
                <TiltCard className={`project-card cover-${project.cover || "aurora"}`} strength={5}>
                  <div className="project-cover">
                    <span className="cover-grid" aria-hidden="true" />
                    <span className="cover-orbit" aria-hidden="true" />
                    <span className="cover-glyph">{project.name.slice(0, 2).toUpperCase()}</span>
                    <span className="cover-index">0{i + 1}</span>
                    <span className="cover-arrow">
                      <ArrowUpRight size={20} />
                    </span>
                  </div>
                  <div className="project-info">
                    <div className="project-title-row">
                      <h3>{project.name}</h3>
                      <span className="mono">{project.year}</span>
                    </div>
                    <p>{project.tagline || project.description}</p>
                    <div className="project-tech">
                      {project.tech.slice(0, 5).map((t) => (
                        <span className="tech" key={t}>
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                </TiltCard>
              );
              return (
                <Reveal key={`${project.name}-${i}`} delay={i * 0.08} className="project-cell">
                  {project.link ? (
                    <a href={project.link} target="_blank" rel="noreferrer noopener" className="project-link">
                      {card}
                    </a>
                  ) : (
                    card
                  )}
                </Reveal>
              );
            })}
          </div>
        ) : (
          <div className="outcome-list">
            {outcomes.map((o, i) => (
              <Reveal key={o.text} delay={i * 0.07}>
                <div className="outcome-row">
                  <span className="mono">0{i + 1}</span>
                  <p>{o.text}</p>
                  <span className="outcome-company">
                    {o.role} · {o.company}
                  </span>
                </div>
              </Reveal>
            ))}
          </div>
        )}

        <Reveal delay={0.12}>
          <div className="work-foot">
            <p>Want the walkthrough, including what I'd do differently?</p>
            <button className="text-link" onClick={() => scrollToId("contact")}>
              Ask me anything <ArrowRight size={16} />
            </button>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

export function Process({ profile }: { profile: PublicProfile }) {
  if (!profile.process.length) return null;
  return (
    <section className="section process" id="process">
      <div className="shell">
        <SectionHead
          index="05"
          eyebrow="Process"
          title={
            <>
              No black boxes.
              <br />
              <em>Just steady progress.</em>
            </>
          }
          copy="A simple, predictable way of working so you always know what's happening, what's next and what it costs."
        />
        <div className="process-grid">
          {profile.process.map((step, i) => (
            <Reveal key={step.title} delay={i * 0.08}>
              <div className="process-step">
                <div className="process-top">
                  <span className="process-num">0{i + 1}</span>
                  <span className="process-line" aria-hidden="true" />
                </div>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Faq({ profile }: { profile: PublicProfile }) {
  if (!profile.faq.length) return null;
  return (
    <section className="section faq" id="faq">
      <div className="shell faq-grid">
        <Reveal className="faq-head">
          <span className="eyebrow">
            <span className="eyebrow-num">06</span> FAQ
          </span>
          <h2 className="display section-title">
            The things
            <br />
            <em>clients ask.</em>
          </h2>
          <p>Still curious? Ask the AI twin or send a note.</p>
        </Reveal>
        <div className="faq-list">
          {profile.faq.map((item, i) => (
            <Reveal key={item.q} delay={i * 0.04}>
              <details className="faq-item">
                <summary>
                  <span className="faq-q">{item.q}</span>
                  <span className="faq-icon">
                    <Plus size={18} />
                  </span>
                </summary>
                <p>{item.a}</p>
              </details>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

function LeadForm({ profile }: { profile: PublicProfile }) {
  const [form, setForm] = useState({ name: "", email: "", budget: "", message: "" });
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("sending");
    setError("");
    try {
      await submitLead({ ...form, slug: profile.slug });
      setStatus("sent");
    } catch (err) {
      setError((err as Error).message);
      setStatus("error");
    }
  }

  if (status === "sent") {
    return (
      <div className="lead-form lead-success">
        <span className="lead-check">
          <BadgeCheck size={26} />
        </span>
        <h3>Message received.</h3>
        <p>
          Thanks, {form.name.split(" ")[0]}. I'll get back to you within one business day at{" "}
          <strong>{form.email}</strong>.
        </p>
        <button className="text-link" onClick={() => setStatus("idle")}>
          Send another note <ArrowRight size={15} />
        </button>
      </div>
    );
  }

  return (
    <form className="lead-form" onSubmit={onSubmit}>
      <div className="field-row">
        <label className="field">
          <span>Your name</span>
          <input
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Ada Lovelace"
          />
        </label>
        <label className="field">
          <span>Email</span>
          <input
            required
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            placeholder="ada@company.com"
          />
        </label>
      </div>
      <label className="field">
        <span>Project budget</span>
        <select value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })}>
          <option value="">Select a range</option>
          <option>Under $2,000</option>
          <option>$2,000 – $5,000</option>
          <option>$5,000 – $10,000</option>
          <option>$10,000+</option>
          <option>Not sure yet</option>
        </select>
      </label>
      <label className="field">
        <span>What are we building?</span>
        <textarea
          required
          rows={4}
          value={form.message}
          onChange={(e) => setForm({ ...form, message: e.target.value })}
          placeholder="A sentence or two about the product, the problem and your timeline."
        />
      </label>
      {status === "error" && <p className="field-error">{error}</p>}
      <div className="lead-submit">
        <button type="submit" className="btn btn-accent btn-lg" disabled={status === "sending"}>
          {status === "sending" ? "Sending…" : "Send project brief"}
          <ArrowUpRight size={17} />
        </button>
        <span>Replies within one business day.</span>
      </div>
    </form>
  );
}

export function Contact({ profile }: { profile: PublicProfile }) {
  return (
    <section className="section contact" id="contact">
      <div className="contact-aura" aria-hidden="true" />
      <div className="shell">
        <Reveal>
          <span className="eyebrow">
            <span className="eyebrow-num">07</span> Contact
          </span>
          <h2 className="display contact-title">
            Have something
            <br />
            <em>in mind?</em>
          </h2>
        </Reveal>

        <div className="contact-grid">
          <Reveal delay={0.08} className="contact-copy">
            <p>
              I take on a small number of freelance projects at a time so each one gets proper attention.
              Tell me what you're building — even if it's still a sketch.
            </p>
            {profile.identity.email && (
              <a className="contact-email" href={`mailto:${profile.identity.email}`}>
                <Mail size={20} />
                {profile.identity.email}
                <ArrowUpRight size={18} />
              </a>
            )}
            <div className="contact-details">
              <div>
                <span className="fact-label">Based in</span>
                <p>
                  <MapPin size={14} /> {profile.identity.location || "Remote, worldwide"}
                </p>
              </div>
              <div>
                <span className="fact-label">Typical reply</span>
                <p>Within 24 hours, Mon–Fri</p>
              </div>
            </div>
            {profile.identity.links.length > 0 && (
              <div className="contact-links">
                {profile.identity.links.map((link) => (
                  <a key={link.url} href={link.url} target="_blank" rel="noreferrer noopener">
                    {link.label} <ExternalLink size={13} />
                  </a>
                ))}
              </div>
            )}
          </Reveal>
          <Reveal delay={0.16}>
            <LeadForm profile={profile} />
          </Reveal>
        </div>
      </div>
    </section>
  );
}

export function Footer({ profile }: { profile: PublicProfile }) {
  return (
    <footer className="footer">
      <div className="shell footer-inner">
        <div className="footer-brand">
          <span className="brand-mark">
            <span className="brand-mark-core" />
          </span>
          <div>
            <strong>{profile.identity.name}</strong>
            <span>{profile.identity.headline}</span>
          </div>
        </div>

        <div className="footer-links">
          {profile.identity.links.map((link) => (
            <a key={link.url} href={link.url} target="_blank" rel="noreferrer noopener">
              {link.label}
            </a>
          ))}
          {profile.identity.email && <a href={`mailto:${profile.identity.email}`}>Email</a>}
          <a href="/studio">Portfolio Studio</a>
        </div>

        <div className="footer-meta">
          <span>© {new Date().getFullYear()} {profile.identity.name}</span>
          <span className="footer-credit">
            {profile.demo ? "Demo profile built from a sample resume" : "Resume-grounded portfolio"} ·{" "}
            <a href="/studio">LangChain RAG</a>
          </span>
          <button className="back-top" onClick={() => scrollToId("top")} aria-label="Back to top">
            <ArrowUp size={16} />
          </button>
        </div>
      </div>
    </footer>
  );
}
