import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { getCompletedMatches, predictFromSeasonResults } from "../src/lib/currentSeasonPredictor.js";

const archivePath = process.argv[2] || "prediction-tracking/forecasts.json";
const api = process.env.PLSTATS_API_URL || "https://plstats-api.onrender.com/api";
const models = [
  { id: "current-season-v1", options: {} },
  { id: "current-season-recency-30d-v1", options: { halfLifeDays: 30 } },
];
const forecastWindow = 48 * 60 * 60 * 1000;

async function loadArchive() {
  try {
    const archive = JSON.parse(await readFile(archivePath, "utf8"));
    if (archive.schemaVersion !== 1 || !Array.isArray(archive.forecasts)) {
      throw new Error("Unexpected forecast archive format.");
    }
    return archive;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { schemaVersion: 1, forecasts: [] };
  }
}

const archive = await loadArchive();
const response = await fetch(`${api}/fixtures`, { signal: AbortSignal.timeout(40_000) });
if (!response.ok) throw new Error(`Fixtures API returned HTTP ${response.status}.`);
const { season, fixtures } = await response.json();
if (!season || !Array.isArray(fixtures) || !fixtures.length) {
  throw new Error("Fixtures API returned no season schedule.");
}

const now = Date.now();
const recordedAt = new Date(now).toISOString();
const completed = getCompletedMatches(fixtures).filter((fixture) => Date.parse(fixture.utcDate) < now);
const completedById = new Map(completed.map((fixture) => [fixture.id, fixture]));
const homeCoverage = new Set(completed.map((fixture) => fixture.homeTeam.id));
const awayCoverage = new Set(completed.map((fixture) => fixture.awayTeam.id));
const hasGoals = ["home", "away"].every((side) =>
  completed.some((fixture) => fixture.score.fullTime[side] > 0),
);
const snapshotKeys = new Set(archive.forecasts.map((row) => `${row.season}:${row.fixtureId}`));
let added = 0;
let skipped = 0;

for (const fixture of fixtures) {
  const kickoff = Date.parse(fixture.utcDate);
  if (fixture.status !== "TIMED" || !(kickoff > now && kickoff <= now + forecastWindow)) continue;
  const key = `${season}:${fixture.id}`;
  if (snapshotKeys.has(key)) continue;

  if (!hasGoals || !homeCoverage.has(fixture.homeTeam.id) || !awayCoverage.has(fixture.awayTeam.id)) {
    skipped += 1;
    continue;
  }

  const team = ({ id, shortName, name }) => ({ id, label: shortName || name });
  const home = team(fixture.homeTeam);
  const away = team(fixture.awayTeam);
  const forecasts = models.map(({ id, options }) => ({
    model: id,
    probabilities: predictFromSeasonResults(
      completed, home, away, { ...options, asOf: now },
    ).probability_percent,
  }));
  if (Date.now() >= kickoff) continue;

  archive.forecasts.push({
    season: String(season),
    fixtureId: fixture.id,
    kickoff: fixture.utcDate,
    recordedAt,
    home,
    away,
    inputMatches: completed.length,
    latestInputKickoff: completed.at(-1).utcDate,
    forecasts,
  });
  snapshotKeys.add(key);
  added += 1;
}

let scored = 0;
const loss = Object.fromEntries(models.map(({ id }) => [id, 0]));

for (const row of archive.forecasts) {
  if (row.season !== String(season)) continue;
  const result = completedById.get(row.fixtureId);
  if (
    !result || Date.parse(row.recordedAt) >= Date.parse(result.utcDate) ||
    row.home.id !== result.homeTeam.id || row.away.id !== result.awayTeam.id
  ) continue;

  const { home, away } = result.score.fullTime;
  row.result = { home, away, kickoff: result.utcDate };
  const outcome = home > away ? "home" : home < away ? "away" : "draw";
  const byModel = new Map(row.forecasts.map((forecast) => [forecast.model, forecast]));
  if (!models.every(({ id }) => byModel.has(id))) continue;
  for (const { id } of models) {
    const probability = byModel.get(id).probabilities[outcome] / 100;
    loss[id] -= Math.log(Math.max(1e-15, probability));
  }
  scored += 1;
}

await mkdir(dirname(archivePath), { recursive: true });
await writeFile(archivePath, JSON.stringify(archive, null, 2) + "\n");

const summary = [
  "## PLStats pre-match prediction tracking",
  "",
  `Season ${season} · Checked ${recordedAt}`,
  "",
  `- New forecasts: ${added}`,
  `- Fixtures skipped for insufficient results: ${skipped}`,
  `- Scored fixtures this season: ${scored}`,
  ...models.map(({ id }) => `- ${id} log loss: ${scored ? (loss[id] / scored).toFixed(4) : "waiting for results"}`),
  "",
].join("\n");
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
