# Changelog

All notable changes to `@dormy/skeletonkey`. Dates are America/New_York.

## 0.4.0 — unreleased (prepared 2026-11-24; publish is triggered by a human)

### Added
- **Local account vault — `skeletonkey account add | list | show | disable | enable`** (ND-1).
  Account metadata (`accounts.yaml`) is kept apart from secrets; only masked
  email hints and `vault://` references are ever written or printed. The email
  comes from a hidden prompt or `--email-stdin`; `--email <value>` is refused
  (exit 64). Read-only MCP tool `list_accounts`.
- **Vault entries + `skeletonkey run --env NAME=vault://entry[.field] -- <cmd>`**:
  injects a secret into one child process and redacts it from the child's
  output.
- **Guided signup — `skeletonkey signup list | start | status | complete | abandon`**
  (ND-2) for Apify, SerpApi, Firecrawl, Exa, GitHub and Apollo. `start` opens
  the vendor's own signup page and always reports `needs_human` (captcha,
  terms, payment stay with a person); `complete` binds the key through a
  hidden prompt. Read-only MCP tool `signup_status`.
- **Weekly monitor — `skeletonkey monitor run | report | install-help`** (ND-5):
  checks each account against the vendor's own usage API, compares it with the
  local ledger, and alerts through a local OS notification plus a redacted
  weekly report. Never installs a schedule. Read-only MCP tool
  `monitor_status`. Exit `78` (`monitor_alert`) when anything needs a human.
- **Index: `usage_api`** facts on rows (ND-4), structured core fields
  (`endpoints`, `auth`, `pricing`, `official_docs_url`; ND-8) and collection
  scope / visibility (ND-7).
- README: five-step quick start.
- **Aggregator profiles — `site/data/aggregator-profiles.json`** (ND-23a): a
  hand-maintained overlay that is the single source of truth for the
  `/apis/aggregators/` section, with one row per aggregator (`kind`,
  `size_claim`, `billing`, `access`, `auth`, `skills[]`,
  `representative_tools[]`, `featured`, `hidden`). Covers Glasser, treg,
  Flatkey, Monid, and two new entries, o11 and Context.dev (flagged
  `first-party`, per PM direction), plus one newly evaluated candidate,
  Deepline, reselling third-party data providers. The existing seven
  index-derived aggregators (Apify Store, RapidAPI, Zyla API Hub, Eden AI,
  API.market, Agentic Market, x402scan) get minimal profiles carried over
  from `routes/aggregators.json`. Validated unconditionally by
  `check_aggregator_profiles()` in `validate.py`.
- **`/apis/aggregators/` directory and detail pages, generated from
  `aggregator-profiles.json`** (ND-23b): the overview lists data-driven
  filter chips (`kind`, has-skills), a skills-and-packaged-workflows
  highlight band, a 6-column compare table, and (once a category passes 10
  entries) a compact list for non-featured rows; each detail page runs hero
  → skills → representative tools → Connect → a one-line directory
  comparison → Sources, with every scale/billing claim marked
  vendor-stated, source-linked and dated. `kind` gained a `marketplace`
  member (Bei, 2026-12-05) for per-API-subscription gateways (RapidAPI,
  Zyla API Hub, API.market); a new `tags` field (closed enum, today just
  `x402-crypto`) drives the "x402 crypto pay" badge on Agentic Market and
  x402scan without any slug hardcoded in the templates. ColdIQ (never
  collected) and APILayer (a single vendor's own API suite, not a
  multi-vendor aggregator) are not in this section; Flatkey and Eden AI,
  previously hidden by the "LLM routers default hidden" rule, are now shown
  (Bei, 2026-12-05) and Eden AI's `kind` changed `llm-router` → `reseller`
  (it resells OCR/speech/translation/vision APIs from many vendors, not
  just LLM routing).

### Removed
- **LLM inference endpoints dropped from the catalog** (ND-21, Bei 2026-12-05:
  "关于 LLM 的 endpoint 都先去掉，没什么意义，focus 在工具和 data 上"). Twelve
  vendors that only sold model inference (`alibaba-cloud`, `amazon-bedrock`,
  `anthropic`, `baidu-qianfan`, `deepseek`, `google-gemini`, `macaron`,
  `microsoft-azure-ai`, `moonshot-ai`, `openai`, `xai`, `zhipu-ai`) plus
  `nvidia-nim`, `mistral-responses-api` and `longcat-api-platform` are removed
  outright, not just hidden; the OpenRouter model-router aggregator is removed
  the same way (ND-21), and APILayer the same way again (ND-23b, 2026-12-05:
  a single vendor's own API suite, not a multi-vendor aggregator) --
  `site/data/routes/aggregators.json` is hand-edited for both removals rather
  than regenerated via `export_site_data.py`, because the external research
  index that script reads from is stale and still carries OpenRouter; running
  it now would reintroduce a row already removed on purpose. On mixed
  vendors, only the model-inference part was dropped:
  MiniMax's `POST /v1/chat/completions` endpoint and its "plus MiniMax text
  models" capability text, Octen's embeddings capability text, and Sunra's
  `llm chat completion` capability tag. `typesafe` (a calibrated decision
  model, not chat/completions) and all crypto/x402 entries are unchanged.
  `data/apis/llm-models.yaml` goes from 13 rows to 1; the shard total goes
  from 162 to 150.

### Security
- Monitor: keys are sent over https only, to the one hardcoded official host;
  a cross-host redirect is a hard `error` (the other host is never contacted);
  state file, `--json` and `monitor_status` are redacted; unparseable 2xx
  responses are `parse_error`, not `ok`; hourly-reset counters (GitHub
  `/rate_limit`) are not compared week over week; alert thresholds of `0` or
  less fall back to the defaults with a warning (ND-6 findings).
- Signup/accounts: a 13–19 digit Luhn-valid value offered as a key is refused
  and never stored or echoed (exit `76` `card_number_rejected`; the signup
  stays `needs_human`); `--email=<value>` on `signup` is refused; unknown
  options never echo a value after `=` (ND-3 findings).
- A vault that cannot be decrypted (wrong `SKELETONKEY_PASSPHRASE`) now exits
  `68` (`vault_locked`) on every command, not `1`.

### New exit codes
- `76` `card_number_rejected`, `78` `monitor_alert`.

## 0.3.0

First npm release as `@dormy/skeletonkey`: trusted runner, approvals, spend
policy, secure input, redaction, domain allowlist, kill switch, `init` wizard
with Claude Code / Codex registration. See README "What v0.3 adds".
