// Per-sport config. oddsKey = The Odds API sport key; espn = ESPN path.
// baseline = league-average points allowed per team per game (used for matchup factor).
// marginSd / totalSd = historical std dev of final margin / combined score.
const SPORTS = {
  nfl: {
    label: 'NFL', oddsKey: 'americanfootball_nfl', espn: 'football/nfl', outdoor: true,
    hfa: 1.5, marginSd: 13.5, totalSd: 13, baseline: 22.5, injuryPts: 0.8, b2b: 0,
    seasonYear: (d) => (d.getUTCMonth() >= 2 ? d.getUTCFullYear() : d.getUTCFullYear() - 1),
    propMarkets: {
      player_pass_yds: { label: 'Pass Yds', stat: ['passingYards'] },
      player_pass_tds: { label: 'Pass TDs', stat: ['passingTouchdowns'] },
      player_pass_completions: { label: 'Completions', stat: ['completions'] },
      player_rush_yds: { label: 'Rush Yds', stat: ['rushingYards'] },
      player_rush_attempts: { label: 'Rush Att', stat: ['rushingAttempts'] },
      player_receptions: { label: 'Receptions', stat: ['receptions'] },
      player_reception_yds: { label: 'Rec Yds', stat: ['receivingYards'] },
      player_anytime_td: { label: 'Anytime TD', sum: ['rushingTouchdowns', 'receivingTouchdowns'], yesNo: true },
    },
    weatherSensitive: { player_pass_yds: -1, player_pass_completions: -1, player_reception_yds: -1, player_receptions: -0.5, player_pass_tds: -0.7, player_rush_yds: 0.4, player_rush_attempts: 0.4 },
  },
  ncaaf: {
    label: 'NCAAF', oddsKey: 'americanfootball_ncaaf', espn: 'football/college-football', groups: 80, outdoor: true,
    hfa: 2.5, marginSd: 16, totalSd: 17, baseline: 27, injuryPts: 0.6, b2b: 0,
    seasonYear: (d) => (d.getUTCMonth() >= 2 ? d.getUTCFullYear() : d.getUTCFullYear() - 1),
    propMarkets: {}, maxGames: 40,
  },
  nba: {
    label: 'NBA', oddsKey: 'basketball_nba', espn: 'basketball/nba', outdoor: false,
    hfa: 2.0, marginSd: 12, totalSd: 18, baseline: 115, injuryPts: 1.2, b2b: 1.5,
    seasonYear: (d) => (d.getUTCMonth() >= 8 ? d.getUTCFullYear() + 1 : d.getUTCFullYear()),
    propMarkets: {
      player_points: { label: 'Points', stat: ['points'] },
      player_rebounds: { label: 'Rebounds', stat: ['totalRebounds', 'rebounds'] },
      player_assists: { label: 'Assists', stat: ['assists'] },
      player_threes: { label: '3PM', stat: ['threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'threePointFieldGoalsMade'] },
      player_points_rebounds_assists: { label: 'PRA', sum: ['points', 'totalRebounds', 'assists'] },
    },
  },
  ncaab: {
    label: 'NCAAB', oddsKey: 'basketball_ncaab', espn: 'basketball/mens-college-basketball', groups: 50, outdoor: false,
    hfa: 3.0, marginSd: 11, totalSd: 15, baseline: 72, injuryPts: 1.0, b2b: 0,
    seasonYear: (d) => (d.getUTCMonth() >= 8 ? d.getUTCFullYear() + 1 : d.getUTCFullYear()),
    propMarkets: {}, maxGames: 40,
  },
  nhl: {
    label: 'NHL', oddsKey: 'icehockey_nhl', espn: 'hockey/nhl', outdoor: false,
    hfa: 0.15, marginSd: 2.3, totalSd: 2.2, baseline: 3.05, injuryPts: 0.08, b2b: 0.25,
    seasonYear: (d) => (d.getUTCMonth() >= 8 ? d.getUTCFullYear() + 1 : d.getUTCFullYear()),
    propMarkets: {
      player_points: { label: 'Points', stat: ['points'] },
      player_assists: { label: 'Assists', stat: ['assists'] },
      player_shots_on_goal: { label: 'Shots', stat: ['shotsTotal', 'shots', 'shotsOnGoal'] },
    },
  },
};

module.exports = { SPORTS };
