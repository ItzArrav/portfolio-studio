import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { analyzeResume, buildRag, generateProfile, hasLlm } from "../server/rag.js";
import {
  deleteProfile,
  initStore,
  insertProfile,
  listProfiles,
  setHome,
  updateProfile,
} from "../server/store.js";
import type { Domain, Theme } from "../src/shared/profile.js";

const DEMOS: {
  file: string;
  slug: string;
  direction: Domain;
  theme: Theme;
  home: boolean;
}[] = [
  {
    file: "public/sample-resume.txt",
    slug: "demo",
    direction: "ai",
    theme: "ember",
    home: true,
  },
  {
    file: "public/sample-cloud-resume.txt",
    slug: "demo-cloud",
    direction: "cloud",
    theme: "aurora",
    home: false,
  },
];

async function main() {
  await initStore();
  for (const p of listProfiles().filter((p) => p.demo)) {
    await deleteProfile(p.id);
    console.log(`removed old demo ${p.slug}`);
  }

  for (const demo of DEMOS) {
    const text = fs.readFileSync(path.resolve(demo.file), "utf8");
    console.log(`\nanalysing ${demo.file} as ${demo.direction} (llm=${hasLlm()})…`);

    const profile = await generateProfile(text, demo.direction);
    profile.theme = demo.theme;
    const analysis = analyzeResume(text, profile);
    const { chunks } = await buildRag(text);
    const words = text.split(/\s+/).filter(Boolean).length;

    const stored = await insertProfile({
      profile,
      analysis,
      rag: chunks,
      resumeText: text,
      file: path.basename(demo.file),
      owner: process.env.AUTH_USERNAME || "Cool_Arrav",
      words,
      demo: true,
    });

    await updateProfile(stored.id, {
      published: true,
      slug: demo.slug,
      theme: demo.theme,
    });
    if (demo.home) await setHome(demo.slug);

    console.log(
      `✓ ${demo.slug} · ${profile.identity.name} · focus=${profile.focus.domain} (${profile.focus.label}) · ATS ${analysis.ats} · ${chunks.length} chunks`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
