import { appendFile } from "node:fs/promises";
import { getCompletedMatches } from "../src/lib/currentSeasonPredictor.js";

const api = process.env.PLSTATS_API_URL || "https://plstats-api.onrender.com/api";
const repository = process.env.GITHUB_REPOSITORY || "conley10/plstats";
const startedAt = new Date();
const understatAgeLimit = 7;
const dayMs = 24 * 60 * 60 * 1000;

async function fetchJson(url, headers = {}) {
  const response = await fetch(url, {
    headers: { Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(40_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function check(label, work) {
  return Promise.resolve()
    .then(work)
    .then(({ ok, detail }) => ({ label, ok, detail }))
    .catch((error) => ({ label, ok: false, detail: error.message }));
}

function dateTime(value) {
  return new Date(value).toISOString();
}

const fixtures = fetchJson(`${api}/fixtures`);
const standings = fetchJson(`${api}/teams`);

const report = await Promise.all([
  check("Fixtures and standings", async () => {
    const [fixtureData, table] = await Promise.all([fixtures, standings]);
    const completed = getCompletedMatches(fixtureData.fixtures);
    const counts = new Map();

    for (const match of completed) {
      for (const team of [match.homeTeam, match.awayTeam]) {
        counts.set(team.id, (counts.get(team.id) ?? 0) + 1);
      }
    }

    const mismatches = table.teams
      .filter((team) => team.played !== (counts.get(team.id) ?? 0))
      .map((team) => `${team.shortName || team.name} (${team.played} table / ${counts.get(team.id) ?? 0} results)`);
    const tableIds = new Set(table.teams.map((team) => team.id));
    const sameSeason = Boolean(fixtureData.season) && String(fixtureData.season) === String(table.season);
    const outsideTable = [...counts.keys()].filter((id) => !tableIds.has(id));

    return {
      ok: sameSeason && tableIds.size === 20 && completed.length > 0 &&
        mismatches.length === 0 && outsideTable.length === 0,
      detail: [
        `Fixtures season ${fixtureData.season ?? "unknown"}, table season ${table.season ?? "unknown"}`,
        `${tableIds.size} clubs, ${completed.length} completed matches`,
        completed.length ? `latest included kickoff ${dateTime(completed.at(-1).utcDate)}` : "no completed match",
        mismatches.length ? `played counts disagree: ${mismatches.join(", ")}` : "played counts agree",
        outsideTable.length ? `${outsideTable.length} result clubs missing from table` : "",
      ].filter(Boolean).join(". "),
    };
  }),
  check("Players and Rankings (FPL)", async () => {
    const data = await fetchJson(`${api}/fantasy/players?limit=all`);
    const clubs = new Set(data.players.map((player) => player.team?.id).filter(Boolean));
    const validRows = data.players.every((player) =>
      [player.minutes, player.goals, player.assists, player.expectedGoals, player.expectedAssists]
        .every((value) => Number.isFinite(value) && value >= 0),
    );

    return {
      ok: Number.isInteger(data.currentGameweek) && clubs.size === 20 && validRows,
      detail: `Gameweek ${data.currentGameweek ?? "unknown"}, ${data.players.length} players across ${clubs.size} clubs. API checked at ${dateTime(Date.now())}. The response does not expose the upstream refresh time.`,
    };
  }),
  check("Current-season predictor", async () => {
    const [fixtureData, table] = await Promise.all([fixtures, standings]);
    const completed = getCompletedMatches(fixtureData.fixtures);
    const home = new Set(completed.map((match) => match.homeTeam.id));
    const away = new Set(completed.map((match) => match.awayTeam.id));
    const missing = table.teams.filter((team) => !home.has(team.id) || !away.has(team.id));
    const hasGoals = ["home", "away"].every((side) =>
      completed.some((match) => match.score.fullTime[side] > 0),
    );

    return {
      ok: Boolean(fixtureData.season) && String(fixtureData.season) === String(table.season) &&
        new Set(table.teams.map((team) => team.id)).size === 20 && missing.length === 0 && hasGoals,
      detail: [
        `${table.teams.length - missing.length}/${table.teams.length} clubs have home and away results`,
        `${completed.length} matches`,
        completed.length ? `latest included kickoff ${dateTime(completed.at(-1).utcDate)}` : "no completed match",
        missing.length ? `missing coverage: ${missing.map((team) => team.shortName || team.name).join(", ")}` : "",
      ].filter(Boolean).join(". "),
    };
  }),
  check("Understat snapshot", async () => {
    const { understatUpdatedAt } = await fetchJson(`${api}/players?limit=500`);
    const age = (startedAt.getTime() - Date.parse(understatUpdatedAt)) / dayMs;

    return {
      ok: Number.isFinite(age) && age >= 0 && age <= understatAgeLimit,
      detail: Number.isFinite(age)
        ? `Snapshot ${dateTime(understatUpdatedAt)}, ${age.toFixed(1)} days old (alert after ${understatAgeLimit} days)`
        : "The public API did not return a snapshot date",
    };
  }),
  check("Understat import workflow", async () => {
    const headers = process.env.GH_TOKEN
      ? { Authorization: `Bearer ${process.env.GH_TOKEN}` }
      : {};
    const url = `https://api.github.com/repos/${repository}/actions/workflows/update-understat.yml/runs?status=completed&per_page=1`;
    const data = await fetchJson(url, headers);
    const run = data.workflow_runs?.[0];
    if (!run) return { ok: false, detail: "No completed workflow run was found" };

    return {
      ok: run.conclusion === "success",
      detail: `Latest completed run: ${run.conclusion ?? "unknown"} at ${dateTime(run.updated_at)} ([run log](${run.html_url}))`,
    };
  }),
]);

const summary = [
  "## PLStats data freshness",
  "",
  `Checked ${startedAt.toISOString()} against ${api}.`,
  "",
  ...report.map(({ label, ok, detail }) =>
    `- **${label}** · ${ok ? "PASS" : "ATTENTION"} · ${detail}`,
  ),
  "",
].join("\n");

console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) {
  await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
}

if (report.some(({ ok }) => !ok)) process.exitCode = 1;
