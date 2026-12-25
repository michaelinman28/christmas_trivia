// Writes a new pack of Christmas trivia questions into packs/ using the Anthropic API.
//
//   ANTHROPIC_API_KEY=... node scripts/generate-pack.mjs            ask the API for a pack
//   node scripts/generate-pack.mjs --from reply.json                build a pack from a saved reply
//
//   node scripts/generate-pack.mjs --from reply.json --check-from verdict.json   also apply a saved fact check
//
// Run by .github/workflows/new-questions.yml. Every question is checked for shape and
// against the questions the game already has, then sent back to the model for an
// independent fact check. Only questions that pass are written.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packsDir = path.join(root, "packs");
const COUNT = Number(process.env.QUESTION_COUNT || 20);
const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-6";

const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, "questions.js"), "utf8"), sandbox);
const categories = sandbox.window.CATEGORIES;
const indexFile = path.join(packsDir, "index.json");
const index = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, "utf8")) : [];
const existing = [...sandbox.window.QUESTIONS];
for (const file of index) {
  const pack = JSON.parse(fs.readFileSync(path.join(packsDir, file), "utf8"));
  existing.push(...(Array.isArray(pack) ? pack : pack.questions));
}

const key = (q) => String(q.q).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function clean(raw) {
  if (!raw || typeof raw !== "object") return null;
  const cat = String(raw.cat || "").trim().toLowerCase();
  const d = Number(raw.d);
  const q = String(raw.q || "").trim();
  const a = Array.isArray(raw.a) ? raw.a.map((x) => String(x ?? "").trim()) : [];
  if (!categories.some((c) => c.id === cat) || ![1, 2, 3].includes(d)) return null;
  if (q.length < 8 || q.length > 300 || a.length !== 4) return null;
  if (a.some((x) => !x || x.length > 140) || new Set(a.map((x) => x.toLowerCase())).size !== 4) return null;
  return { cat, d, q, a, fact: String(raw.fact || "").trim().slice(0, 320) };
}

const prompt = [
  `Write ${COUNT} new Christmas trivia questions for a family game show.`,
  "",
  "Return ONLY a JSON array, with no commentary and no code fences. Each item must look like this:",
  '{"cat": "movies", "d": 1, "q": "Question text?", "a": ["Correct answer", "Wrong answer", "Wrong answer", "Wrong answer"], "fact": "One short, interesting sentence about the answer."}',
  "",
  "Rules:",
  `- cat is one of: ${categories.map((c) => `${c.id} (${c.name})`).join(", ")}. Spread the questions evenly across them.`,
  "- d is the level: 1 easy (a child could get it), 2 medium, 3 hard. Mix the levels within every category.",
  "- a has exactly four different answers and the FIRST one is the correct one. Keep the wrong answers believable and about the same length as the right one.",
  "- Keep it family friendly. Do not quote song lyrics.",
  "",
  "Accuracy check. Do this for every question before you reply:",
  "1. Verify the correct answer against facts you are certain of.",
  "2. Confirm that none of the three wrong answers could also be argued to be correct, and that the question has only one right answer.",
  "3. Verify every name, date and number in the fact sentence the same way.",
  "4. Avoid anything disputed, legendary or that changes from year to year.",
  "5. Delete any question that fails a check. Do not keep a question you are unsure about.",
  "Only after every question has passed, return the JSON array.",
  "",
  "- Do not repeat or closely rephrase any of these existing questions:",
  ...existing.map((q) => `  - ${q.q}`),
].join("\n");

async function askApi(prompt) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({ model: MODEL, max_tokens: 8000, messages: [{ role: "user", content: prompt }] }),
  });
  if (!res.ok) throw new Error(`Anthropic API returned ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.content.filter((part) => part.type === "text").map((part) => part.text).join("");
}

const fromFlag = process.argv.indexOf("--from");
let reply;
if (fromFlag > 0) {
  reply = fs.readFileSync(process.argv[fromFlag + 1], "utf8");
} else if (process.env.ANTHROPIC_API_KEY) {
  reply = await askApi(prompt);
} else {
  console.log("ANTHROPIC_API_KEY is not set, so no questions were generated. Add it as a repository secret to turn this on.");
  process.exit(0);
}

const start = reply.indexOf("[");
const end = reply.lastIndexOf("]");
if (start < 0 || end <= start) throw new Error("The reply did not contain a JSON array.");
const have = new Set(existing.map(key));
const questions = [];
for (const raw of JSON.parse(reply.slice(start, end + 1))) {
  const q = clean(raw);
  if (!q || have.has(key(q))) continue;
  have.add(key(q));
  questions.push(q);
}

// Second pass: an independent fact check. Only questions the checker passes are kept.
const checkPrompt = (list) => [
  "You are a strict fact-checker for a family trivia game. Below is a JSON array of questions.",
  "In each one, the FIRST entry of \"a\" is claimed to be the correct answer and the other three are claimed to be wrong.",
  "",
  "A question passes only if ALL of these are true:",
  "- The first answer is definitely correct.",
  "- None of the other three answers could reasonably be argued to be correct too.",
  "- Every name, date and number in \"fact\" is accurate.",
  "- The question is not about something disputed or legendary presented as plain fact.",
  "If you have any doubt about a question, it fails.",
  "",
  "Return ONLY a JSON array of the zero-based positions of the questions that pass, for example [0, 2, 3]. No commentary.",
  "",
  JSON.stringify(list, null, 1),
].join("\n");

const checkFlag = process.argv.indexOf("--check-from");
let verdict = null;
if (checkFlag > 0) verdict = fs.readFileSync(process.argv[checkFlag + 1], "utf8");
else if (fromFlag < 0) verdict = await askApi(checkPrompt(questions));
if (verdict !== null) {
  const s = verdict.indexOf("["), e = verdict.lastIndexOf("]");
  if (s < 0 || e <= s) throw new Error("The fact check did not return a list, so nothing was written.");
  const passed = new Set(JSON.parse(verdict.slice(s, e + 1)).map(Number));
  const before = questions.length;
  const kept = questions.filter((_, i) => passed.has(i));
  questions.length = 0;
  questions.push(...kept);
  console.log(`Fact check: ${kept.length} of ${before} questions passed.`);
}

if (questions.length < 5) throw new Error(`Only ${questions.length} usable questions came back, so nothing was written.`);

const stamp = new Date().toISOString().slice(0, 10);
let file = `ai-${stamp}.json`;
for (let n = 2; index.includes(file); n++) file = `ai-${stamp}-${n}.json`;
fs.mkdirSync(packsDir, { recursive: true });
fs.writeFileSync(path.join(packsDir, file), JSON.stringify({ name: `AI pack ${stamp}`, model: MODEL, factChecked: verdict !== null, questions }, null, 2) + "\n");
fs.writeFileSync(indexFile, JSON.stringify([...index, file], null, 2) + "\n");
console.log(`Wrote ${questions.length} questions to packs/${file}`);
