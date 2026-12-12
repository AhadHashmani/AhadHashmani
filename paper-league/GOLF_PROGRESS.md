# Golf progress and handoff

Branch `paper-league/codex-gameplay-integration`. Baseline was `9b0d706abce5a10900a58d26b9d31e2ace35e925`. Core integration commit is `c2d46d5090b4d7afe2f4cf05bb323effbb2ac40f`. Use `git rev-parse HEAD` for the latest checkout commit and `git ls-remote origin refs/heads/paper-league/codex-gameplay-integration` for the pushed revision.

## Play

```sh
cd paper-league
npm ci
npm start
```

Open the host page and choose **Play Paper League Golf**. Scan the Meeting Room code on each phone, pick a name and look, finish input setup and ready up. The start control activates with two ready golfers. Local keyboard and mouse seats can fill the same roster. Office Perks and the optional timer are round settings. Use Employee Orientation for separate one-player practice.

Golf has its own room code and display credential. A phone keeps its seat token in the same browser. The room cache holds the steady course state, scores and perks through display refreshes on the same server. A process restart loses in-memory rooms. Guest profiles and purchases are installation-wide and persisted in `data/golf-profiles.json` (override via `GOLF_PROFILES_FILE`). Legacy match history and unlocks migrate in place.

## Current checkpoint

- Nine competitive holes, par 36, 2–8 golfers, turn rotation, impact scoring, penalties, DNF, timer, elevator, final results and rematch use the existing Golf authority and renderer.
- Phone touch and browser reconnect work through real browser contexts. Motion coverage is synthetic. Current physical device and latency checks are in the remaining PRD.
- Three perk effects, two paid outfits, XP and currency, worker reactions and Low/Balanced/High graphics are integrated. The summary and test details are in `GAMEPLAY_IMPLEMENTATION_REPORT.md`.
- Continue with device checks, the outstanding room/cup tuning, remaining perks, shared scorecard rewards, and NPC acceptance tests. See `PAPER_LEAGUE_REMAINING_PRD.md` and the two workstream files for source and acceptance criteria.
