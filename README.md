# EDGE INDEX — FanDuel board + bet database

A single-page board with FanDuel as the base book. Every game line and player prop gets an **Edge Index (0–100)**. Each pick you log goes to Airtable, where it gets its closing line (CLV) and is graded automatically.

## Deploy (GitHub-connected Netlify, not drag-and-drop)
1. Push this folder to a new GitHub repo, then in Netlify: **Add new site → Import from Git**.
2. Netlify → Site config → Environment variables:
   | Key | Value |
   |---|---|
   | `SHARPAPI_KEY` | free key from sharpapi.io (starts `sk_live_`). When this is set, SharpAPI becomes the odds source |
| `SGO_API_KEY` | free key from sportsgameodds.com. This is where FanDuel player props come from (NBA, NFL, NHL) |
| `ODDS_API_KEY` | optional: only needed if you set `ODDS_PROVIDER=theoddsapi` |
   | `AIRTABLE_TOKEN` | PAT with `data.records:read` + `data.records:write` on the base below (copy it once, because viewing it again invalidates it) |
   | `AIRTABLE_BASE_ID` | `applXAtq64sWiOQKL` (already created: "Edge Index — Bet Database") |
   | `AIRTABLE_TABLE` | `Picks` (optional, this is the default) |
3. Deploy, then open `/api/odds-check?sport=nba` (and `nfl`, `nhl`). It confirms the key works, shows whether FanDuel props come through on the free plan, and lists any prop market names the app doesn't recognize yet.
4. Three functions run on Netlify's scheduler by themselves:
   - `recommender`: once a day, every 10 minutes from 11:00 to 11:50 AM ET, one sport per run so it stays under SharpAPI's 12 requests a minute. Netlify cron runs in UTC, so change `16` to `15` in `netlify.toml` during daylight saving time.
   - `closer` every 10 minutes
   - `grader` hourly at :15
5. In Airtable, add **Rec** as an option on the `Type` field, next to Bet and Tracked. The first write usually auto-creates it anyway.
6. Before you commit, run `npm run check && npm test`.

## How the index is built
**Props:** FanDuel two-way price gets de-vigged into a fair %. The model blends these:
- Hit rate *at today's line* over L5 (20%), L10 (35%), season (30%), and vs this opponent across two seasons (15%). Each rate is Laplace-smoothed.
- A distribution estimate: P(stat > line) from a projection of 60% L10 + 40% season, with the season SD.
- Shrinkage toward FanDuel's fair %, weighted by sample size (at most 70% model).
- Adjustments: opponent points allowed L10 vs league average (±4%), minutes trend L5 vs season (±4%), player Questionable (−3%), teammates Out/Doubtful (usage bump, up to +3%), and NFL wind/rain/cold severity on pass/rec markets (up to −8%, with rush slightly up).
- Index = edge vs FanDuel (35%) + hit-rate form (25%) + cushion over the line in SDs (20%) + agreement across windows (20%), then scaled by sample confidence.

**Game lines:** The projection uses L10 margin and points for/against, home field, injury load (Out, Doubtful, Questionable; IR is ignored), back-to-back rest, and NFL/NCAAF kickoff weather. It is weighted 35% against the de-vigged consensus of all US books at 65%. Each side's index combines:
- edge vs FanDuel
- how often each team would have cleared **today's** number in its last 10
- projection cushion
- whether FanDuel is priced better than the market

Tiers: **75+ STRONG · 65–74 LEAN · 36–64 PASS · ≤35 FADE**

## Your database
- **Bet** = real money (stake = the unit box). **Track** / "Track all ≥65" = paper picks that build calibration data at no cost.
- The Tracker tab shows win % vs the model's expected %, ROI, and avg CLV, broken out by index bucket. If the 75+ bucket doesn't beat the 55–64 bucket on CLV after about 200 picks, tune the weights in `lib/scoring.js`.

## Our lines (projection engine, model v3)
For every prop, `lib/project.js` builds our own line and shows it next to FanDuel's:
- **Baseline**, regressed so streaks don't dominate: this season 45%, last season 20%, last 10 games 25%, last 5 games 10%.
- **Adjustments**, each a visible multiplier:
  - minutes trend
  - **usage**: how the player produced in past games without each teammate who is out today, from on/off game logs
  - **game script**: FanDuel's implied team total compared with the team's recent scoring
  - opponent points allowed
  - home/away split
  - back-to-back rest
  - blowout risk (big spreads)
  - weather (outdoor football)
- **Distribution:** negative binomial for count stats (shots, threes, low lines), normal otherwise, with about 10% added for uncertainty in the projection itself. That gives P(over) and our fair line.
- **Win %:** FanDuel's fair price moved toward our projection (at most 50% weight, capped at ±6%), with a 1% lean toward unders.
- **Game lines:** our spread and total come from recent form, home field, injuries and rest, and are shown against FanDuel's.
- On the Board, use **Sort: biggest line gap** to see where our line and FanDuel's disagree most.

## Opponent defense by position (D vs Pos)
- **Source:** ESPN box scores. For every team, the app totals what opposing players at each position produced against them in their last 10 games, then compares that with the league average for the position.
  - NBA: guards, forwards, centers (points, rebounds, assists, threes)
  - NHL: forwards and defensemen (goals, assists, points, shots)
  - NFL: QB, RB, WR, TE (passing, rushing and receiving yards, receptions, TDs)
- **Storage:** Netlify Blobs (no setup, no Airtable record limits). `defense-refresh` runs 8:00–9:50 AM ET, before the 11 AM recs.
  - The first build backfills over several runs. Use **D vs Pos → Build now** to start it immediately.
- **In our line:** the "Opp vs position" adjustment is shrunk by sample size and capped at ±15%. When no table exists yet, it falls back to team points allowed.
- **Setting:** `DVP_SPORTS` (default `nba,nhl,nfl`).

## Today page + Daily Double
- **Today** is the front page. It shows every 70+ rec for today across all sports, ranked by index, plus the 70+ record for each sport.
- **Daily Double:** after the morning scan, the app picks one bet or a 2–3 leg parlay from today's recs that pays about 2x (decimal 1.85–2.60, roughly +85 to +160), choosing whatever has the highest model win probability.
  - It never combines two picks from the same game.
  - It's locked once a day, and graded when its last leg settles.
  - **Lock it now** locks the preview early.
  - Tune the payout range with `DD_MIN_DEC` and `DD_MAX_DEC`.

## Recommendations (auto-logged, graded whether you bet them or not)
- Every 2 hours, `recommender` scans each sport. It logs any market that clears all of these rules as a **Rec** row:
  - index ≥ 70
  - EV not negative at FanDuel's current price
  - odds between −300 and +300
- What gets scanned:
  - game lines starting within 30 hours
  - props for games starting within 10 hours, with up to 12 per game and 2 per player
- Each rec is logged **once**, at the price available when it was made, so a moved line never creates a duplicate. The closer adds the closing line and CLV, and the grader settles it like any other pick at a flat 1 unit.
- Taking a rec:
  - **Recs tab → "I took it"** asks for the odds you actually got. It then logs a linked Bet and ticks `Taken` on the rec.
  - Hitting **Bet** on the board for the same pick links to the rec the same way.
- **Generate now** runs the same scan on demand for the sport you have open, with the same rules and dedupe.
- The Recs tab shows:
  - record, hit % vs the model's expected %, units, ROI, CLV and beat-close %
  - the last 7 and 30 days, and the last 20 results
  - **You took vs You passed**
  - splits by tier, game vs prop, sport and market, plus a daily log
- To tune the rules, set Netlify env vars: `REC_MIN_INDEX`, `REC_MIN_EV` (0.01 = 1%), `REC_MIN_ODDS`, `REC_MAX_ODDS`, `REC_GAME_WINDOW_H`, `REC_PROP_WINDOW_H`, `REC_MAX_PROPS_PER_GAME`.
- The `Scans` table records which games have had their props scanned, so credits aren't spent twice.

## Odds source settings (optional env vars)
- `ODDS_PROVIDER`: `sharpapi` or `theoddsapi`. Defaults to SharpAPI whenever `SHARPAPI_KEY` is set.
- `SHARP_LEAGUES`: fixes a league code if a sport comes back empty, e.g. `{"basketball_ncaab":"ncaamb"}`.
- `SHARP_MARKET_MAP`: tells the app what an unrecognized prop name means, e.g. `{"player_pts":"player_points"}`. Odds-check lists the names it doesn't recognize.
- `SHARP_CALL_BUDGET`: requests per recommender run (default 10).
- With SharpAPI free, the "market consensus" check is FanDuel vs DraftKings only.

## Odds API credit cost (only if ODDS_PROVIDER=theoddsapi)
- Board: 3 credits per sport refresh (h2h, spreads, totals, US region).
- Props: about 1 credit per market per game (5 for NBA, 8 for NFL), and only when you click "Load props".
- Closer: about 1–3 credits per event with pending picks, at close.
- Recommender: about 15 credits per run for game lines across 5 sports (about 180 a day), plus one props pull per game.

## Data sources
- The Odds API: FanDuel plus the other US books
- ESPN public site APIs: scores, team form, rosters, player game logs, injuries, news
- Open-Meteo: free kickoff-hour forecast for outdoor venues
