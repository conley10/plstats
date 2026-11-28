import axios from "axios";
import { getTeams } from "./teamsApi";

const MATCH_PREDICTOR_API_URL =
  import.meta.env.VITE_MATCH_PREDICTOR_API_URL ||
  "https://plstats-match-predictor.onrender.com";

const matchPredictorClient = axios.create({
  baseURL: MATCH_PREDICTOR_API_URL,
  timeout: 60000,
});

const modelTeamAliases = new Map([
  ["brighton hove", "brighton"],
  ["leeds united", "leeds"],
  ["nottingham", "nott'm forest"],
  ["nottingham forest", "nott'm forest"],
  ["ipswich town", "ipswich"],
]);

export async function getPredictorTeams() {
  const [league, predictor] = await Promise.all([
    getTeams(),
    matchPredictorClient.get("/api/teams"),
  ]);
  const modelTeams = new Map(
    predictor.data.teams.map((name) => [name.toLowerCase(), name]),
  );

  return league.teams
    .map(({ id, name, shortName }) => {
      const label = shortName || name;
      const key = label.trim().toLowerCase();

      return {
        id,
        label: key === "nottingham" ? "Nottingham Forest" : label,
        modelName: modelTeams.get(modelTeamAliases.get(key) ?? key) ?? null,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

export async function predictMatch(
  homeTeam,
  awayTeam,
) {
  const response = await matchPredictorClient.post(
    "/api/match-predict",
    {
      home_team: homeTeam,
      away_team: awayTeam,
    },
  );

  return response.data;
}