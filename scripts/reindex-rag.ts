import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { buildRag } from "../server/rag.js";

const file = path.resolve(process.env.DATA_DIR || "data", "db.json");
const raw = await fs.readFile(file, "utf8");
const db = JSON.parse(raw);
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await fs.writeFile(`${file}.bak-${stamp}`, raw);
console.log("backup:", `${file}.bak-${stamp}`);

for (const profile of db.profiles) {
  const text = String(profile.resumeText || "").trim();
  if (text.length < 120) {
    console.log(profile.slug, "skipped (no resume text)");
    continue;
  }
  const { chunks } = await buildRag(text);
  profile.rag = chunks;
  if (profile.source) profile.source.chunks = chunks.length;
  console.log(profile.slug, "->", chunks.length, "chunks");
}

await fs.writeFile(file, JSON.stringify(db));
console.log("reindexed", db.profiles.length, "profiles");
