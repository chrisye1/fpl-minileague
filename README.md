# FPL Edge: mini-league underlying-stats dashboard

A static dashboard (GitHub Pages) that refreshes itself every 3 hours from the public FPL API.
It shows xG/xA-based player scores, rival squad strengths and weaknesses, your coverage gaps and risks,
and fixture difficulty built from real xG rather than the official FDR.

## How it works
- `scripts/fetch_data.mjs` (Node 20, no packages) pulls bootstrap data, per-gameweek xG, fixtures, your mini league and every manager's squad, and writes `data/latest.json`.
- `.github/workflows/refresh.yml` runs that every 3 hours (and on demand) and commits the file only when something changed.
- `analysis.js` does all the maths in your browser, so the sliders in **Settings** (fixture horizon, form window, score weights, swap threshold) update everything instantly.
- `app.js` + `styles.css` + `index.html` are the interface. Click any manager, player or team to drill down.

## One-time setup
1. Create a new GitHub repo (e.g. `fpl-minileague`) and upload all of these files to the `main` branch.
2. **Settings > Actions > General > Workflow permissions**: choose *Read and write permissions*.
3. **Settings > Pages**: Source = *Deploy from a branch*, Branch = `main`, folder = `/ (root)`.
4. Open the **Actions** tab. The *Refresh data* workflow starts on the first upload; if it doesn't, run it once with *Run workflow*.
5. Your site appears at `https://<your-username>.github.io/<repo-name>/` after the first run writes `data/latest.json`.

## Using it as a template for another league or season
Edit `config.json`: `league_id` (the number in the mini-league URL), `entry_id` (your own team's ID), plus the title.
Nothing else is league-specific. For a new season, the same code works once the FPL API resets.

## What the numbers mean
- **xGI/90**: xG + xA per 90 minutes, blended season/recent and pulled toward the position average when minutes are few.
- **Pts vs xPts**: attacking points actually scored minus those expected from xG/xA. Strongly positive = running hot (regression risk); strongly negative = due.
- **Model difficulty** (1 easy to 5 hard): from what the opponent concedes (attack view) or creates (defence view), using home/away splits and recent form, shrunk toward the league average early in the season. Compare it with the official FDR on the **Fixtures** tab.
- **Opportunity score**: weighted mix of underlying output, fixture ease, value per £m, due-for-returns, and minutes security, minus availability worries. Weights are adjustable.
- **Hold or fix?** (My team): a swap is suggested only if the player is below the median for his position (or flagged) and an affordable replacement scores clearly better. Costs use current prices, not selling prices.

## Limits worth knowing
- Early in a season (few matches) every rating is noisy; the shrinkage helps but treat scores as a second opinion.
- Squads shown are the latest published picks; they won't reflect transfers made after the most recent deadline.
- Team xG is summed from player xG; double gameweeks are averaged per match.
- The page has no live chat. Use the **Copy for Claude** buttons to paste a player or manager summary into a Claude chat.
