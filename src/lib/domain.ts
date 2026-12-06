import {
  Boxes,
  BrainCircuit,
  Cloud,
  Code2,
  Database,
  Layers,
  PenTool,
  Server,
  ShieldCheck,
  Smartphone,
  type LucideIcon,
} from "lucide-react";
import type { Domain, PublicProfile } from "../shared/profile";
import { DOMAIN_LABELS, DOMAIN_STATEMENTS } from "../shared/profile";

export type SceneVariant = "orbit" | "cloud" | "neural" | "stack" | "design";

export const DOMAIN_META: Record<
  Domain,
  { icon: LucideIcon; scene: SceneVariant; short: string; keywords: string[] }
> = {
  cloud: {
    icon: Cloud,
    scene: "cloud",
    short: "Cloud & platform",
    keywords: ["AWS", "Kubernetes", "Terraform", "Observability"],
  },
  ai: {
    icon: BrainCircuit,
    scene: "neural",
    short: "AI & applied ML",
    keywords: ["RAG", "LangChain", "Evals", "LLM ops"],
  },
  data: {
    icon: Database,
    scene: "neural",
    short: "Data & analytics",
    keywords: ["SQL", "Pipelines", "Warehousing", "Analytics"],
  },
  frontend: {
    icon: Code2,
    scene: "stack",
    short: "Frontend",
    keywords: ["React", "TypeScript", "Design systems", "Performance"],
  },
  backend: {
    icon: Server,
    scene: "stack",
    short: "Backend",
    keywords: ["APIs", "PostgreSQL", "Distributed systems", "Reliability"],
  },
  mobile: {
    icon: Smartphone,
    scene: "stack",
    short: "Mobile",
    keywords: ["iOS", "Android", "React Native", "App store"],
  },
  design: {
    icon: PenTool,
    scene: "design",
    short: "Design",
    keywords: ["Product design", "Design systems", "Prototyping", "Motion"],
  },
  security: {
    icon: ShieldCheck,
    scene: "cloud",
    short: "Security",
    keywords: ["Threat modelling", "IAM", "Compliance", "DevSecOps"],
  },
  product: {
    icon: Layers,
    scene: "orbit",
    short: "Product",
    keywords: ["Discovery", "Roadmaps", "Delivery", "Analytics"],
  },
  fullstack: {
    icon: Boxes,
    scene: "orbit",
    short: "Full-stack",
    keywords: ["React", "Node.js", "PostgreSQL", "AWS"],
  },
};

export const DOMAIN_OPTIONS = (Object.keys(DOMAIN_LABELS) as Domain[]).map((value) => ({
  value,
  label: DOMAIN_LABELS[value],
}));

type SectionCopy = {
  services: { a: string; b: string; copy: string };
  work: { a: string; b: string; copy: string };
  about: { a: string; b: string };
  experience: { a: string; b: string; copy: string };
  toolkit: string;
};

const BASE: SectionCopy = {
  services: {
    a: "Three ways to",
    b: "work together.",
    copy: "Most projects start here. Pick the shape that fits, or tell me what you're stuck on and we'll scope it together.",
  },
  work: {
    a: "Built to solve",
    b: "a real problem.",
    copy: "A few things I've shipped, and what changed because of them. More detail in a call.",
  },
  about: { a: "The person", b: "behind the pixels." },
  experience: {
    a: "A track record,",
    b: "not a highlight reel.",
    copy: "The roles and outcomes that shaped how I build. Details available on request — or ask my AI twin.",
  },
  toolkit: "Core toolkit",
};

const COPY: Partial<Record<Domain, SectionCopy>> = {
  cloud: {
    services: {
      a: "Cloud problems,",
      b: "solved end to end.",
      copy: "Architecture, automation and operations — the unglamorous work that keeps products fast and online.",
    },
    work: {
      a: "Platforms and",
      b: "infrastructure shipped.",
      copy: "Systems I've designed, migrated and kept healthy under real traffic.",
    },
    about: { a: "The engineer", b: "behind the uptime." },
    experience: {
      a: "Platforms I've",
      b: "run and scaled.",
      copy: "The cloud, platform and reliability work behind the resume.",
    },
    toolkit: "Cloud toolkit",
  },
  ai: {
    services: {
      a: "AI products that",
      b: "hold up in production.",
      copy: "From the first prototype to retrieval, evals and a rollout you can trust.",
    },
    work: {
      a: "AI work that",
      b: "made it to production.",
      copy: "Applied AI projects with real users, real constraints and measurable outcomes.",
    },
    about: { a: "The builder", b: "behind the models." },
    experience: {
      a: "Where I've",
      b: "shipped AI.",
      copy: "The models, pipelines and products that made it out of the demo phase.",
    },
    toolkit: "AI toolkit",
  },
  data: {
    services: {
      a: "Data people can",
      b: "actually use.",
      copy: "Pipelines, models and interfaces that turn messy sources into decisions.",
    },
    work: {
      a: "Pipelines and",
      b: "products.",
      copy: "Data work that ends in a usable answer, not another dashboard nobody opens.",
    },
    about: { a: "The person", b: "behind the data." },
    experience: {
      a: "Where I've",
      b: "moved data.",
      copy: "The pipelines, warehouses and analytics work behind the resume.",
    },
    toolkit: "Data toolkit",
  },
  frontend: {
    services: {
      a: "Front ends that",
      b: "feel instant.",
      copy: "Fast, accessible interfaces built on real component systems, not one-off screens.",
    },
    work: {
      a: "Interfaces built",
      b: "to ship.",
      copy: "Products where the frontend carried the experience, not just the layout.",
    },
    about: { a: "The engineer", b: "behind the interface." },
    experience: {
      a: "Where I've",
      b: "shipped interfaces.",
      copy: "The frontend work, systems and performance wins behind the resume.",
    },
    toolkit: "Frontend toolkit",
  },
  backend: {
    services: {
      a: "Backends that",
      b: "don't flinch.",
      copy: "APIs and services designed for real load, clear ownership and easy change.",
    },
    work: {
      a: "Systems built",
      b: "to last.",
      copy: "Backend work measured in uptime, throughput and how little it needs babysitting.",
    },
    about: { a: "The engineer", b: "behind the systems." },
    experience: {
      a: "Where I've",
      b: "built systems.",
      copy: "The architecture, data and reliability work behind the resume.",
    },
    toolkit: "Backend toolkit",
  },
  mobile: {
    services: {
      a: "Apps people",
      b: "keep open.",
      copy: "Native-feeling mobile products built for the constraints of real devices.",
    },
    work: {
      a: "Apps shipped",
      b: "to stores.",
      copy: "Mobile products taken from idea to install to repeat use.",
    },
    about: { a: "The builder", b: "behind the app." },
    experience: {
      a: "Where I've",
      b: "shipped apps.",
      copy: "The mobile work and releases behind the resume.",
    },
    toolkit: "Mobile toolkit",
  },
  design: {
    services: {
      a: "Interfaces people",
      b: "remember using.",
      copy: "Product design that makes complex flows feel obvious — and worth paying for.",
    },
    work: {
      a: "Selected",
      b: "design work.",
      copy: "Interfaces, systems and prototypes shaped around real user problems.",
    },
    about: { a: "The designer", b: "behind the pixels." },
    experience: {
      a: "Where I've",
      b: "designed.",
      copy: "The teams and products shaped by the work behind the resume.",
    },
    toolkit: "Design toolkit",
  },
  security: {
    services: {
      a: "Systems that",
      b: "stay trustworthy.",
      copy: "Security engineering that reduces real risk without becoming a bottleneck.",
    },
    work: {
      a: "Security work",
      b: "that holds.",
      copy: "Hardening, reviews and controls that survive contact with production.",
    },
    about: { a: "The engineer", b: "behind the trust." },
    experience: {
      a: "Where I've",
      b: "reduced risk.",
      copy: "The security and compliance work behind the resume.",
    },
    toolkit: "Security toolkit",
  },
  product: {
    services: {
      a: "Products that",
      b: "earn their place.",
      copy: "Discovery to launch, with the judgement to cut what doesn't matter.",
    },
    work: {
      a: "Products taken",
      b: "from zero to one.",
      copy: "Selected product work with a clear problem, scope and outcome.",
    },
    about: { a: "The person", b: "behind the product." },
    experience: {
      a: "Where I've",
      b: "shipped product.",
      copy: "The product and engineering work behind the resume.",
    },
    toolkit: "Product toolkit",
  },
};

export function copyFor(domain: Domain): SectionCopy {
  return COPY[domain] || BASE;
}

export function focusOf(profile: PublicProfile) {
  const domain: Domain = profile.focus?.domain || "fullstack";
  return {
    ...DOMAIN_META[domain],
    domain,
    label: profile.focus?.label || DOMAIN_LABELS[domain],
    statement: profile.focus?.statement || DOMAIN_STATEMENTS[domain],
    keywords:
      profile.focus?.keywords?.length > 0
        ? profile.focus.keywords
        : DOMAIN_META[domain].keywords,
  };
}
