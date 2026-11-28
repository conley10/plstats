import { useEffect, useMemo, useState } from "react";
import { getFantasyPlayers } from "../../api/fantasyApi";

const columns = [
  { key: "goals", label: "Goals" },
  { key: "assists", label: "FPL assists" },
  { key: "expectedGoals", label: "xG", decimals: 2 },
  { key: "expectedAssists", label: "xA", decimals: 2 },
  { key: "minutes", label: "Minutes" },
];

const per90Columns = [
  { key: "goalsPer90", label: "Goals / 90", source: "goals", decimals: 2 },
  { key: "assistsPer90", label: "FPL assists / 90", source: "assists", decimals: 2 },
  { key: "xgPer90", label: "xG / 90", source: "expectedGoals", decimals: 2 },
  { key: "xaPer90", label: "xA / 90", source: "expectedAssists", decimals: 2 },
];

const pageSize = 50;

function CurrentPlayerStats({ heading, rankings }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [teamId, setTeamId] = useState("");
  const [position, setPosition] = useState("");
  const [sort, setSort] = useState(rankings ? "expectedGoals" : "goals");
  const [minimumMinutes, setMinimumMinutes] = useState(45);
  const [visible, setVisible] = useState(pageSize);

  useEffect(() => {
    let active = true;

    getFantasyPlayers({ limit: "all" })
      .then((response) => {
        if (active) setData(response);
      })
      .catch(() => {
        if (active) setError("Current FPL stats are unavailable. You can still open the Understat snapshot.");
      });

    return () => { active = false; };
  }, []);

  const { clubs, positions, players } = useMemo(() => {
    const roster = data?.players ?? [];
    const clubMap = new Map();
    const positionMap = new Map();

    for (const player of roster) {
      if (player.team) clubMap.set(player.team.id, player.team);
      if (player.position) positionMap.set(player.position.id, player.position);
    }

    const query = search.trim().toLowerCase();
    const filtered = roster.filter((player) =>
      (!query || [player.name, player.webName].some((name) =>
        name?.toLowerCase().includes(query))) &&
      (!teamId || String(player.team?.id) === teamId) &&
      (!position || String(player.position?.id) === position) &&
      (!rankings || player.minutes >= minimumMinutes),
    );

    const rows = rankings
      ? filtered.map((player) => ({
          ...player,
          ...Object.fromEntries(per90Columns.map(({ key, source }) => [
            key, player.minutes > 0 ? (player[source] * 90) / player.minutes : null,
          ])),
        }))
      : filtered;

    rows.sort((a, b) =>
      (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity) ||
      a.name.localeCompare(b.name),
    );

    return {
      clubs: [...clubMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
      positions: [...positionMap.values()].sort((a, b) => a.id - b.id),
      players: rows,
    };
  }, [data, minimumMinutes, position, rankings, search, sort, teamId]);

  const stats = rankings ? [...columns, ...per90Columns] : columns;

  return (
    <main className="page-container">
      <h1 className="page-heading">{heading}</h1>
      <p className="mt-2 text-sm text-muted">
        Current-season Fantasy Premier League stats
        {data?.currentGameweek ? ` · Gameweek ${data.currentGameweek}` : ""}.
        FPL uses its own assist rules.
      </p>

      {error && <p role="alert" className="mt-4 text-red-400">{error}</p>}
      {!data && !error && <p role="status" className="mt-4 text-muted">Loading current player stats…</p>}
      {data && (
        <>
          <div className="my-5 grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
            <label>
              <span className="sr-only">Search players</span>
              <input type="search" className="form-control" placeholder="Search players"
                value={search} onChange={(event) => { setSearch(event.target.value); setVisible(pageSize); }} />
            </label>
            <select aria-label="Club" className="form-control" value={teamId}
              onChange={(event) => { setTeamId(event.target.value); setVisible(pageSize); }}>
              <option value="">All clubs</option>
              {clubs.map((club) => <option key={club.id} value={club.id}>{club.name}</option>)}
            </select>
            <select aria-label="Position" className="form-control" value={position}
              onChange={(event) => { setPosition(event.target.value); setVisible(pageSize); }}>
              <option value="">All positions</option>
              {positions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <select aria-label="Sort by" className="form-control" value={sort}
              onChange={(event) => { setSort(event.target.value); setVisible(pageSize); }}>
              {stats.map(({ key, label }) => <option key={key} value={key}>Sort by {label}</option>)}
            </select>
            {rankings && (
              <label className="text-sm text-muted">
                Minimum minutes
                <input type="number" min="0" className="form-control" value={minimumMinutes}
                  onChange={(event) => { setMinimumMinutes(Math.max(0, Number(event.target.value))); setVisible(pageSize); }} />
              </label>
            )}
          </div>
          <div className="panel overflow-x-auto">
            <table className="w-full whitespace-nowrap text-left text-sm">
              <thead className="text-muted">
                <tr>
                  {rankings && <th scope="col" className="p-3">Rank</th>}
                  <th scope="col" className="p-3">Player</th>
                  <th scope="col" className="p-3">Club</th>
                  <th scope="col" className="p-3">Position</th>
                  {stats.map(({ key, label }) => <th scope="col" key={key} className="p-3 text-right">{label}</th>)}
                </tr>
              </thead>
              <tbody>
                {players.slice(0, visible).map((player, index) => (
                  <tr key={player.id} className="border-t border-border">
                    {rankings && <td className="p-3">{index + 1}</td>}
                    <td className="p-3 font-semibold">{player.name}</td>
                    <td className="p-3">{player.team?.name ?? "—"}</td>
                    <td className="p-3">{player.position?.shortName ?? "—"}</td>
                    {stats.map(({ key, decimals }) => (
                      <td key={key} className="p-3 text-right tabular-nums">
                        {player[key]?.toLocaleString("en-AU", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) ?? "—"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {!players.length && <p className="p-4 text-muted">No players match these filters.</p>}
          </div>
          {visible < players.length && (
            <button type="button" className="secondary-button mt-4" onClick={() => setVisible(visible + pageSize)}>
              Show more players
            </button>
          )}
        </>
      )}
    </main>
  );
}

export default function PlayerDataViews({ heading, rankings, children }) {
  const [source, setSource] = useState("fpl");

  return (
    <>
      <div className="page-container !pb-0">
        <div role="group" aria-label="Player data source" className="flex flex-wrap gap-2">
          <button type="button" className={source === "fpl" ? "primary-button" : "secondary-button"}
            aria-pressed={source === "fpl"} onClick={() => setSource("fpl")}>
            Current stats (FPL)
          </button>
          <button type="button" className={source === "understat" ? "primary-button" : "secondary-button"}
            aria-pressed={source === "understat"} onClick={() => setSource("understat")}>
            Understat snapshot
          </button>
        </div>
      </div>
      {source === "fpl" ? <CurrentPlayerStats heading={heading} rankings={rankings} /> : children}
    </>
  );
}
