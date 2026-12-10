import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  groupSkills,
  type ResumeFit,
  type TailoredResume,
} from "../src/shared/resume.js";

const execFileAsync = promisify(execFile);
const VENV_PYTHON = path.resolve("mcp/naukri/.venv/bin/python");
const PRINT_SCRIPT = path.resolve("server/print_resume.py");

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cleanLinks(resume: TailoredResume) {
  const seen = new Set<string>();
  return resume.header.links
    .map((link) => ({ ...link, url: link.url.trim() }))
    .filter((link) => /^https?:\/\/[a-z0-9-]+\.[a-z0-9.-]+/i.test(link.url))
    .filter((link) => {
      const key = link.url.toLowerCase().replace(/\/$/, "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4);
}

export function renderResumeHtml(resume: TailoredResume, fit?: ResumeFit): string {
  const links = cleanLinks(resume);
  const contact = [
    resume.header.email,
    resume.header.phone,
    resume.header.location,
    ...links.map((link) => link.url),
  ]
    .filter(Boolean)
    .map(escapeHtml)
    .join(" &nbsp;|&nbsp; ");

  const experience = resume.experience
    .map((role) => {
      const dates = [role.period, role.location].filter(Boolean).join(" · ");
      return `<div class="item">
        <div class="row"><strong>${escapeHtml(role.role || "Role")}</strong><span class="dates">${escapeHtml(dates)}</span></div>
        ${role.company ? `<div class="sub">${escapeHtml(role.company)}</div>` : ""}
        ${role.bullets.length ? `<ul>${role.bullets.map((bullet) => `<li>${escapeHtml(bullet)}</li>`).join("")}</ul>` : ""}
      </div>`;
    })
    .join("");

  const projects = resume.projects
    .map((project) => {
      const tech = project.tech.join(", ");
      return `<div class="item">
        <div class="row project"><strong>${escapeHtml(project.name)}</strong>${tech ? `<span class="tech">— ${escapeHtml(tech)}</span>` : ""}${project.link ? `<span class="dates">${escapeHtml(project.link.replace(/^https?:\/\//, ""))}</span>` : ""}</div>
        ${project.description ? `<p class="project-desc">${escapeHtml(project.description)}</p>` : ""}
        ${project.bullets.length ? `<ul>${project.bullets.map((bullet) => `<li>${escapeHtml(bullet)}</li>`).join("")}</ul>` : ""}
      </div>`;
    })
    .join("");

  const skillGroups = groupSkills(resume.coreSkills)
    .map(
      (group) =>
        `<p class="skill-group"><strong>${escapeHtml(group.label)}:</strong> ${escapeHtml(
          group.skills.join(", "),
        )}</p>`,
    )
    .join("");

  const bodySize = fit?.body ?? 10;
  const sectionGap = fit?.section ?? 6;
  const roleGap = fit?.roleGap ?? 5;
  const bulletGap = fit?.bulletGap ?? 2;
  const lineHeight = fit?.line ?? 1;
  const headingSize = fit?.heading ?? 11;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(resume.header.name || "Resume")} — Resume</title>
  <style>
    @page { size: A4 portrait; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #111; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: ${bodySize}pt; line-height: ${lineHeight}; }
    main { width: 100%; }
    h1 { margin: 0; font-size: 18pt; font-weight: 700; letter-spacing: -0.01em; }
    .headline { margin: 1pt 0 0; font-size: 9.5pt; font-weight: 600; }
    .contact { margin: 1pt 0 4pt; font-size: 8.5pt; line-height: 1; word-break: break-word; }
    section { margin-top: ${sectionGap}pt; }
    h2 {
      margin: 0 0 2pt; padding-bottom: 1pt; font-size: ${headingSize}pt; font-weight: 700;
      letter-spacing: 0.08em; text-transform: uppercase; border-bottom: 0.5pt solid #000;
    }
    p { margin: 0; }
    ul { margin: 0; padding-left: 0.15in; }
    li { margin: ${bulletGap}pt 0 0; font-size: ${bodySize}pt; line-height: ${lineHeight}; }
    .item { break-inside: avoid; }
    .item + .item { margin-top: ${roleGap}pt; }
    .row { display: flex; justify-content: space-between; align-items: baseline; gap: 8pt; }
    .row strong { font-size: ${bodySize + 0.5}pt; font-weight: 700; }
    .dates { margin-left: auto; font-size: 8.5pt; white-space: nowrap; }
    .sub { font-size: ${bodySize - 1}pt; margin-top: 1pt; }
    .project .tech { font-size: ${bodySize - 1}pt; flex: 1; }
    .project .dates { flex: 0 0 auto; }
    .project-desc { font-size: ${bodySize}pt; line-height: ${lineHeight}; margin: 1pt 0 0; }
    .skill-group { font-size: ${bodySize}pt; line-height: ${lineHeight}; }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>${escapeHtml(resume.header.name || "Your Name")}</h1>
      ${resume.headline ? `<p class="headline">${escapeHtml(resume.headline)}</p>` : ""}
      ${contact ? `<p class="contact">${contact}</p>` : ""}
    </header>
    ${resume.summary ? `<section><h2>Professional Summary</h2><p>${escapeHtml(resume.summary)}</p></section>` : ""}
    ${resume.coreSkills.length ? `<section><h2>Core Skills</h2>${skillGroups}</section>` : ""}
    ${experience ? `<section><h2>Experience</h2>${experience}</section>` : ""}
    ${projects ? `<section><h2>Projects</h2>${projects}</section>` : ""}
    ${resume.education.length ? `<section><h2>Education</h2><ul>${resume.education.map((entry) => `<li>${escapeHtml(entry)}</li>`).join("")}</ul></section>` : ""}
    ${resume.certifications.length ? `<section><h2>Certifications</h2><ul>${resume.certifications.map((entry) => `<li>${escapeHtml(entry)}</li>`).join("")}</ul></section>` : ""}
  </main>
</body>
</html>`;
}

export async function generateResumePdf(
  resume: TailoredResume,
  fit?: ResumeFit,
): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "resume-pdf-"));
  const htmlPath = path.join(dir, "resume.html");
  const pdfPath = path.join(dir, "resume.pdf");
  try {
    await fs.writeFile(htmlPath, renderResumeHtml(resume, fit), {
      encoding: "utf8",
      mode: 0o600,
    });
    await execFileAsync(VENV_PYTHON, [PRINT_SCRIPT, htmlPath, pdfPath], {
      timeout: 90_000,
      maxBuffer: 10 * 1024 * 1024,
      env: {
        ...process.env,
        HOME: process.env.HOME || "/opt/portfolio-studio",
      },
    });
    return await fs.readFile(pdfPath);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
