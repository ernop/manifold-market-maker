# `@eigenrobot` / Astra 6.3 2027 predictions — research and series plan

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

### Unchecked context
Public tweet endpoints (`api.fxtwitter.com`, `cdn.syndication.twimg.com`) return the root tweet, quoted chain, and all 18 full-resolution images, but do not expose reply threads, and Chrome remote debugging was unavailable during research. The 71 replies under `2133061101814157667` were not read; check them before publishing in case `@eigenrobot` already linked markets or posted specific resolution rules.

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
