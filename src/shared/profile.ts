import { z } from "zod";

export const linkSchema = z.object({
  label: z.string(),
  url: z.string(),
});

/** The specialisation the whole site is art-directed around. */
export const DOMAINS = [
  "cloud",
  "ai",
  "data",
  "frontend",
  "backend",
  "mobile",
  "design",
  "security",
  "product",
  "fullstack",
] as const;

export type Domain = (typeof DOMAINS)[number];

export const DOMAIN_LABELS: Record<Domain, string> = {
  cloud: "Cloud & platform engineering",
  ai: "AI & applied ML",
  data: "Data & analytics engineering",
  frontend: "Frontend & interface engineering",
  backend: "Backend & systems engineering",
  mobile: "Mobile product engineering",
  design: "Product design & interaction",
  security: "Security & infrastructure",
  product: "Product engineering",
  fullstack: "Full-stack product engineering",
};

export const DOMAIN_STATEMENTS: Record<Domain, string> = {
  cloud:
    "I design, automate and operate cloud platforms that stay fast, observable and boring to run.",
  ai:
    "I take AI features from prototype to production with retrieval, evals and guardrails that hold up.",
  data:
    "I build data pipelines and interfaces that turn messy sources into decisions people trust.",
  frontend:
    "I build interfaces that feel instant, accessible and genuinely good to use.",
  backend:
    "I design backends that stay simple under load and easy for teams to change.",
  mobile:
    "I ship mobile products that feel native, fast and worth opening twice.",
  design:
    "I design interfaces and systems that make complex products feel obvious.",
  security:
    "I reduce security risk without slowing down the teams around it.",
  product:
    "I turn ambiguous product ideas into shipped software with measurable outcomes.",
  fullstack:
    "I build end-to-end products, from the first sketch to the production deploy.",
};

export const focusSchema = z.object({
  domain: z.enum(DOMAINS).default("fullstack").catch("fullstack"),
  label: z.string().default(""),
  keywords: z.array(z.string()).default([]),
  statement: z.string().default(""),
});

export const profileSchema = z.object({
  identity: z.object({
    name: z.string(),
    firstName: z.string().default(""),
    headline: z.string(),
    /** Hero sentence. Wrap the emphasised phrase in *asterisks*. */
    tagline: z.string(),
    summary: z.string(),
    location: z.string().default(""),
    email: z.string().default(""),
    links: z.array(linkSchema).default([]),
  }),
  roles: z.array(z.string()).default([]),
  availability: z.string().default("Available for select projects"),
  stats: z
    .array(z.object({ label: z.string(), value: z.string() }))
    .default([]),
  skills: z
    .object({
      primary: z.array(z.string()).default([]),
      secondary: z.array(z.string()).default([]),
      groups: z
        .array(z.object({ name: z.string(), items: z.array(z.string()) }))
        .default([]),
    })
    .default({ primary: [], secondary: [], groups: [] }),
  experience: z
    .array(
      z.object({
        company: z.string(),
        role: z.string(),
        period: z.string(),
        location: z.string().default(""),
        summary: z.string().default(""),
        highlights: z.array(z.string()).default([]),
        tech: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  projects: z
    .array(
      z.object({
        name: z.string(),
        tagline: z.string().default(""),
        description: z.string().default(""),
        tech: z.array(z.string()).default([]),
        link: z.string().default(""),
        year: z.string().default(""),
        cover: z.string().default("aurora"),
      }),
    )
    .default([]),
  education: z
    .array(
      z.object({
        school: z.string(),
        degree: z.string().default(""),
        period: z.string().default(""),
      }),
    )
    .default([]),
  certifications: z.array(z.string()).default([]),
  services: z
    .array(
      z.object({
        title: z.string(),
        description: z.string(),
        deliverables: z.array(z.string()).default([]),
        idealFor: z.string().default(""),
        icon: z.string().default("sparkles"),
      }),
    )
    .default([]),
  process: z
    .array(z.object({ title: z.string(), description: z.string() }))
    .default([]),
  faq: z.array(z.object({ q: z.string(), a: z.string() })).default([]),
  strengths: z
    .array(z.object({ title: z.string(), description: z.string() }))
    .default([]),
  industries: z.array(z.string()).default([]),
  seo: z
    .object({
      title: z.string().default(""),
      description: z.string().default(""),
      keywords: z.array(z.string()).default([]),
    })
    .default({ title: "", description: "", keywords: [] }),
  focus: focusSchema.default({
    domain: "fullstack",
    label: DOMAIN_LABELS.fullstack,
    keywords: [],
    statement: DOMAIN_STATEMENTS.fullstack,
  }),
  theme: z.enum(["ember", "aurora", "lime", "mono"]).default("ember").catch("ember"),
  template: z
    .enum(["editorial", "index", "poster", "gallery"])
    .default("editorial")
    .catch("editorial"),
});

export const analysisSchema = z.object({
  ats: z.number().min(0).max(100),
  scores: z.array(
    z.object({
      label: z.string(),
      value: z.number().min(0).max(100),
      note: z.string(),
    }),
  ),
  suggestions: z.array(z.string()),
  matchedKeywords: z.array(z.string()),
  missingKeywords: z.array(z.string()),
});

export const storedProfileSchema = profileSchema.extend({
  id: z.string(),
  slug: z.string(),
  owner: z.string().default(""),
  createdAt: z.string(),
  published: z.boolean().default(false),
  demo: z.boolean().default(false),
  analysis: analysisSchema,
  source: z.object({
    file: z.string(),
    words: z.number(),
    chunks: z.number(),
  }),
});

export type Profile = z.infer<typeof profileSchema>;
export type Analysis = z.infer<typeof analysisSchema>;
export type StoredProfile = z.infer<typeof storedProfileSchema>;
export type StudioProfile = Omit<StoredProfile, "rag" | "resumeText">;
export type PublicProfile = Omit<StudioProfile, "analysis" | "source">;

export type ChatMessage = { role: "user" | "assistant"; content: string };

export type PortfolioTemplate = "editorial" | "index" | "poster" | "gallery";

export const PORTFOLIO_TEMPLATES: {
  id: PortfolioTemplate;
  name: string;
  blurb: string;
}[] = [
  { id: "editorial", name: "Editorial", blurb: "Serif type, cinematic scenes, long-form story." },
  { id: "index", name: "Index", blurb: "Compact resume-like layout with a project ledger." },
  { id: "poster", name: "Poster", blurb: "Oversized type, graphic contrast, big covers." },
  { id: "gallery", name: "Gallery", blurb: "Project-first, image-led, minimal copy." },
];

export const THEMES = ["ember", "aurora", "lime", "mono"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_META: Record<
  Theme,
  { label: string; accent: string; accent2: string; orb: string }
> = {
  ember: { label: "Ember", accent: "#ff7a3d", accent2: "#ffc46b", orb: "#ff5c1f" },
  aurora: { label: "Aurora", accent: "#5ef2c0", accent2: "#8b7bff", orb: "#3df5c8" },
  lime: { label: "Lime", accent: "#d8ff45", accent2: "#4ade80", orb: "#ccff2e" },
  mono: { label: "Mono", accent: "#f1eee4", accent2: "#ff5436", orb: "#efe9d8" },
};
