# SkeletonKey API index — three aggregator catalogs

An index of the tools/APIs listed by three agent-tool aggregators — **Glasser**
(glasser.ai), **Monid** (monid.ai) and **Flatkey** (flatkey.ai) — reduced to the
**underlying provider** as the unit of record.

The point of the index is *existence* and *how to reach the vendor directly*.
It deliberately does **not** reproduce the aggregators' own descriptions, prices
or markups. Every `capability` line is our own one-sentence summary; prices and
free tiers are left `null` because they were not verified against the vendor's
own pricing page.

Scrape date / `checked_date` on every entry: **2026-10-25** (24 ids checked a
day later, **2026-10-26** — see `curated.STRUCTURED` in *Preserving hand-filled
fields* below).

## Layout

Vendor-direct rows belong in root `apis.yaml`, whether or not a catalog also
lists the vendor. treg (`treg`) is recorded there with vendor-documented auth
and offerings/free-access notes checked on 2026-10-28, and the twelve vendors
the treg `rea-growth` skill calls
(`tinyfish`, `predictleads`, `dataforseo`, `akta`, `cloro`, `scrapecreators`,
`serpapi`, `adyntel`, `anyapi`, `tikhub`, `crawl4ai`, `harvestapi`) were added
there on 2026-10-30 with `status: docs-verified` and the endpoints that skill
uses in `offering.highlights`. They are not written into the shards because the
shard shape has no room for what they carry — `auth_header`, `base_url`,
`human_steps`, the full `billing` block, `offering` — and because **the shards
are generated**: a hand edit here is overwritten by the next `build.py` run.

Nine of those twelve (`tinyfish`, `predictleads`, `dataforseo`, `akta`,
`cloro`, `scrapecreators`, `serpapi`, `anyapi`, `tikhub`) *are* in these
shards, seen in an aggregator catalog. Nothing was removed: the root row wins
the merge by name/registrable domain, the shard row is dropped as a
`merged_duplicate`, and the root row inherits its `seen_in` carriage, so
"Glasser and Monid carry DataForSEO" survives on the richer row. Root entries
are loaded alongside the generated shards and survive regeneration; the counts
below describe only the aggregator shards.

A vendor-direct row that needs **only** the shard's 17 fields can live in a
shard instead: see *Vendor-direct rows* below.

```
data/apis/
  <category>.yaml        26 shards, top-level key `apis:` (one list per category)
  README.md              this file
  scripts/validate.py    schema validator (exit 0 = pass)
  scripts/build.py       regenerates the shards from raw/
  scripts/curated.py     hand-written per-provider facts used by build.py
  raw/                   cached scrape artifacts -- NOT in the repo, see below
```

`raw/` is listed in the root `.gitignore` and is not committed: it holds
verbatim third-party catalog captures (45 files, ~8 MB) that `scripts/build.py`
reads but nothing in the repo ships. To run `scripts/build.py`, place a `raw/`
directory with those captures under `data/apis/` yourself; without it, every
other file here -- the committed shards, `validate.py`, `curated.py` -- works
as normal.

Validate with:

```
python3 data/apis/scripts/validate.py
# shards: 26   entries: 150   unique ids: 150
# OK: all entries valid
```

`validate.py` uses PyYAML when importable and falls back to a small
indentation-driven reader for the YAML subset these shards use — nested
mappings, block and inline lists, quoted and bare scalars, and folded/literal
block scalars — so it runs on a bare interpreter too. (The original fallback
understood only one flat level of keys, which the nested `offering:` block
below would have broken.) Anchors, aliases, multi-document streams and flow
mappings are outside the subset and absent from these files.

## The optional `offering` block

Every row may carry one `offering:` mapping describing **what the vendor
offers**. It is optional and every field inside it is null-when-unknown, so the
162 rows generated before it existed validate unchanged.

Layer 1 — `summary` (one line, ≤ 200 chars), `categories` (≤ 12, from a closed
list of 30), `endpoint_count` / `model_count` (approximate, and only a number
the vendor itself states), `count_note`, `free_tier`
(`available` / `what` / `limits` / `requires_key` / `requires_account`),
`connect` (`base_url` / `auth` / `auth_header` / `auth_format`), `catalog_url`
(the **vendor's own** catalog page), `verified_url` + `verified_date`, and
`source_urls`.

Layer 2 — `highlights`, at most **15** rows of
`{id, kind: model|endpoint, free, note, url}`: a sample of the free or notable
models/endpoints, never a full catalog. An agent that needs the whole list
fetches `catalog_url` live.

The rules, enforced identically here and by `skeletonkey apis validate` (see
`src/apis.ts`, and the drift test in `test/offering.test.ts`): a free tier that
claims to exist must say *what* is free; `verified_url` and `verified_date` are
required together; `connect.auth: none` is a fact and may not sit beside an
`auth_header` (`null` is "nobody checked"); `summary` is one line;
`categories` come from the closed list; `highlights` is capped and may not be an
empty list.

`access_mode` also accepts **`keyless`** (the vendor documents no credential at
all) and **`wallet-x402`** (the only documented way to pay is a crypto wallet —
recorded as a fact; SkeletonKey itself pays in fiat only), beside the original
`intermediary` / `own-account` / `byok` / `unknown`.

A row whose vendor documents more than one way in may carry an optional
`access_modes:` list (`["own-account", "wallet-x402"]`). Element 0 must equal
`access_mode`, which stays the one SkeletonKey uses. `OPTIONAL` at the top of
`validate.py` is the single list of keys a row *may* carry — `offering` and
`access_modes` today — so a row carrying neither is exactly as valid as it was
before either existed, and anything **not** in that list is still rejected as an
unexpected key.

**No shard row carries an `offering` block yet, and `build.py` does not emit
one.** The three aggregator catalogs do not publish Layer 1 facts about the
underlying vendor, and copying their descriptions would describe the aggregator
(see the note at the top of this file). Vendor-direct offerings therefore live
in root `apis.yaml`; the schema exists here so a future, vendor-sourced shard
can carry one without a schema change.

## The optional `usage_api` block

Every row may carry one `usage_api:` mapping recording whether the vendor
documents an API to check your **own** usage, spend or quota -- separate from
the product API the rest of the row describes. It is optional, so a row
without one validates exactly as it did before the field existed.

Fields: `available` (`true` / `false` / `null` for "not verified in official
docs" -- never guessed), `method` (`GET` / `POST` / `PUT` / `PATCH` / `DELETE`,
required and non-null when `available` is `true`), `path` (the endpoint URL or
path, required and non-null when `available` is `true`), `docs_url` (the
official docs page actually consulted, required and non-null whenever
`available` is `true` or `false`), `limits` (auth/plan/rate restrictions, in
the vendor's own words), `notes`, and `checked_date` (required on every block
that exists).

The rules are enforced identically here and by `skeletonkey apis validate`
(see `src/apis.ts`): unknown keys are rejected, `method`/`path` cannot be null
when `available` is `true`, and `docs_url` cannot be null when `available` is
`true` or `false` -- a verified fact needs the page it was verified on.


## The structured core fields (ND-8)

Five more optional fields, independent of `offering` above and validated the
same way by both `validate.py` and `src/apis.ts` (and checked for drift by
`test/structured-fields.test.ts`):

- **`official_docs_url`** -- http(s) URL or null. The vendor's **own** official
  API documentation, never an aggregator's page. `null` = not verified.
- **`auth`** -- null, or `{type, header, format, docs_url}`. `type` is one of
  `api_key | bearer | oauth2 | basic | none | other | unknown` and is required
  whenever the block exists. `header`/`format` must be null when `type` is
  `none` (nothing to name), and `format` is a placeholder TEMPLATE such as
  `"Bearer <API_KEY>"` that must contain a `<...>` placeholder -- never a real
  secret.
- **`pricing`** -- null, or `{model, free_tier, starting_price_usd, unit,
  pricing_url, notes}`. `model` is one of `free | freemium | pay_as_you_go |
  subscription | prepaid_credits | contact_sales | unknown`, or null.
  `starting_price_usd` is never guessed.
- **`endpoints`** -- null, or a list of at most 50 `{method, path, base_url,
  summary, returns, docs_url}` rows. `null` means not verified yet; `[]`
  means verified that there is **no** official self-serve API surface to
  list, which requires a non-empty `endpoints_note`. `method` is uppercase
  HTTP; `path` starts with `/`; duplicate `(method, path)` pairs in one row
  are an error (see `endpoints[].base_url` below for how a shared host
  changes that).
- **`endpoints_note`** -- string or null, one line, at most 300 characters:
  why `endpoints` is empty or partial.

No shard row carries any of these yet, because the aggregator catalogs do not
publish a vendor's own docs URL, auth/pricing specifics or endpoint catalog --
`build.py` never invents one of these five fields itself. See "Preserving
hand-filled fields" below for how a rebuild keeps a hand-filled value instead
of wiping it -- the mechanism is generic and covers these five fields the
same way it covers `offering` and any other hand-filled extra a shard row
carries.

### `endpoints[].base_url` (ND-16)

Some vendors serve different endpoints of the same API from different hosts
-- TinyFish documents `POST /v1/automation/run-sse` on `agent.tinyfish.ai`,
`POST /` + `DELETE /{session_id}` on `api.browser.tinyfish.ai`, and `GET /`
on `api.search.tinyfish.ai`. Without a way to say which host a given `path`
is relative to, those three `GET /`-shaped rows would look identical (or
worse, collide as duplicates). `base_url` says which host (+ optional path
prefix) one specific endpoint row is served from:

- **Optional.** Absent means not verified yet -- same as every other
  endpoint-row field. Never written as `base_url: null`: `build.py` omits
  the key entirely when it is absent, unlike `summary`/`returns`/`docs_url`
  on the same row, which always print (`null` when unknown). A shard with an
  explicit `base_url: null` still parses -- the validator rejects it with
  "expected a string (omit the key when unknown)" rather than silently
  accepting it as "unverified".
- **Value**: an absolute `https://` URL with a host, no userinfo, no query
  string, no fragment, no trailing slash, and no whitespace. `http://` is
  rejected -- keys/secrets are injected into requests at request time, and an
  `http://` base_url would send them in cleartext. May carry a path prefix,
  e.g. `https://api.example.com/v2`. Never a path-template placeholder
  (`{...}`) -- a token-in-the-host service like QuickNode's
  `{your-endpoint-name}.quiknode.pro/{your-token}/` just omits `base_url`
  for that row.
- **Full request URL** is `base_url + path`. The no-trailing-slash rule on
  `base_url` plus the required leading `/` on `path` (already enforced
  above) is what keeps that concatenation unambiguous.
- **Duplicate detection**: the `(method, path)` dedupe key above becomes
  `method base_url+path` for a row that carries `base_url` -- so `GET /` on
  two different hosts is not a duplicate, but the same `method` +
  `base_url` + `path` repeated within one row still is.

Validation errors (`<row>` is `entries[N].endpoints[M]` in `src/apis.ts`,
`<category>.yaml[N].endpoints[M]` in `validate.py`):

```
<row>.base_url: expected an absolute https URL with a host
<row>.base_url: expected no trailing slash (path carries the leading "/")
<row>.base_url: expected no query string, fragment, credentials or whitespace
<row>.base_url: expected no "{...}" placeholders
<row>.base_url: expected a string (omit the key when unknown)
```

Like the rest of `endpoints[]`, a hand-filled `base_url` is preserved
through a `build.py` rebuild by the generic "Preserving hand-filled fields"
mechanism below -- `endpoints` as a whole is never computed from `raw/`, so
the entire list (base_url included) always comes from the old shard row.

## ND-12 pricing gate

Four more fields nested in `pricing` (independent of the five ND-8 fields
above), plus two new top-level row fields and one derived field -- validated
identically by `validate.py` and `src/apis.ts`, and checked for drift by
`test/pricing-gate.test.ts`. The point: tell a human or an agent, at a
glance, whether an API can be reached for free or pay-as-you-go, or whether
it forces a recurring commitment or a sales call first -- and if it does,
where else to get the same capability.

### `pricing.*` (nested, all optional, all null-when-unknown)

| field | type | meaning |
|---|---|---|
| `api_access_gate` | enum or null | what stands between you and the API -- see below |
| `min_monthly_usd` | number ≥ 0 or null | the subscription's minimum monthly fee, only when `api_access_gate` is `subscription_required` |
| `min_prepay_usd` | number ≥ 0 or null | the minimum prepaid balance, only when `api_access_gate` is `prepaid_min` |
| `gate_source_url` | http(s) URL or null | the vendor's own pricing page the gate was read from |

`api_access_gate` is one of:

- **`none`** -- free, or pure pay-as-you-go: no gate at all.
- **`prepaid_min`** -- must prepay a minimum balance, but there is no
  monthly fee. The minimum goes in `min_prepay_usd`.
- **`subscription_required`** -- there is no API access without a paid
  subscription. The minimum monthly fee goes in `min_monthly_usd`.
- **`contact_sales`** -- the API is reachable only through a sales process.
- **`unknown`** -- nobody has checked the vendor's own pricing page yet.
- `null` -- same as `unknown`, for a row nobody has touched at all.

`min_monthly_usd` is **only allowed** (non-null) when the gate is
`subscription_required`, and `min_prepay_usd` only when it is `prepaid_min`
-- a minimum attached to the wrong gate is rejected, the same way
`starting_price_usd` is never guessed elsewhere in this file.
`gate_source_url` is **required** whenever `api_access_gate` is set and is
not `unknown` -- a real claim about how the API is gated needs the page it
came from; `unknown` (nobody checked) and `null` need no source.

### `alternatives` / `alternatives_note` (top-level, optional)

- **`alternatives`** -- null/absent, or a list of
  `{vendor_id, why, access_gate}`:
  - `vendor_id` -- non-empty string. Must resolve to an existing index
    entry: a shard row's `id` in `data/apis/*.yaml`, or a root `apis.yaml`
    entry's `name` -- **never invented**. Must not equal this row's own id,
    and must not repeat within one list.
  - `why` -- non-empty single-line string, at most 200 characters.
  - `access_gate` -- one of `none | prepaid_min | subscription_required |
    contact_sales` (the same five values as `pricing.api_access_gate`,
    **minus** `unknown` -- `unknown` says nothing about how the alternative
    itself is gated, so it cannot describe one).
- **`alternatives_note`** -- single-line non-empty string, at most 300
  characters, or null.

These two are **required together with the gate**, never independent of it:

- When `pricing.api_access_gate` is `subscription_required` or
  `contact_sales`: `alternatives` must be a list (non-null). An empty list
  (`[]`) is allowed, but then `alternatives_note` is required -- say in
  words why there is nowhere else to go.
- For every other gate (including `unknown`, `null`, or no `pricing` block
  at all): `alternatives` and `alternatives_note` must both be absent or
  null. A row nobody has gated has nothing to route around yet.

### `cost_badge` (top-level, derived -- never hand-fill this)

| `pricing.api_access_gate` | `cost_badge` |
|---|---|
| `none`, `prepaid_min` | `green` |
| `subscription_required`, `contact_sales` | `red` |
| `unknown`, `null`, or no `pricing` block at all | `gray` |

`cost_badge` is **never hand-filled**: `build.py` writes it on every row whose
`pricing` carries an `api_access_gate` key (any value, `unknown` included),
computed from that row's own `pricing` *after* hand-filled fields have been
merged back onto it (see "Preserving hand-filled fields" below). A row with no
gate verdict gets no `cost_badge` line and rebuilds byte-identical to before
ND-12; loaders treat it as `gray` (`IndexEntry.costBadge` in `src/apis.ts`).
The four gate keys inside `pricing` (`api_access_gate`, `min_monthly_usd`,
`min_prepay_usd`, `gate_source_url`) are likewise emitted only when present --
no explicit nulls are added to a pricing block nobody gate-checked.
The validators only ever check that a `cost_badge` present on a row (old
data a human typed in, or a stale regenerate) still agrees with what
`pricing.api_access_gate` derives -- a row with no `cost_badge` at all is
still valid. A mismatch is rejected with:

```
<row>.cost_badge: derived field; expected <x> from pricing.api_access_gate, got <y> (do not hand-edit; run build)
```

`src/apis.ts` exports the mapping as `deriveCostBadge(pricing)` (constants
`API_ACCESS_GATES`, `ALTERNATIVE_ACCESS_GATES`, `COST_BADGES`); the index
loader (`loadApiIndex` / `buildApiIndex`) also sets a computed `costBadge`
property on every loaded entry, so a consumer never has to call
`deriveCostBadge` itself. `validate.py` exports the same mapping as
`derive_cost_badge(pricing)`.

### Every validation error string

```
<row>.pricing.api_access_gate: expected one of none | prepaid_min | subscription_required | contact_sales | unknown or null
<row>.pricing.min_monthly_usd: expected a non-negative number or null
<row>.pricing.min_monthly_usd: only allowed when pricing.api_access_gate is subscription_required
<row>.pricing.min_prepay_usd: expected a non-negative number or null
<row>.pricing.min_prepay_usd: only allowed when pricing.api_access_gate is prepaid_min
<row>.pricing.gate_source_url: expected an http(s) URL or null
<row>.pricing.gate_source_url: required when pricing.api_access_gate is set and not unknown (what proves the gate?)
<row>.alternatives: required (a list) when pricing.api_access_gate is subscription_required or contact_sales
<row>.alternatives: must be absent or null unless pricing.api_access_gate is subscription_required or contact_sales
<row>.alternatives: expected a non-empty alternatives_note when alternatives is [] -- say where else to go
<row>.alternatives[N]: expected a mapping
<row>.alternatives[N].<field>: unknown field
<row>.alternatives[N].vendor_id: expected a non-empty string
<row>.alternatives[N].vendor_id: must not equal this row's own id
<row>.alternatives[N].vendor_id: duplicate vendor_id '<id>'
<row>.alternatives[N].vendor_id: unknown vendor '<id>' -- not a shard id or apis.yaml name
<row>.alternatives[N].why: expected a non-empty string
<row>.alternatives[N].why: expected a single line (no line breaks)
<row>.alternatives[N].why: expected at most 200 characters, got <n>
<row>.alternatives[N].access_gate: expected one of none | prepaid_min | subscription_required | contact_sales
<row>.alternatives_note: expected a non-empty string or null
<row>.alternatives_note: expected a single line (no line breaks)
<row>.alternatives_note: expected at most 300 characters, got <n>
<row>.alternatives_note: must be absent or null unless pricing.api_access_gate is subscription_required or contact_sales
<row>.cost_badge: derived field; expected <x> from pricing.api_access_gate, got <y> (do not hand-edit; run build)
```

### `data/apis/scripts/derive_cost_badge.py`

A standalone script that rewrites/inserts/removes `cost_badge` lines
directly in the shard YAML text, for exactly the reason `build.py` cannot be
run in a clean clone: `raw/` is not committed (see "Layout" above). It
mirrors `build.py`'s own rule exactly: a row only gets a `cost_badge` when
its `pricing` block carries an `api_access_gate` key (a row with none gets
NO `cost_badge` line, and a stale one is removed), and on a gated row the
line lands right after the last ND-8/ND-12 structured block present
(`official_docs_url`, `auth`, `pricing`, `endpoints`, `endpoints_note`,
`alternatives`, `alternatives_note`), exactly where `emit_row` would put it.
It never touches anything but `cost_badge` lines, is idempotent (a second
run changes nothing), and supports `--check` (reports what would change,
without writing, exit 1 if anything would):

```
python3 data/apis/scripts/derive_cost_badge.py [--check] [dir]
```

91 shard rows (the non-LLM rows in ND-12 scope) carry the four `pricing.*`
gate keys, hand-filled from each vendor's own pricing pages and docs only --
`unknown` wherever the page did not settle it; the 6 red rows also carry
`alternatives` (see `handoffs/ND-12-backend.md` for counts and reasons).
`build.py` preserves all of them (and
the four new `pricing.*` keys) across a rebuild exactly as it does the five
ND-8 fields, emitting `alternatives` then `alternatives_note` right after
them -- see "Preserving hand-filled fields" below, which already covers
these generically.

## ND-18b cost_label

Two more fields, both nested in `pricing` (independent of everything above):
one hand-filled, one derived from it plus the ND-12 gate -- validated
identically by `validate.py` and `src/apis.ts`, and checked for drift by
`test/pricing-gate.test.ts` / `test/cost-label.test.ts`. The point: give a
human or an agent a single short answer -- FREE, PAYG, or SUBS -- to "can I
reach this API without a recurring commitment," one step more decisive than
`cost_badge`'s green/red/gray.

### `pricing.free_usage_source_url` (hand-filled)

The vendor's own page documenting a USABLE free allowance -- not a one-time
signup/trial credit, a marketing claim with no numbers, or a page that only
exists because someone BELIEVES the API is free. An http(s) URL, or absent.
Only allowed -- and, once allowed, required -- when the derived `cost_label`
(below) is `FREE`. Never hand-fill `cost_label` itself to force this: the
URL has to earn `FREE` through the gate first (see the derivation table).

### `pricing.cost_label` (derived -- never hand-fill this)

| condition | `cost_label` |
|---|---|
| `api_access_gate` is `subscription_required` | `SUBS` |
| `api_access_gate` is `none`, AND a sourced http(s) `free_usage_source_url` is present | `FREE` |
| `api_access_gate` is `none` (no sourced free URL), or `prepaid_min` | `PAYG` |
| `api_access_gate` is `unknown`, `contact_sales`, missing, or no `pricing` block at all | no `cost_label` key (null) |

Read top to bottom, first match wins. `pricing.model` is never consulted --
only the gate is. Two things fall out of that order that are easy to miss:

- `SUBS` requires a verified `subscription_required` gate. `model:
  subscription` alone never produces `SUBS` -- a vendor billing itself as a
  subscription says nothing about whether the API *access* itself requires
  one; a row with `api_access_gate: none` (or `prepaid_min`) and `model:
  subscription` is `FREE`/`PAYG` like any other `none`/`prepaid_min` row, not
  `SUBS`.
- `prepaid_min` is **never** `FREE`, even alongside a one-time trial or
  signup credit -- the same split `cost_badge` already draws (`prepaid_min`
  is `green`, not free). A vendor that requires a prepaid balance before the
  API answers is pay-as-you-go, not free, no matter how the first dollars
  arrived.

`cost_label` is **never hand-filled**: `build.py` computes it (via
`derive_cost_label` / `deriveCostLabel`) from the merged row's own `pricing`
-- AFTER `merge_preserved` has already restored any hand-filled
`free_usage_source_url` from the old shard, same timing `cost_badge` follows
for `api_access_gate`. A row whose derivation is null gets no `cost_label`
key at all and rebuilds byte-identical to before ND-18b. The validators only
ever check that a `cost_label` present on a row still agrees with what
`pricing` derives -- a row with no `cost_label` at all is always valid, the
same split `cost_badge` draws between "derivable and present" and "not yet
regenerated." A mismatch, OR a `cost_label` key present (any value,
including an explicit null) when the derived value is null, is rejected:

```
<row>.pricing.cost_label: derived field; expected <x> from pricing, got <y> (do not hand-edit; run build)
<row>.pricing.free_usage_source_url: expected an http(s) URL or null
<row>.pricing.free_usage_source_url: required when the derived cost_label is FREE (what proves the free allowance?)
<row>.pricing.free_usage_source_url: only allowed when the derived cost_label is FREE
```

`src/apis.ts` exports the mapping as `deriveCostLabel(pricing)` (constant
`COST_LABELS`); `validate.py` exports the same mapping as
`derive_cost_label(pricing)` (constant `COST_LABELS`).
`data/apis/scripts/derive_cost_badge.py` (despite the name -- see below) also
keeps the nested `pricing.cost_label` line in sync in a clean clone, the same
way it already does for the top-level `cost_badge`:

```
python3 data/apis/scripts/derive_cost_badge.py [--check] [dir]
```

`--check` reports drift in EITHER field (and exits 1 if either is out of
sync); running it for real writes both. It places a new `cost_label` line as
the LAST key inside the row's `pricing:` block (after `free_usage_source_url`
when present), never touches `free_usage_source_url` itself (that one is
hand-filled, read from the shard, never written by this script), and is
idempotent -- a second run changes nothing.

## ND-20a: endpoint product/price/rate_limit/kind, vendor purpose/use_when, aggregator preview

Three additions for the API-page layout rework, all optional and validated
identically by `validate.py` and `src/apis.ts` (checked for drift by
`test/nd20a-layout-data.test.ts`). Unlike every ND-8/ND-12/ND-18b field above,
**none of these is null-when-unknown**: "unknown" means the key is **omitted**,
never present with an explicit `null` -- a `null` on any of them is rejected.
`base_url` started as an ND-20a field too, but it follows its own (ND-16)
rule set -- see `endpoints[].base_url` above -- since ND-16 and ND-20a added
it independently and the two were merged (ND-16-merge) into one contract.

### `endpoints[]` row fields

| field | type | meaning |
|---|---|---|
| `product` | string, <=40 chars | short capability name shown beside this row, e.g. "Search" |
| `price_usd` | number >= 0 | USD price per `price_unit` |
| `price_unit` | string, <=60 chars | e.g. "per request", "per minute" -- required iff `price_usd` is present, and vice versa |
| `rate_limit` | string, <=160 chars, one line | a short limit statement |
| `kind` | `"product"` \| `"account"` | absent means `"product"` -- `"account"` marks wallet/usage-check plumbing, not a billed capability |

If `base_url` is present and `path` is **absolute** (starts with `http`), that
is an error: `path` is always relative to `base_url` when one is given -- a
stricter rule than ND-16 shipped with on its own, kept in the merge. See
`endpoints[].base_url` above for the dedupe-key and value rules `base_url`
itself follows.

### Vendor-level `purpose` / `use_when`

Two new optional top-level shard/`apis.yaml` keys:

- **`purpose`** -- one line, non-empty, at most 200 characters: what this
  vendor's API is for.
- **`use_when`** -- a list of 2-4 one-line, non-empty strings, each at most
  140 characters: usage scenarios (not "direct vs. aggregator" comparisons).

Filled so far only on `tinyfish` (web-scraping.yaml). Every other row is
unaffected: a row without either key is exactly as valid as it was before
ND-20a.

### `data/apis/scripts/build.py`

`ENDPOINT_EXTRA_KEYS` (`product`, `price_usd`, `price_unit`, `rate_limit`,
`kind`) are emitted on an `endpoints[]` row **after** the existing
`ENDPOINT_KEYS` (`method`, `path`, `base_url`, `summary`, `returns`,
`docs_url` -- `base_url` moved into this list in the ND-16-merge, right
after `path`), and only when present on the row -- an endpoint row nobody
filled these on rebuilds byte-identical to before ND-20a. `purpose` and
`use_when` need no `build.py` change at all: they round-trip through the
existing generic hand-filled-extra-field serialiser (see "Preserving
hand-filled fields" below), the same way `offering` and `usage_api` already
do.

### Aggregator preview (`site/data/aggregator-preview.json`)

A hand-maintained overlay, documented in full in `../../site/data/README.md`:
6-8 representative vendors per aggregator (so far only `glasser`), each with
a one-line `purpose` sourced **only** from that aggregator's own pages
(`purpose_source`: `glasser_listing` or `index_summary`), an optional
`example_call` and `price_on_glasser`, and both a `glasser_listing_url`
(`https://glasser.ai/data-sources/<slug>`) and a `vendor_page`. It lives
outside `data/apis/*.yaml` because the aggregator's full catalog
(`site/data/routes/aggregators.json`) is **regenerated** by
`export_site_data.py` from the research index, which would wipe any
hand-added keys -- the same reason `site/data/collection.json` exists
separately from that regeneration. `validate.py` validates it unconditionally
whenever it is present, via `check_aggregator_preview()`, called from
`main()` regardless of which shard directory `main()` was pointed at (the
overlay's path is fixed, not relative to `root`).

## Preserving hand-filled fields

`build.py` only ever computes a fixed set of base fields for a row -- `id`,
`name`, `capability`, `category`, `provider_url`, `docs_url`, `access_mode`,
`signup`, `signup_automatable`, `min_topup`, `billing_unit`, `free_tier`,
`auth_type`, `seen_in`, `tos_notes`, `source_url`, `checked_date` (`ORDER` in
`scripts/build.py`) -- from `raw/` and `curated.py`. **Any other key** a shard
row carries -- the five ND-8 fields above, `offering`, or a key nobody has
written yet -- is something `build.py` itself never invents, so a rebuild
**preserves** whatever is already there instead of wiping it. This is a
generic mechanism keyed only off "is this one of the base fields I compute,"
not a hard-coded list of known extra field names, so a brand-new hand-filled
key works the same way without a `build.py` change.

For each key not in that base set, `build.py` (`merge_preserved` in
`scripts/build.py`) picks, in order:

1. the existing shard's value, if that file already has one and it is non-null;
2. else `curated.py`'s `STRUCTURED[id]` value for that key, if any and non-null;
3. else the key is left out of the row entirely.

So `python3 scripts/build.py` can only ever pick up a hand-filled value for
one of these keys, never strip or guess one, and a row that has none of them
regenerates byte-identical to before any of them existed.

**Exception: a base/`ORDER` field.** `STRUCTURED[id]` is not limited to the
extra keys above -- `main()` applies every key of `STRUCTURED[id]` onto the
row (any key, not just the five ND-8 fields), *before* `merge_preserved` runs.
For a base field such as `name` or `checked_date`, that means `STRUCTURED[id]`
wins unconditionally on every rebuild rather than acting as a fallback: step 1
above ("the existing shard's value... if non-null") never applies to a base
field, because `merge_preserved` always skips `ORDER` keys -- the freshly
computed value (base computation, then `STRUCTURED` override) is the only
thing that reaches `emit_row`, never whatever the shard already had on disk.
This is how the 43 `name` and 24 `checked_date` overrides in `STRUCTURED`
below (2026-11-24, a newer research pass's values written back into the
shards) survive every future rebuild. Once emitted
(`emit_row`), the base fields come first, then the five ND-8 fields present on
the row in their defined order, then the two ND-12 fields (`alternatives`,
`alternatives_note`) present on the row in their defined order, then any other
preserved extra key in the order it appeared on the existing shard row. The
nested value itself can be anything PyYAML and `validate.py`'s fallback reader
both round-trip: mappings, lists of scalars or mappings, nested mappings,
multi-line strings, booleans, numbers, null and dates.

**`cost_badge` is the one exception to "never invents":** it is the one key
`build.py` *does* compute itself (on every row with a gate verdict), derived from that row's own
(already-merged) `pricing` -- see "ND-12 pricing gate" above. `merge_preserved`
treats it like a base field (never pulled from the existing shard), even
though it is not in `ORDER`, so a stale `cost_badge` from before a pricing
edit can never survive a rebuild.

## Vendor-direct rows

`seen_in` accepts a fourth source, **`vendor-direct`**: a row whose facts were
read off the **vendor's own** pages, with no aggregator in the loop. Both
validators accept it and `src/apis.ts` calls the same set
`SHARD_SEEN_IN_SOURCES`.

To add one, put the provider in `curated.P` as usual and add its id to
`curated.VENDOR_DIRECT`, mapping it to the vendor page the facts were read from:

```python
VENDOR_DIRECT = {"some-vendor": "https://some-vendor.example/docs/api"}
```

`build.py` then emits that row with `seen_in: ["vendor-direct"]` and that URL as
its `source_url`, and exempts it from the "every curated id needs a raw catalog
record" check — no catalog lists it, which is the point. Nothing else changes:
with the table empty, `build.py` reproduces all 150 committed shards byte for
byte (asserted by `test/schema-gaps.test.ts`).

A vendor-direct row gets `aggregators: null` on the merged index rather than
three `carries: false` rows: no aggregator catalog was searched for it, so
`false` would be a negative nobody established.

**`VENDOR_DIRECT` is empty today**, deliberately — the two vendor-direct rows
written so far need fields the shard shape does not have and live in root
`apis.yaml` (see *Layout*).

## Counts

### Deduped total

**150 providers** across 26 category shards. (162 until ND-21, 2026-12-05,
removed 12 LLM-only vendors from `llm-models` — see that category's row below.)

### Per source (`seen_in`)

| catalog | providers indexed | underlying listings behind them |
|---|---|---|
| glasser | 105 | 2,170 endpoints (catalog self-reports 105 providers) |
| monid   | 89  | 2,900 endpoints + 9 rentable resources (catalog self-reports 2,853–2,900) |
| flatkey | 4   | 85 model rows on the public models directory |

Overlap between catalogs:

| appears in | providers |
|---|---|
| glasser only | 60 |
| monid only | 42 |
| flatkey only | 1 |
| glasser + monid | 44 |
| flatkey + monid | 2 |
| all three | 1 (`typesafe`) |

Monid markets "1,700+ tools" and Flatkey "1,000+ metered tools". Monid's public
API confirms the endpoint-level number (2,900 endpoints, 93 providers, 89 of
them indexed here) — the
inflation is endpoints-per-provider, not missing providers. Flatkey's tool count
could **not** be confirmed: its tool catalog is login-only (see *Blocked* below),
so Flatkey contributes only model-layer vendors here. (ND-21 removed 12 of the
16 flatkey-indexed and 3 of the 92 monid-indexed providers along with them —
see *Per category* below.)

### Per category

| category | n | | category | n |
|---|---|---|---|---|
| people-company-data | 22 | | news-media | 4 |
| ecommerce-retail | 14 | | real-estate | 4 |
| finance-markets | 10 | | government-reference | 3 |
| generative-media | 9 | | weather-environment | 3 |
| jobs-compensation | 8 | | contact-verification | 3 |
| web-search | 8 | | ai-benchmarks | 2 |
| seo-marketing | 7 | | legal-compliance | 2 |
| web-scraping | 7 | | maps-local | 2 |
| automotive | 6 | | research-academic | 2 |
| crypto-web3 | 6 | | travel-hospitality | 2 |
| reviews-ratings | 6 | | llm-models | 1 |
| social-media | 6 | | | |
| developer-infra | 5 | | | |
| communications | 4 | | | |
| entertainment-media | 4 | | | |

`llm-models` dropped from 13 to 1 on 2026-12-05 (ND-21, Bei: "关于 LLM 的
endpoint 都先去掉，没什么意义，focus 在工具和 data 上"): the 12 vendors that
only sold model inference (`alibaba-cloud`, `amazon-bedrock`, `anthropic`,
`baidu-qianfan`, `deepseek`, `google-gemini`, `macaron`, `microsoft-azure-ai`,
`moonshot-ai`, `openai`, `xai`, `zhipu-ai`) were removed outright. `typesafe`
(a calibrated decision model, not a chat/completions API) stays, hidden as
before (`collection_scope: llm`, `visibility: hidden`).

### Per access_mode

| access_mode | n | meaning as used here |
|---|---|---|
| own-account | 94 | the vendor documents direct API access you can hold your own key for |
| intermediary | 46 | no first-party public data API identified — the catalogs appear to reach it by scraping |
| unknown | 10 | not determined from public material |

`byok` is a legal value in the schema but no entry warranted it: none of the
three catalogs documents bring-your-own-key passthrough for a named provider.

### Other field coverage

- **provider_url resolved: 134 / 150 = 89.3 %.** The 16 nulls are vendors whose
  homepage was neither stated by a catalog nor well-known enough to assert:
  `aviato`, `edinet`, `justoneapi`, `kadec0`, `metixai`, `octen`,
  `orbit`, `ploid`, `saperly`, `sfs`, `sonilo`, `surf`, `suzanne`, `tiktok-shop`,
  `typesafe`, `valyu`.
- **docs_url resolved: 39 / 150 = 26.0 %** — most came straight from Monid's
  provider records, the rest are well-known developer-docs domains.
- `signup`: self-serve 58, sales 8, unknown 84.
- `auth_type`: api_key 81, unknown 60, oauth 7, none 2.
- `min_topup`, `billing_unit`, `free_tier`: **null on all 150 entries.** The brief
  requires these to be verified on the provider's own pricing page, and that
  verification was not performed. The aggregators do publish their own resale
  prices, but copying those would describe the aggregator, not the provider.
- `signup_automatable`: `no` for the 8 sales-gated vendors and `unknown` for the
  other 154 — no signup flow was actually attempted, so nothing is `yes`.

## Method, per catalog

Nothing in this index required a login. `robots.txt` was fetched first for all
three hosts and honoured. No `run`, `discover` or other billable call was made.

### Glasser (glasser.ai) — complete

1. `https://glasser.ai/robots.txt` → `Allow: /`, two sitemaps declared.
2. `https://glasser.ai/sitemap.xml` (195 KB) → 1,558 `/endpoints/*`,
   105 `/data-sources/*`, 24 legacy `/datasources/*` pages.
3. `https://glasser.ai/llms.txt` → pointed at the docs set and `SKILL.md`.
4. `https://glasser.ai/SKILL.md` and `https://glasser.ai/docs/api-reference`
   → the docs name a public operation, `GET /public/catalog`.
5. **`https://api.glasser.ai/public/catalog`** → the whole catalog, no auth
   header, HTTP 200, 1.2 MB: `endpoint_count: 2170`, `provider_count: 105`,
   plus a `providers[]` block with slug, label, description, categories and
   endpoint count. This is the source of all 105 glasser entries.
6. Cross-checked with the installed CLI (`glasser v0.1.57`), read-only:
   `glasser search --use-case "..." --json` and
   `glasser inspect -p ahrefs -e /v3/site-explorer/domain-rating --json`.
   Both answer **without credentials** (omitting `use_case` returns a schema
   error, not a 401). `glasser run` was never invoked.
   *Disclosure:* a Glasser Key already existed in this machine's credential
   store before this task (`glasser balance` reports a funded workspace). No
   login was performed and no paid call was made — only
   `--help`, `search` and `inspect`.

Glasser publishes no outbound vendor links on its `/data-sources/<slug>` pages
and no `provider_url` field in the catalog JSON, so vendor homepages for
glasser-only providers come from `curated.py`, not from Glasser.

### Monid (monid.ai) — complete at provider level

1. `https://monid.ai/robots.txt` → `Allow: /`, sitemap index declared.
2. `https://monid.ai/sitemap.xml` → `https://monid.ai/pages.xml` (888 KB) and
   `https://monid.ai/docs/sitemap.xml`. `pages.xml` holds 238 `/tools/*` pages —
   a mix of provider slugs and category slugs, so not usable on its own.
3. `https://monid.ai/llms.txt`, `https://monid.ai/docs/llms.txt`,
   `https://monid.ai/SKILL.md` → confirmed `discover`/`inspect` are key-gated.
4. Nuxt JS bundles linked from `https://monid.ai/tools` (10 chunks under
   `https://monid.ai/_nuxt/`) were grepped for API paths, yielding four
   **unauthenticated** endpoints on `https://api.monid.ai`:
   - `GET /public/v1/providers` → 93 providers, with `url` and `docsUrl` for 36
   - `GET /public/v1/endpoints` → 2,900 endpoints (cursor-paged, 50/page)
   - `GET /public/v1/categories` → 210 categories, `totalEndpointCount: 2853`
   - `GET /public/v1/resources` → 9 rentable resources (phone numbers, inboxes,
     browser sessions, microVMs, voices, file systems)
   All four return HTTP 200 with no credentials. Paginated to exhaustion.
5. The Monid CLI is **not** installed on this machine, and `monid discover`
   requires a key from `https://app.monid.ai/access/api-keys` — not used.

### Flatkey (flatkey.ai) — partial, model layer only

1. `https://flatkey.ai/robots.txt` → `Allow: /` but **`Disallow: /api/`**,
   `/dashboard/`, `/_next/`, `/cdn-cgi/`, `/lp/`.
2. `https://flatkey.ai/sitemap.xml` → ten per-language sitemaps; the English one
   (`https://flatkey.ai/sitemaps/sitemap/en.xml`, 416 URLs) contains
   82 `/models/*`, 8 `/collections/*` and only **2** `/tools/*` pages.
3. `https://flatkey.ai/llms.txt` → router base URL and protocol surfaces.
4. `https://flatkey.ai/SKILL.md` → states plainly that the tools catalog is
   reachable only through the authenticated console.
5. `https://flatkey.ai/models` is server-rendered: the RSC payload embeds 85
   model rows with `model_name`, `vendor_name` and a `directory_metadata` block
   carrying `author` and upstream `providers`. Parsed locally into
   `raw/flatkey_models_extracted.json` → 13 model vendors plus 3 upstream
   hosting routes (Amazon Bedrock, Azure, Baidu AI Cloud) = 16 entries.
6. `https://flatkey.ai/tools/google-search-api` and
   `https://flatkey.ai/tools/web-scraping-api` were fetched and name **no**
   underlying providers — they are capability landing pages, so they produced no
   index entries.

## Blocked / needs a logged-in session

| what | exact URL | status |
|---|---|---|
| Flatkey tool catalog (its "1,000+ metered tools") | `https://console.flatkey.ai/api-marketplace` | Login-only console. `SKILL.md` states tools are "available to eligible plans through the authenticated tools catalog". Not enumerable publicly; **this is the single biggest gap in the index.** |
| Flatkey live model catalog | `https://router.flatkey.ai/v1/models` | HTTP **401** `{"error":{"message":"Token not provided"}}` without `Authorization: Bearer sk-fk-…`. Worked around via the SSR payload on `https://flatkey.ai/models`, which may lag the live catalog (directory shows 81–85 rows; `SKILL.md` claims "300+ supported AI models"). |
| Flatkey GPU price index and any other JSON under `/api/` | `https://flatkey.ai/api/compute/price-index` | **Not fetched.** `https://flatkey.ai/robots.txt` sets `Disallow: /api/` for all agents, even though `https://flatkey.ai/llms.txt` advertises this same URL as "open data, free to cite". Conflicting signals; robots.txt was honoured. Contains GPU hourly prices, not tool listings, so nothing in this index depends on it. |
| Flatkey router robots.txt | `https://router.flatkey.ai/robots.txt` | HTTP 301 → `https://console.flatkey.ai/robots.txt` (login host). |
| Monid `discover` / `inspect` (per-endpoint schemas, live prices, health) | `https://api.monid.ai/v1/discover`, `https://api.monid.ai/v1/inspect`; keys from `https://app.monid.ai/access/api-keys` | Key-gated. Not needed for provider-level coverage — the `/public/v1/*` endpoints above gave the full provider and endpoint list. |
| Monid provider detail | `https://api.monid.ai/public/v1/providers/apify` | HTTP **404**. Only the list form and `/public/v1/providers/{p}/endpoints` exist. |
| `llms-full.txt` on all three | `https://glasser.ai/llms-full.txt`, `https://monid.ai/llms-full.txt`, `https://flatkey.ai/llms-full.txt` | HTTP **404** on all three (HTML error pages). |
| OpenAPI specs | `https://api.glasser.ai/openapi.json`, `/openapi.yaml`, `/.well-known/openapi.json`, `/spec.json` | HTTP **404**. Glasser's HTTP contract is only published as rendered docs at `https://glasser.ai/docs/api-reference/overview`. |

## Caveats

- **The unit is the provider, not the endpoint.** 150 providers sit on top of
  ~5,100 listed endpoints (the underlying catalog scrapes still list every
  model endpoint; only the provider-level rows for LLM-only vendors were
  removed, see *Per category* above). Endpoint-level detail was deliberately
  not copied.
- **`access_mode` describes the direct path to the vendor**, not how the
  aggregator bills you. A vendor marked `own-account` may still be resold by all
  three catalogs; a vendor marked `intermediary` is one we could not find a
  first-party public API for, which is a statement about our search, not proof
  that none exists.
- **SkeletonKey pays in fiat only, so the index records no crypto-payment
  rail.** Monid's catalog advertises per-call wallet payment on nearly every
  endpoint; none of that is represented here, and there is no `access_mode` for
  it. Seven providers were previously classified by that rail alone. Six are
  kept as ordinary APIs: `browserbase` and `quicknode` sell self-serve accounts
  and are recorded `own-account`, while `blockrun`, `capminal`, `emc2ai` and
  `kadec0` drop to `access_mode: unknown` because no other access path was
  verified for them. The seventh was a directory of payment endpoints rather
  than an API in its own right, and is no longer indexed — `build.py` reports
  it as an uncurated catalog slug and skips it.
- Two Alibaba products are kept apart because the catalogs list different
  things: `alibaba-com` (the B2B marketplace, via Glasser) and `alibaba-cloud`
  (Model Studio / Qwen / WAN, via Monid and Flatkey). Likewise `us-census-bureau`
  (the official API, via Glasser) is separate from `censusdata-xyz` (a
  third-party wrapper, via Monid).
- `sfs` (Simple FS) is Monid's own agent file system, not an independent vendor;
  it is kept for completeness with `access_mode: unknown`.
- `source_url` points at one representative aggregator page per provider
  (Glasser's `/data-sources/<slug>` preferred, then Monid's `/tools/<slug>`,
  then `https://flatkey.ai/models`). Three Monid-only providers have no
  dedicated tool page and fall back to `https://monid.ai/tools`: `kadec0`,
  `capminal`, `emc2ai`. The ten Flatkey-only vendors all point at
  `https://flatkey.ai/models`.

## ND-23a: aggregator profiles (`site/data/aggregator-profiles.json`)

The single source of truth for the `/apis/aggregators/` section: every
aggregator shown there -- including one with no detail page yet -- has
exactly one row in this file. It is a hand-maintained overlay (written and
checked by hand, `claude -p` doing the drafting), not a shard and not
generated or read by `build.py` or `export_site_data.py`: regenerating
`site/data/routes/aggregators.json` from the research index would wipe any
hand-added keys, the same reason `aggregator-preview.json` (ND-20a, above)
and `collection.json` live apart from that regeneration. ND-23b's frontend
adds its own loader for this file, the same way it already does for
`aggregator-preview.json`; nothing under `src/` reads it. Validated by
`check_aggregator_profiles()` in `scripts/validate.py`, called unconditionally
from `main()` regardless of which shard directory `main()` was pointed at.

Shape: `{"checked": "YYYY-MM-DD", "aggregators": [ {...}, ... ]}` -- an array,
not a mapping, because array order is the hub's default display order. Every
aggregator already listed in `site/data/routes/aggregators.json` or in
`site/data/collection.json`'s `extra_aggregators` (e.g. `treg`) must have a
row here with the same `slug`; `check_aggregator_profiles` cross-checks this
and fails if one is missing. Unlike every field in the rest of this file,
**nothing in this schema is ever an explicit `null`** -- an unknown value is
omitted, and a field name can be listed in the per-aggregator `unknown[]`
array to say so explicitly. Every URL must be `https`; every date is
`YYYY-MM-DD`; every number treated as a vendor's own claim is marked
`basis: "vendor-stated"` -- SkeletonKey does not independently verify a
vendor's scale or pricing claims.

### Field reference

| field | required | type / enum | notes |
|---|---|---|---|
| `slug` | yes | lowercase slug, unique | must match the slug already used in `routes/aggregators.json` / `collection.json` for an existing aggregator |
| `name` | yes | non-empty string | |
| `url` | yes | https URL | |
| `one_liner` | yes | string, ≤200 chars, one line | your own words, no vendor marketing copy |
| `kind` | yes | `reseller` \| `first-party` \| `llm-router` \| `marketplace` | `marketplace` (ND-23b) = each upstream API is subscribed to individually (rapidapi, zyla-api-hub, api-market); `reseller` = one key/balance covers every listed endpoint |
| `featured` | yes | bool | `false` forced for `kind: "llm-router"` |
| `hidden` | yes | bool | LLM routers default `true` (PM rule: hide LLM endpoints); Bei made an explicit per-row exception for `flatkey` on 2026-12-05 (ND-23b), so this is a per-row field, not derived from `kind` |
| `tags` | no | array, ≤4, each ∈ `tags` enum (today: `x402-crypto`) | payment-rail flags the templates read instead of ever hardcoding a slug; `x402-crypto` marks an aggregator billed per-request in on-chain USDC via the x402 protocol (agentic-market, x402scan) |
| `size_claim` | no | `{providers?, tools?, basis, source, checked, note?}` | `providers`/`tools` are free-text strings (e.g. `"140+"`); at least one required if the object is present; `basis` is always `"vendor-stated"` |
| `billing` | yes | `{model, summary, free_start?, source, checked}` | `model` ∈ `prepaid-payg` \| `subscription` \| `credit-plans` \| `hybrid` \| `unknown`; `summary` ≤240 chars |
| `access` | yes | non-empty array, unique, each ∈ `api`\|`mcp`\|`sdk`\|`cli`\|`skill`\|`web-app`\|`connector` | |
| `auth` | yes | string, ≤160 chars | one line on how you authenticate; a key *prefix* like `trg_live_` is fine, a real key is not |
| `skills` | yes (can be `[]`) | array, ≤8, each `{name, type, url, blurb, highlight?}` | `type` ∈ `installable`\|`kit`\|`task-page`\|`guide`; `blurb` ≤140 chars, your own words |
| `skills_total` | no | `{count, basis, source, checked}` | the aggregator's *total* packaged-skill count, vs. the ≤8 representative ones in `skills[]` |
| `representative_tools` | yes (can be `[]`) | array, ≤6, each `{group, name, action, price, source, checked}` | one per use-case `group` (unique within the aggregator); `action` is an 8-14 word, verb-first line; `price` is `{text, amount_usd?, unit?}` with non-empty `text`; **never include a tool with no public price** |
| `unknown` | no | array of field names ∈ `size_claim`\|`skills_total`\|`representative_tools`\|`billing.free_start` | names an optional field this row omits because the public pages didn't say; rejected if it names a field that *is* present (contradiction) |
| `notes` | no | array of strings, each ≤200 chars | free-text caveats (mismatched vendor numbers, mixed positioning, unresolved `kind`, etc.) |

### ND-23b data edits (2026-12-05, Bei)

- Deleted the `coldiq` and `apilayer` rows outright (not collected: apilayer
  is "a single vendor's own suite of APIs", ColdIQ Bei decided not to list).
  `apilayer` is also removed from `site/data/routes/aggregators.json` (hand
  edited, mirroring how ND-21 dropped `openrouter` from the same file) so
  `check_aggregator_profiles`'s "missing profile for existing aggregator"
  cross-check does not require a row for it. The external research index
  used by `export_site_data.py --index` still carries both `apilayer` and
  the previously-removed `openrouter`, so re-running that script against it
  would reintroduce rows this repo has deliberately dropped -- do not run it
  for this kind of removal; edit `site/data/routes/aggregators.json` by hand
  and say so here instead.
- `flatkey`: `hidden` flipped to `false` (an explicit, per-row exception to
  the "LLM routers default hidden" rule, not a schema change); `kind` stays
  `llm-router`.
- `eden-ai`: `kind` changed `llm-router` → `reseller` (it also resells OCR,
  speech, translation and vision AI APIs behind one key, not just LLM
  routing) and `hidden` flipped to `false`.
- `rapidapi` / `zyla-api-hub` / `api-market`: `kind` changed `reseller` →
  the new `marketplace` enum member (each is subscribed to per upstream API,
  not through one shared key/balance).
- `agentic-market` / `x402scan`: gained `tags: ["x402-crypto"]`.

### Six steps to add one aggregator

1. Read only the vendor's public pages (homepage, docs, `llms.txt`,
   `SKILL.md`) -- never touch an `api.*` host.
2. Fill the required fields from the table above; an optional field you
   couldn't verify is omitted and named in `unknown[]`, never written as
   `null`.
3. Pick representative tools, one per use-case group, each with a price you
   actually saw in plain text on a public page -- a tool with no visible
   price is left out, not guessed.
4. Decide `kind` (`reseller` / `first-party` / `llm-router` / `marketplace`)
   from how the vendor describes itself: `marketplace` is for a per-API
   subscription model (no shared key/balance across listings), not just
   "it's a marketplace" in the colloquial sense.
5. Append one object to the `aggregators` array in
   `site/data/aggregator-profiles.json` -- no template or build-pipeline
   change needed.
6. Run `python3 data/apis/scripts/validate.py` and `npx vitest run
   test/aggregator-profiles.test.ts`.

### `validate.py` errors (`check_aggregator_profiles`)

Every message is prefixed `aggregator-profiles.json.aggregators[<slug-or-index>]`
(falling back to the array index when the slug itself is missing or malformed).
Checked, in order: unknown top-level/per-field keys; `checked` and every nested
`checked` an ISO date; a non-empty `aggregators` array; every existing
aggregator slug (from `routes/aggregators.json` + `collection.json`'s
`extra_aggregators`) present; `slug` shape and uniqueness; `name`/`url`
required and `url` https; `one_liner` required, single-line, ≤200 chars;
`kind` enum; `featured`/`hidden` booleans, with `featured` forced `false` on
`llm-router`; `size_claim.basis == "vendor-stated"`, its `source`/`checked`,
and at least one of `providers`/`tools`; `billing.model` enum, `summary`
≤240 chars, `source`/`checked`; `access` non-empty, unique, enum members;
`auth` required, ≤160 chars; `skills` ≤8 entries, each with a required
`name`/`type` (enum)/`url` (https)/`blurb` (≤140 chars); `skills_total.count`
a non-negative integer with `basis == "vendor-stated"`; `representative_tools`
≤6 entries, unique `group` per aggregator, required `price.text`, https
`source`, ISO `checked`; `unknown[]` entries limited to the four allowed
field names and rejected if they contradict a field that is actually present;
`notes[]` entries ≤200 chars; `tags[]` ≤4 entries, each a string (a non-string
element, e.g. a bool or number, gets its own `tags[<i>]: expected a string`
and is excluded from the unknown-tag/duplicate checks below, rather than
crashing the whole run -- Verify round 1 bug), each a known tag name, unique;
and, at every depth of the whole document, an explicit `null`
anywhere is rejected outright (omit the key instead).

## Regenerating

```
cd data/apis
python3 scripts/build.py      # rewrites every <category>.yaml from raw/
python3 scripts/validate.py   # must exit 0
```

`build.py` fails loudly if `raw/` grows a provider that `curated.py` has no row
for (or vice versa), so a re-scrape cannot silently drop metadata. The one
exception is an id listed in `curated.VENDOR_DIRECT`, which has no raw record by
definition; an id in that table but missing from `curated.P` still fails.
`SKELETONKEY_BUILD_OUT=<dir>` writes the shards somewhere else, which is how the
test suite builds without touching the committed ones (hand-filled extras are
still read from the committed shards -- see "Preserving hand-filled fields").
`raw/` is not in the repo (see Layout above) -- supply it locally before
running either command.
