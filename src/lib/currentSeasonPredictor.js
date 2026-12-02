const priorMatches = 5;
const maximumGoals = 19;

export function getCompletedMatches(fixtures) {
  const matches = new Map();

  for (const match of fixtures) {
    const { home, away } = match.score?.fullTime ?? {};
    if (
      match.status === "FINISHED" &&
      Number.isInteger(home) && home >= 0 &&
      Number.isInteger(away) && away >= 0 &&
      Number.isFinite(Date.parse(match.utcDate))
    ) {
      matches.set(match.id, match);
    }
  }

  return [...matches.values()].sort(
    (a, b) => Date.parse(a.utcDate) - Date.parse(b.utcDate),
  );
}

function goalDistribution(mean) {
  const probabilities = [Math.exp(-mean)];
  for (let goals = 1; goals <= maximumGoals; goals += 1) {
    probabilities.push((probabilities[goals - 1] * mean) / goals);
  }
  return probabilities;
}

export function predictFromSeasonResults(
  fixtures, homeTeam, awayTeam, { halfLifeDays, asOf = Date.now() } = {},
) {
  if (homeTeam.id === awayTeam.id) {
    throw new Error("Home and away teams must be different.");
  }

  const matches = getCompletedMatches(fixtures);
  const homeMatches = matches.filter((match) => match.homeTeam.id === homeTeam.id);
  const awayMatches = matches.filter((match) => match.awayTeam.id === awayTeam.id);

  if (!homeMatches.length || !awayMatches.length) {
    throw new Error("Each club needs a completed result at the selected venue this season.");
  }

  const averageGoals = (side) =>
    matches.reduce((total, match) => total + match.score.fullTime[side], 0) / matches.length;
  const homeAverage = averageGoals("home");
  const awayAverage = averageGoals("away");

  if (!homeAverage || !awayAverage) {
    throw new Error("There are too few league goals to estimate both scoring rates.");
  }

  const adjustedRate = (rows, side, average) => {
    let goals = priorMatches * average;
    let weightTotal = priorMatches;

    for (const match of rows) {
      const ageDays = Math.max(0, asOf - Date.parse(match.utcDate)) / 86_400_000;
      const weight = halfLifeDays ? 2 ** (-ageDays / halfLifeDays) : 1;
      goals += match.score.fullTime[side] * weight;
      weightTotal += weight;
    }

    return goals / weightTotal;
  };

  const homeMean = adjustedRate(homeMatches, "home", homeAverage) *
    adjustedRate(awayMatches, "home", homeAverage) / homeAverage;
  const awayMean = adjustedRate(awayMatches, "away", awayAverage) *
    adjustedRate(homeMatches, "away", awayAverage) / awayAverage;

  const outcomes = { home: 0, draw: 0, away: 0 };
  let scoreline = { home: 0, away: 0 };
  let highestScoreProbability = 0;

  const homeScores = goalDistribution(homeMean);
  const awayScores = goalDistribution(awayMean);
  for (const [home, homeProbability] of homeScores.entries()) {
    for (const [away, awayProbability] of awayScores.entries()) {
      const probability = homeProbability * awayProbability;
      outcomes[home > away ? "home" : home === away ? "draw" : "away"] += probability;

      if (probability > highestScoreProbability) {
        highestScoreProbability = probability;
        scoreline = { home, away };
      }
    }
  }

  const total = outcomes.home + outcomes.draw + outcomes.away;
  const winner = Object.keys(outcomes).reduce((best, key) =>
    outcomes[key] > outcomes[best] ? key : best,
  );

  return {
    home_team: homeTeam.label,
    away_team: awayTeam.label,
    prediction: { home: "H", draw: "D", away: "A" }[winner],
    probability_percent: Object.fromEntries(
      Object.entries(outcomes).map(([key, value]) => [key, 100 * value / total]),
    ),
    expected_goals: { home: homeMean.toFixed(2), away: awayMean.toFixed(2) },
    most_likely_score: scoreline,
    matchCount: matches.length,
    latestMatchDate: matches.at(-1).utcDate,
  };
}
