# 📈 Game Trend Tracker

Personal dashboard for spotting trends and niches on **Roblox** and **Steam** – for finding game ideas.

Every hour a GitHub Action collects public data, keeps the history and rebuilds the dashboard (GitHub Pages).

## What's inside

| Page | What it shows |
|---|---|
| **Overview** | Best-opportunity sub-niches, hot micro-niches, breakouts, new hits, Top Earning, Steam risers, sleepers |
| **Niches** | Heatmap + table at 4 levels: Genres → Sub-niches (Roblox sub-genres) → Micro-niches (themes from titles) → Title formulas ("Steal a …", "… for Animals"). Growth 24h/7d, how much the #1 game owns, share in new games, typical game size, opportunity score. Click to drill in. |
| **Rising** | New hits (≤90 days), breakouts, biggest gainers, sleepers (loved but small), Up-and-Coming, falling |
| **Roblox Charts** | All official Roblox charts (Top Earning, Trending, genre charts…) with movement vs. yesterday |
| **Idea Checker** | Type an idea → every matching game, total players, who dominates, clone wave (copies per month), Steam matches |
| **Steam** | Most played, New & Trending, Top sellers, risers, new releases, tag & genre niches |
| **Watchlist** | ★ any game to follow it (saved in your browser) |
| **Game detail** | Click any game: hourly players with update markers, daily history, title & icon history, chart placements |

## How it works

- `collector/` – Python (standard library only). `run.py` runs `roblox.py`, `steam.py`, then `build_site.py`.
- History lives on the `data` branch (one commit, overwritten every hour so the repo stays small).
- `site/` – the dashboard (plain HTML/JS, Chart.js).
- Data sources: Roblox public APIs + Roblox explore charts, Rolimons game list, Steam Web API, Steam store, SteamSpy.

Notes: growth numbers need history (24h → after a day, 7d → after a week). Revenue is never public – the Top Earning chart rank is the best signal.
