import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  FileSpreadsheet,
  FileText,
  Layers,
  Mail,
  Search,
  ShieldCheck,
} from "lucide-react";
import { fetchMe } from "../lib/api";
import "./LandingPage.css";
import LogoMark from "../components/LogoMark";

const SOURCES = [
  "Remotive",
  "Arbeitnow",
  "Himalayas",
  "Remote OK",
  "Jobicy",
  "We Work Remotely",
  "Working Nomads",
  "Naukri",
];

export default function LandingPage() {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchMe()
      .then(() => alive && setSignedIn(true))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="landing" data-theme="ember">
      <header className="landing-nav">
        <div className="landing-shell landing-nav-inner">
          <Link to="/" className="landing-brand">
            <LogoMark className="landing-mark" />
            Portfolio <span>Jobs</span>
          </Link>
          <nav className="landing-links" aria-label="Main">
            <a href="#how">How it works</a>
            <a href="#internships">Internships</a>
            <a href="#digests">Email digests</a>
            <Link to="/portfolio">Portfolio</Link>
            {signedIn ? (
              <Link to="/studio" className="landing-btn landing-btn-dark">
                Open workspace <ArrowRight size={14} />
              </Link>
            ) : (
              <Link to="/login" className="landing-btn landing-btn-dark">
                Sign in <ArrowRight size={14} />
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main>
        <section className="landing-hero">
          <div className="landing-shell">
            <span className="landing-kicker">Job search · resumes · portfolios</span>
            <h1>
              A job search built on
              <br />
              your actual work.
            </h1>
            <p className="landing-lede">
              Upload a resume once. This app reads it, scans live job boards, ranks roles by
              evidence, and prepares the cover letter and application kit. It does not invent
              employers, dates, metrics or skills.
            </p>
            <div className="landing-actions">
              <Link to="/studio" className="landing-btn landing-btn-accent">
                Open job search <ArrowRight size={15} />
              </Link>
              <Link to="/portfolio" className="landing-btn landing-btn-ghost">
                View the portfolio
              </Link>
            </div>
            <p className="landing-note">
              Private workspace · scheduled Excel digests · applications submitted by you
            </p>

            <div className="landing-pipeline" aria-label="How the search works">
              <div>
                <span>01</span>
                <strong>Resume</strong>
                <em>Work history, skills, projects</em>
              </div>
              <div>
                <span>02</span>
                <strong>Live boards</strong>
                <em>Eight public sources + Naukri</em>
              </div>
              <div>
                <span>03</span>
                <strong>Ranked shortlist</strong>
                <em>Match score, gaps, reasons</em>
              </div>
              <div>
                <span>04</span>
                <strong>Application kit</strong>
                <em>Cover letter + apply link</em>
              </div>
            </div>
          </div>
        </section>

        <section className="landing-section" id="how">
          <div className="landing-shell landing-split">
            <div>
              <span className="landing-label">What it does</span>
              <h2>Search first. Apply with evidence.</h2>
            </div>
            <div className="landing-steps">
              <article>
                <Search size={18} />
                <div>
                  <h3>Read the resume</h3>
                  <p>
                    Parses sections, roles, dates, skills and projects. Scanned PDFs must be
                    OCR’d first; the app says so instead of guessing.
                  </p>
                </div>
              </article>
              <article>
                <Layers size={18} />
                <div>
                  <h3>Scan live roles</h3>
                  <p>
                    Queries {SOURCES.join(", ")} in parallel, then filters by location,
                    seniority and remote preferences.
                  </p>
                </div>
              </article>
              <article>
                <FileText size={18} />
                <div>
                  <h3>Rank and prepare</h3>
                  <p>
                    Scores each role against real evidence, lists missing requirements as gaps,
                    and writes a role-specific cover letter.
                  </p>
                </div>
              </article>
            </div>
          </div>
        </section>

        <section className="landing-section landing-internships" id="internships">
          <div className="landing-shell landing-split">
            <div>
              <span className="landing-label">Internships</span>
              <h2>First roles, filtered properly.</h2>
              <p className="landing-copy">
                Turn on <b>Internships only</b> to keep intern, trainee, graduate and fresher
                titles. Location, remote and resume matching still apply, so the list is short
                rather than padded.
              </p>
              <div className="landing-truth-actions">
                <Link to="/studio?internships=1" className="landing-btn landing-btn-accent">
                  Search internships <ArrowRight size={15} />
                </Link>
              </div>
            </div>
            <div className="landing-intern-list">
              {[
                ["Internship", "Intern, summer intern, industrial trainee"],
                ["Trainee", "Graduate trainee, apprentice, management trainee"],
                ["Graduate / fresher", "Graduate engineer, fresher, entry-level"],
                ["Direct portals", "Naukri Campus, Internshala and Unstop links in the search view"],
              ].map(([title, detail]) => (
                <div key={title}>
                  <strong>{title}</strong>
                  <span>{detail}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-section landing-digests" id="digests">
          <div className="landing-shell landing-split">
            <div>
              <span className="landing-label">Scheduled digests</span>
              <h2>One Excel sheet, in the evening.</h2>
              <p className="landing-copy">
                Save a search as an alert. It re-runs on your schedule, drops roles already
                sent, and emails an Excel sheet to the address on the resume. Best match is the
                top row. Every row has a clickable apply link.
              </p>
              <ul className="landing-checks">
                <li>
                  <Check size={14} /> Every 1–24 hours; delivery held for 6–9pm IST
                </li>
                <li>
                  <Check size={14} /> Match %, company, location, source and skill gaps
                </li>
                <li>
                  <Check size={14} /> Applications stay manual — no silent submissions
                </li>
              </ul>
            </div>
            <div className="landing-sheet" aria-label="Example digest contents">
              <div className="landing-sheet-head">
                <FileSpreadsheet size={16} />
                <span>New job matches</span>
                <Mail size={14} />
              </div>
              {[
                ["92%", "Senior Cloud Security Engineer", "Remote · Naukri"],
                ["88%", "Platform Engineer", "Bengaluru · Remotive"],
                ["81%", "DevOps Engineer", "Remote · We Work Remotely"],
                ["76%", "Infrastructure Engineer", "Remote · Himalayas"],
              ].map(([match, title, meta]) => (
                <div className="landing-row" key={title}>
                  <span>{match}</span>
                  <div>
                    <strong>{title}</strong>
                    <em>{meta}</em>
                  </div>
                  <ArrowUpRight size={13} />
                </div>
              ))}
              <p>Example layout, not live results.</p>
            </div>
          </div>
        </section>

        <section className="landing-section">
          <div className="landing-shell landing-split">
            <div>
              <span className="landing-label">Extras</span>
              <h2>Portfolio and resume tools.</h2>
              <p className="landing-copy">
                Job search is the main workspace. Two secondary tools sit behind it for
                publishing a portfolio or tailoring a resume to one description.
              </p>
            </div>
            <div className="landing-extra-grid">
              <Link to="/studio/resume" className="landing-extra">
                <span>Extra 01</span>
                <h3>Resume builder</h3>
                <p>Tailor one resume to one job description without adding unsupported claims.</p>
                <em>Open resume builder <ArrowRight size={12} /></em>
              </Link>
              <Link to="/studio/portfolio" className="landing-extra">
                <span>Extra 02</span>
                <h3>Portfolio builder</h3>
                <p>Turn the same resume into a public 3D portfolio with a grounded chat twin.</p>
                <em>Open portfolio builder <ArrowRight size={12} /></em>
              </Link>
            </div>
          </div>
        </section>

        <section className="landing-section landing-truth">
          <div className="landing-shell landing-split">
            <div>
              <span className="landing-label">Rules</span>
              <h2>No invented experience.</h2>
            </div>
            <div className="landing-truth-body">
              <p>
                Employers, dates, projects and metrics come from the resume you provide. Missing
                job requirements are shown as gaps, not inserted as claims. The public portfolio
                only exposes what you publish; resume text, vectors and ATS analysis stay private.
              </p>
              <div className="landing-truth-actions">
                <Link to="/studio" className="landing-btn landing-btn-accent">
                  Start with a resume <ArrowRight size={15} />
                </Link>
                <Link to="/portfolio" className="landing-btn landing-btn-ghost">
                  See a public portfolio
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-shell">
          <span>Portfolio Jobs · resume-grounded job search</span>
          <div>
            <Link to="/login">Sign in</Link>
            <Link to="/portfolio">Portfolio</Link>
            <a href="#how">How it works</a>
          </div>
        </div>
        <div className="landing-shell landing-sources">
          <ShieldCheck size={12} />
          Live sources: {SOURCES.join(" · ")}
        </div>
      </footer>
    </div>
  );
}
