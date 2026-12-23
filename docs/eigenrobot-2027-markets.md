# `@eigenrobot` / Astra 6.3 2027 predictions — research and series plan

Purpose, scoring plan and future directions: [project goals](eigenrobot-2027-goals.md).

Researched 2026-12-17 from tweet [`2133061101814157667`](https://x.com/eigenrobot/status/2133061101814157667), its quoted chain, all 18 attached screenshots, live Manifold API lookups, and Manifold's public source code.

## Source chain

1. **`@eigenrobot`** (2026-12-15 06:07 UTC, [status/2132719096194101497](https://x.com/eigenrobot/status/2132719096194101497)):
   > in advance of the new year i would like to get out ahead and predict that 2027 is going to be the wildest year in america since 2020 although it will surely be easily eclipsed by 2028
   >
   > enjoy your holidays because after this our break is over
2. **`@Eggs_and_Jakey`** (2026-12-16 03:15 UTC, [status/2133038161643053368](https://x.com/Eggs_and_Jakey/status/2133038161643053368)):
   > the ever popular VAGUE PREDICTION
   >
   > YOU WANNA PUT SOME MONEY ON THIS PAL?
3. **`@eigenrobot`** (2026-12-16 04:46 UTC, [status/2133061101814157667](https://x.com/eigenrobot/status/2133061101814157667)):
   > aatra 6.3 predictions for 2027
   >
   > i don't know that i would take these as necessarily accurate predictons, especially after the first prompt it was clearly mostly enjoying itself
   >
   > HOWEVER. it is a *rich* target list for hobbyists who want to cause a stir.
   >
   > have fun boys

The 18 attached screenshots show a two-prompt conversation with Astra 6.3 containing **89 tabular predictions** across 8 sections plus **1 unscored-table prose footnote** (20% on *"something happening that makes this entire list look embarrassingly provincial"*).

### Verified reply thread findings (checked 2026-12-17 in Chrome + `api.fxtwitter.com`)
All 12 `@eigenrobot` replies under `2133061101814157667` (plus timeline posts Dec 15–18) were inspected. `@eigenrobot` made no mention of creating markets on Manifold or Polymarket, and `@eigenrobot_feet` posted no replies.

Key replies:
- **Monthly AI oracle tracker (`2133213237126590825`, 2026-12-16 14:50 UTC):** Replying `"yup"` to `@the_pi_man`'s `"can you have it check on them every month as a progress report?"`, `@eigenrobot` posted a screenshot of his AI agent confirming **13 monthly check-ins** on the **1st of each month at 9:00 AM Central, January 1, 2027 through January 1, 2028 inclusive**, backed by `forecast-tracker-2027.md` (**245 entries, including 211 with probability estimates** — covering more of his chat than the 89 rows screenshotted in `2133061101814157667`). Each report outputs:
  - `hits`, `partial hits`, `misses`, `outstanding` predictions and supporting evidence
  - Whether AI progress is keeping pace with the assumed trajectory
  - Notable surprises and reversals
  - Final report (Jan 1, 2028): Brier scores and calibration by probability bucket, separating assumed trajectories, with original odds frozen.
- **Item clarification (`2133064152948076678`):** On the 75% *"entire subdiscipline's central empirical results are substantially fraudulent"* row, `@eigenrobot` commented: `im actually shocked this is only 75% depending on how "fraudulent" is defined`.

## Live rollout status & `fuseki.net/eigenrobot-2027/` dashboard (2026-12-19)

- **Live binary markets (`20 / 89` launched under `Ernie`):** `#1`–`#10`, `#11`, `#13`, `#14`, `#18`, `#25`, `#37`, `#47`, `#53`, `#62`, `#68`, all topped up to Tier 1 (`>= 1,000 mana`, `20 mana/trader` bonus) with bespoke `1920×640` `< 1 MiB` JPG cover banners (`https://manifold.markets/topic/eigenrobot-2027`). Full local record in gitignored `data/eigenrobot_2027_live.json` and `Markets!N` (`Live URL`) of the master Google Sheet.
- **Auth note verified live (`2026-12-18`):** Manifold returns `HTTP 403` on `Key <api_key>` for admin/mod accounts (`isStaffId` in `backend/api/src/helpers/endpoint.ts`), so creation/top-ups run through signed-in website UI and banner uploads run via `data/banner_uploader/upload.mjs --manifest <path>` against Chrome remote debugging.
- **Public live dashboard (`fuseki.net/eigenrobot-2027/`):**
  - Canonical static source: [`../public_pages/eigenrobot-2027/`](../public_pages/eigenrobot-2027/) (`index.html`, `about.html`, `app.css`, `app.js`, `catalog.json`). `about.html` is generated: edit [the goals document](eigenrobot-2027-goals.md), then run `python3 scripts/build_eigenrobot_about.py`.
  - Refresher & bundler: [`../scripts/refresh_eigenrobot_2027.py`](../scripts/refresh_eigenrobot_2027.py) — zero-dependency Python 3 script querying `/v0/markets?userId=...` plus incremental `/v0/bets?contractId=...&afterTime=...` (only for markets whose `lastBetTime` advanced) and atomically writing `data.json` with downsampled sparklines and `Market − Astra` gaps. Runs under `fuseki.net`'s existing CSP unchanged (external JS/CSS only, fetches `./data.json`).
  - Route registered in `~/proj/fuseki4_ai/config/public_routes.json` (`/eigenrobot-2027/` → `/srv/fuseki-static/eigenrobot-2027`); published on `tpbeta` 2026-12-20 with a 15-minute refresh timer. Deploy page changes with [`../ops/eigenrobot_2027/install_to_tpbeta.sh`](../ops/eigenrobot_2027/install_to_tpbeta.sh).
  - Layout direction (owner, 2026-12-23): predictions table first, comparisons below it; all-time by default; claims identified by title, never by number; Market − Astra shown as Doubt (at or below zero, red) or Hype (above zero, green); no lines of secondary statistics under primary values. One sentence under the title says where the predictions came from and links to the original post. Red and green are used only for Doubt and Hype; price changes are neutral. Doubt/Hype and 24h Δ sort by signed value, most doubt first by default; only the 24h movers preset ranks by size.
  - **Who moved the prices**: `traderMoves` in `data.json` holds each account's summed `probAfter − probBefore` per market. Every market opened at Astra's probability, so these sums equal the market's whole distance from Astra. On 2026-12-23 accounts Manifold labels as bots caused 3.5 of the 15.0 points, and three accounts (one a bot) caused 12.2. Describe the gap as the market's doubt, not as the share of people who doubt.
  - Page check: `node tests/eigenrobot_browser.cjs path/to/data.json` with Playwright's Firefox.

## Revision under review (2026-12-17): 1 binary market per item + monthly oracle

- **Master review Google Sheet (v2):** [https://docs.google.com/spreadsheets/d/1vCVgGMFmeKt4yq6Mrqwxz2fuYS4gAuwRHLf2dlwguPA/edit](https://docs.google.com/spreadsheets/d/1vCVgGMFmeKt4yq6Mrqwxz2fuYS4gAuwRHLf2dlwguPA/edit)
  - `Markets` tab: all 89 tabular items (+ 2 optional rows) with `<= 120`-char `... [eigenrobot 2027]` titles (max 106 chars), `Include?` dropdowns, untouched verbatim lowercase tweet text, comma-separated 5-tag specific/fun taglists (`eigenrobot 2027` + 1 section tag + 3 item-specific tags; zero `X (Twitter)` or `Technology`), short duplicated draft descriptions (no doxxing boilerplate), and Stage 1 LP-loss formulas.
  - `Topics` tab: all **167 unique specific tags** (**18 existing** verified Manifold topics with `groupId`/slug + **149 new** tight lowercase/acronym tags to create free via `POST https://api.manifold.markets/creategroup`, zero emojis, zero generic buckets like `X (Twitter)`, `Technology`, `AI Research`, `Mathematics`, `Macroeconomics`, `Scandals`, or `Academic Bloodbath`).
  - `Summary` tab: two-stage liquidity math (`100 mana` at launch → `+900 mana` at 24–48h = `1,000 mana` Tier 1 vs. `800 mana` existing-balance Tier 0) and `\$0.01/mana` USD totals.
- **Settled design choices (2026-12-17):**
  - **Format & cadence:** 1 binary market per item (all 89), launched in batches of 5 spaced 5 minutes apart (~90 min total), seeded at Astra 6.3's exact tweet probabilities (30%–95%).
  - **Two-stage equal liquidity:** Launch at `100 mana` each (`8,900 mana` total) so bots only bleed ~`3,922 mana` (~\$39 at `q = 25%`) instead of ~`39,220 mana` (~\$392); 24–48h later, top up equally via `POST /v0/market/{id}/add-liquidity` (`+900 mana` → `1,000 mana` Tier 1 with `20 mana`/unique-trader bonus, requiring ~`17k–20k` extra mana / `\$170–\$200` on top of Ernie's `72,202 mana`; or `+700 mana` → `800 mana` Tier 0 for `\$0` extra cash).
  - **Resolution (no fake `0/50/100`):**
    - **Instant early `YES` (100%):** Resolves YES immediately if `@eigenrobot` (or his published monthly tracker) explicitly marks the item hit / happened / DONE (7-day check for clear typos).
    - **End-of-year (after Jan 1, 2028 final check-in):** Resolves **NO (0%)** if marked a miss, or to any explicit score his report gives. If marked partial, omitted, or `@eigenrobot` goes MIA by Jan 15, 2028, query the current flagship OpenAI **Astra** model (neutral factual prompt with 2027 evidence, **no `eigenprompt`**) for the actual state of play (`0%–100%`) and resolve to that percentage.
  - **Cover banners:** After creation, generate and upload a unique `< 1 MiB` AI cover image for each market using the existing [banner_uploader/upload.mjs](../data/banner_uploader/upload.mjs) Chrome pipeline.
  - **Monthly reminders:** Track `@eigenrobot`'s 13 monthly check-ins (1st of each month, Jan 1, 2027 – Jan 1, 2028, 9:00 AM Central).
- **Verified Manifold pricing & mechanics (`common/src/economy.ts`, `common/src/tier.ts`, `backend/api/src/add-liquidity.ts`, `backend/shared/src/create-contract-helpers.ts`):**
  - Card price: **1 mana = \$0.01 USD** (flat 100 mana/\$1; crypto checkout disabled since 2026-10-23).
  - Creator is the initial LP; `POST /v0/market/{id}/add-liquidity` increments `totalLiquidity` cleanly; `CANCEL` refunds 100% of ante.
  - Tier thresholds: `liquidityTiers = [100, 1000, 10000, 100000]` with unique-bettor bonuses `[6, 20, 30, 40]` mana/trader (up to 50 traders/market).
  - Topic search: `GET https://api.manifold.markets/search-groups?term=...&type=lite` (exposed locally at `GET /api/groups?q=...` on `mm.localhost`); new topics via `POST https://api.manifold.markets/creategroup` (0 mana).
- **External model review (2026-12-17 via `llm-kit`):** Queried both `gpt-6.3-astra` and `gemini-4-argon`; adopted Argon's two-stage liquidity top-up trick, both models' recommendation against `eigenprompt` for fallback grading, and Astra/Argon's live divergence leaderboard / Day-7 Brier meta-market concept.

## Duplicate check and API constraints (2026-12-17)

- `GET /v0/user/eigenrobot`: 404 (no Manifold account under that username).
- Searches for `eigenrobot`, `aatra`, `astra 6.3`, `academic and intellectual bloodbath`, `death of pseudonymity`, and a scan of the 100 newest Manifold markets (covering Dec 16–17, 2026): **0 existing markets** tracking this list or `@eigenrobot`'s resolutions of it.
- Verified against Manifold source (`common/src/contract.ts`, `answer.ts`, `economy.ts`, `tier.ts`, `group.ts`, `backend/api/src/create-market.ts`):
  - `MAX_QUESTION_LENGTH = 120`
  - `MAX_ANSWER_LENGTH = 240`
  - `MAX_DESCRIPTION_LENGTH = 16000`
  - `MAX_ANSWERS = 100` on `POST /v0/market`
  - `MAX_GROUPS_PER_MARKET = 5`
  - Base tier (`liquidityTier: 100`): **100 mana** for `BINARY`; **25 mana per answer** (minimum 100 mana) for `MULTIPLE_CHOICE` with `shouldAnswersSumToOne: false` and `addAnswersMode: "DISABLED"`.
  - Observed `Ernie` balance at research time: 72,202 mana.

## Settled series design

- **Structure:** 8 independent multiple-choice markets (`shouldAnswersSumToOne: false`, `addAnswersMode: "DISABLED"`), one per screenshot section (89 tabular answers, **2,225 mana** total at base tier), plus 1 optional binary pilot meta-market (**100 mana**, total **2,325 mana** if all 9 are published). The 20% prose footnote in Prompt 1 is omitted from Market 1 to stick strictly to the 89 tabular entries.
- **Oracle rule:** Strictly mirrors `@eigenrobot`'s explicit, serious public resolution or grade (from `@eigenrobot`, `@eigenrobot_feet`, or a prediction-market/blog account unambiguously linked by `@eigenrobot`). Any item with no explicit verdict from `@eigenrobot` by **March 31, 2028, 00:00 UTC** resolves **N/A** (refunded).
- **Initial probabilities:** Every multi-choice answer starts at **50%**; Astra 6.3's original percentage is appended in each answer label (`(Astra: XX%)`) for reference without donating day-1 arbitrage mana to NO-sweeping bots.
- **Prompt premise:** Unconditional on Astra 6.3's AI-progress assumption unless `@eigenrobot` himself explicitly resolves an item N/A on that basis.
- **Betting close:** January 1, 2028, 00:00 UTC for the 8 section markets (early resolution allowed per answer if `@eigenrobot` issues an unambiguous call earlier); March 31, 2028, 00:00 UTC for the binary pilot meta-market.
- **Trading policy:** Criteria include an explicit pseudonymous-oracle risk notice and state that `Ernie` will not trade in these markets.

## Series drafts and verified topics

All topic IDs were verified live via `GET /v0/group/{slug}` on 2026-12-17:

| Slug | Group ID | Name |
|---|---|---|
| `ai` | `yEWvvwFFIqzf8JklMewp` | 🤖 AI |
| `twitter` | `Y8DDxYXrqOlQFv5AsilH` | ✖️ X (Twitter) |
| `technology-default` | `IlzY3moWwOcpsVZXCVej` | 🖥️ Technology |
| `science-default` | `XMhZ5LbQoLMZiOpQJRnj` | 🧪 Science |
| `politics-default` | `UCnpxVUdLOZYgoMsDlHD` | 🗳️ Politics |
| `us-politics` | `AjxQR8JMpNyDqtiqoA96` | 🇺🇸 US Politics |
| `economics-default` | `p88Ycq6yFd5ECKqq9PFO` | 🏦 Economics |
| `finance` | `CgB83AAMkkOHSrTnzani` | 💵 Finance |
| `business` | `pmK8sntWL1SDkMm53UBR` | 💼 Business |
| `internet` | `raDuDKuBOp5D9l7301XV` | 🌐 Internet |
| `culture-default` | `eJZecx6r22G2NriYYXcC` | 🎨 Culture |
| `celebrities` | `4QIcUOfCSSha0JZHAg9X` | 🧑‍🎤 Celebrities |
| `academia` | `b19ee4b4-e0ba-4ed2-b000-bce54d6e3b76` | Academia |
| `history` | `J32Si3DhXq2184I9k4PB` | History |
| `meta` | `6641f4ac-95bf-4770-b8e5-80354a830ec2` | Meta |

### Draft files (all in [`../drafts/`](../drafts/README.md))

- [eigenrobot-2027-00-meta-grading](../drafts/eigenrobot-2027-00-meta-grading.md) — Optional binary pilot (100 mana, closes 2028-03-31 UTC)
- [eigenrobot-2027-01-ai-breakthroughs](../drafts/eigenrobot-2027-01-ai-breakthroughs.md) — Prompt 1: General AI & 2027 breakthroughs (13 answers, 325 mana)
- [eigenrobot-2027-02-academic-bloodbath](../drafts/eigenrobot-2027-02-academic-bloodbath.md) — Section 2A: Academic and intellectual bloodbath (11 answers, 275 mana)
- [eigenrobot-2027-03-politics-government](../drafts/eigenrobot-2027-03-politics-government.md) — Section 2B: Politics and government (12 answers, 300 mana)
- [eigenrobot-2027-04-private-sector](../drafts/eigenrobot-2027-04-private-sector.md) — Section 2C: The private sector (9 answers, 225 mana)
- [eigenrobot-2027-05-death-of-pseudonymity](../drafts/eigenrobot-2027-05-death-of-pseudonymity.md) — Section 2D: The death of pseudonymity (11 answers, 275 mana)
- [eigenrobot-2027-06-sex-kinship-domestic](../drafts/eigenrobot-2027-06-sex-kinship-domestic.md) — Section 2E: Sex, kinship, and domestic arrangements (9 answers, 225 mana)
- [eigenrobot-2027-07-historical-record](../drafts/eigenrobot-2027-07-historical-record.md) — Section 2F: The historical record (12 answers, 300 mana)
- [eigenrobot-2027-08-unpleasant-society](../drafts/eigenrobot-2027-08-unpleasant-society.md) — Section 2G: Things we learn about human society that cause a great deal of unpleasantness (12 answers, 300 mana)

## Pilot vs. full publication order

If testing engagement before committing all 2,225 mana:
1. Publish `eigenrobot-2027-00-meta-grading` (100 mana) plus 1–2 highest-interest sections — `eigenrobot-2027-05-death-of-pseudonymity` (275 mana) and `eigenrobot-2027-01-ai-breakthroughs` (325 mana).
2. Share the links with `@eigenrobot` (optional draft reply below — never posted automatically).
3. Publish the remaining 6 sections if `@eigenrobot` confirms he plans to score the list or starts creating his own markets.

## Optional draft X reply (for Ernest to review and post manually)

> Turned your Astra 6.3 2027 list into Manifold markets resolving on how you grade each one at the end of 2027 (N/A if you don't score them): [LINK(S)]. Are you planning to post a 2027 scorecard or run your own markets on these?

## Omitted prose footnotes from screenshots

Recorded for completeness; excluded from the 89 tabular answers:
- Photo 3 (end of Prompt 1): *"i'd also put perhaps 20% on something happening that makes this entire list look embarrassingly provincial."*
- Photo 12 (end of Section 2D, unscored): *"i would be particularly interested in the discovery of people who have independently achieved substantial intellectual influence in multiple apparently unrelated communities under different identities."*
