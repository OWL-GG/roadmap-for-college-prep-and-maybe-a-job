import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const required = [
  "index.html",
  "src/main.js",
  "src/styles.css",
  "src/app/storage.js",
  "src/app/state.js",
  "src/app/search.js",
  "src/app/schema.js",
  "src/app/analytics.js",
  "data/roadmap.json",
  "data/resources.json",
  "data/tracks/ai-ml.json",
  "data/tracks/cybersecurity.json",
  "data/tracks/fitness.json",
  "data/systems.json",
  "data/graph.json",
  "data/snippets.json",
  "data/achievements.json",
  "service-worker.js",
  "manifest.webmanifest"
];

for (const file of required) {
  assert(fs.existsSync(path.join(root, file)), `Missing ${file}`);
}

const roadmap = readJson("data/roadmap.json");
const ai = readJson("data/tracks/ai-ml.json");
const security = readJson("data/tracks/cybersecurity.json");
const fitness = readJson("data/tracks/fitness.json");
const resources = readJson("data/resources.json");
assert(Array.isArray(roadmap.phases), "roadmap.phases must be an array");
assert(roadmap.phases.length >= 11, "Expected at least 11 phases");
assert(ai.phases.length >= 7, "Expected AI/ML track phases");
assert(security.phases.length >= 7, "Expected cybersecurity track phases");
assert(fitness.phases.length >= 3, "Expected fitness track phases");
assert(resources.resources.length >= 10, "Expected verified resource database");

for (const phase of roadmap.phases) {
  assert(phase.id && phase.title, `Invalid phase ${JSON.stringify(phase)}`);
  assert(Array.isArray(phase.technologies), `${phase.id} technologies must be an array`);
  assert(Array.isArray(phase.tags), `${phase.id} tags must be an array`);
  assert(fs.existsSync(path.join(root, phase.notePath)), `Missing note file for ${phase.id}`);
}

for (const phase of [...ai.phases, ...security.phases, ...fitness.phases]) {
  assert(phase.trackId && phase.groupId, `${phase.id} must include trackId and groupId`);
  assert(Array.isArray(phase.dependencies), `${phase.id} dependencies must be an array`);
  assert(Array.isArray(phase.resources), `${phase.id} resources must be an array`);
}

for (const resource of resources.resources) {
  assert(resource.url.startsWith("https://"), `${resource.id} must use https`);
  assert(resource.trust, `${resource.id} must include trust ranking`);
}

const inlineRoadmap = fs.readFileSync(path.join(root, "src/main.js"), "utf8");
assert(!inlineRoadmap.includes("const phases = ["), "Roadmap data should not be hardcoded in main.js");

console.log(`Smoke checks passed for ${roadmap.phases.length} roadmap phases.`);

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
}

function assert(condition, message) {
  if (!condition) {
    console.error(message);
    process.exit(1);
  }
}
