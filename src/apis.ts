import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { skeletonKeyHome } from "./paths.js";

export {
  CAPABILITY_STOPWORDS,
  MATCH_WEIGHTS,
  matchesCapability,
  rankByCapability,
  scoreCapability,
  queryTokens,
  type CapabilityScore,
} from "./match.js";

/**
 * How access to a vendor is actually paid for and credentialed.
 *
 *   intermediary   a gateway resells access; you top up the gateway
 *   own-account    you hold the account and the billing relationship
 *   byok           the service accepts a key you got elsewhere
 *   keyless        the vendor documents no credential at all: the endpoint
 *                  answers without a key, so there is nothing to register
 *   wallet-x402    the endpoint is paid per call from a crypto wallet (x402 /
 *                  MPP). SkeletonKey pays in fiat only, so this is recorded as
 *                  a fact about the vendor and never routed to
 *
 * `keyless` and `wallet-x402` exist because the three original modes forced a
 * lie: a keyless public endpoint was being written down as `own-account`, which
 * says there is an account to hold, and an x402-only endpoint the same.
 */
export const ACCESS_MODES = [
  "intermediary",
  "own-account",
  "byok",
  "keyless",
  "wallet-x402",
] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];

/**
 * How a vendor charges for direct access. Verified on the vendor's own pricing
 * page or left null -- there is no guessed value for this field.
 *
 *   payg                     pay per request/token, no subscription required
 *   subscription             a recurring plan is required before the API works
 *   free_tier+payg           a free allowance, then metered usage
 *   free_tier+subscription   a free plan, then a recurring plan for more
 *   free                     no paid tier exists at all (e.g. a public gov API)
 *
 * `free` is an extension beyond the five models the v0.2 brief named: forcing a
 * genuinely free API (NVD) into `free_tier+payg` would assert a paid tier that
 * does not exist, which is the same sin as guessing a price.
 */
export const BILLING_MODELS = [
  "payg",
  "subscription",
  "free_tier+payg",
  "free_tier+subscription",
  "free",
] as const;
export type BillingModel = (typeof BILLING_MODELS)[number];

/** The three agent-tool aggregators the generated index was built from. */
export const AGGREGATOR_NAMES = ["monid", "glasser", "flatkey"] as const;
export type AggregatorName = (typeof AGGREGATOR_NAMES)[number];

/**
 * `seen_in` on a generated shard row: which catalog the row's facts came from.
 *
 * The three aggregator names mean "this provider appeared in that catalog".
 * `vendor-direct` means the row was read off the VENDOR's own pages with no
 * aggregator in the loop, so no aggregator carriage was established at all --
 * `shardEntry` leaves `aggregators` null for such a row rather than claiming
 * three verified negatives nobody checked.
 *
 * Mirrored by SOURCES in data/apis/scripts/validate.py and by the vendor-direct
 * branch in data/apis/scripts/build.py; test/offering.test.ts asserts the lists
 * have not drifted apart.
 */
export const VENDOR_DIRECT_SOURCE = "vendor-direct";
export const SHARD_SEEN_IN_SOURCES = [...AGGREGATOR_NAMES, VENDOR_DIRECT_SOURCE] as const;
export type ShardSeenIn = (typeof SHARD_SEEN_IN_SOURCES)[number];

/**
 * What a row counts as in the catalog (Bei, 2026-11-24): tool and data APIs
 * plus the intermediaries ("aggregators") that resell them are collected.
 * LLM APIs are set aside -- still in the index, just hidden by default.
 *
 *   tool         a tool API: an action or a generated-media capability
 *                (image/video/audio/speech -- `generative-media` counts as a
 *                tool, not an LLM, even though the models are generative)
 *   data         a data/lookup API: the default for anything not a tool,
 *                an aggregator, or an LLM
 *   aggregator   a third-party intermediary that resells per-call access to
 *                other vendors (treg, glasser, monid, flatkey, ...) -- a
 *                catalog entry, never described as an access layer
 *   llm          a first-party LLM/model API (chat, completions, inference) --
 *                set aside, not deleted: `effectiveVisibility` hides it by
 *                default but a direct lookup still finds it
 */
export const COLLECTION_SCOPES = ["tool", "data", "aggregator", "llm"] as const;
export type CollectionScope = (typeof COLLECTION_SCOPES)[number];

/** Whether a row appears on a listing/browsing surface by default. */
export const VISIBILITIES = ["listed", "hidden"] as const;
export type Visibility = (typeof VISIBILITIES)[number];

/** A `visibility_note` is one line, so it reads in a list without wrecking it. */
export const VISIBILITY_NOTE_MAX = 300;

/**
 * Shard/index categories that collect as `tool` rather than `data` when a row
 * does not say its own `collection_scope`. Kept as the single source of truth
 * for the mapping -- data/apis/scripts/validate.py and site/scripts/build_apis.py
 * mirror this exact set.
 */
const TOOL_SCOPE_CATEGORIES: ReadonlySet<string> = new Set([
  "generative-media",
  "web-search",
  "web-scraping",
  "seo-marketing",
  "developer-infra",
  "communications",
  "contact-verification",
]);

/** The fields `effectiveCollectionScope` needs: works for an ApiEntry or an IndexEntry. */
export interface CollectionScopeInput {
  collection_scope?: CollectionScope | null;
  access_mode?: AccessMode | null;
  /** Shard category (`llm-models`, `generative-media`, ...). Absent on a root apis.yaml row. */
  category?: string;
}

/**
 * The scope a row counts as, explicit or derived.
 *
 * Derivation, in order: an explicit `collection_scope` always wins. Otherwise,
 * a shard row's `category` decides (`llm-models` -> llm; the tool categories
 * above -> tool; any other category -> data). A root `apis.yaml` row carries no
 * category at all, so it falls back to `access_mode`: `intermediary` ->
 * aggregator, anything else -> data.
 */
export function effectiveCollectionScope(entry: CollectionScopeInput): CollectionScope {
  if (entry.collection_scope != null) return entry.collection_scope;
  const category = entry.category;
  if (category !== undefined) {
    if (category === "llm-models") return "llm";
    if (TOOL_SCOPE_CATEGORIES.has(category)) return "tool";
    return "data";
  }
  return entry.access_mode === "intermediary" ? "aggregator" : "data";
}

/** The fields `effectiveVisibility` needs, in addition to `effectiveCollectionScope`'s. */
export interface VisibilityInput extends CollectionScopeInput {
  visibility?: Visibility | null;
}

/**
 * Whether a row appears on a listing/browsing surface by default: an explicit
 * `visibility` always wins; otherwise a row is hidden only when its effective
 * scope is `llm` (the 2026-11-24 LLM set-aside). Hidden is never deletion: a
 * direct lookup by name still finds the row.
 */
export function effectiveVisibility(entry: VisibilityInput): Visibility {
  if (entry.visibility != null) return entry.visibility;
  return effectiveCollectionScope(entry) === "llm" ? "hidden" : "listed";
}

/**
 * What the vendor charges, and where that was read. `verified_url` plus
 * `verified_date` is the whole point of this block: a billing model with no
 * verified_url is a claim nobody checked, and the router says so out loud.
 */
export interface BillingFacts {
  /** Null = nobody checked. Never inferred from a free-trial banner. */
  model: BillingModel | null;
  /** What the free allowance actually is, in the vendor's own words. */
  free_tier_note: string | null;
  /** The vendor's own page the model above was read from. */
  verified_url: string | null;
  /** ISO date that page was read. Null whenever verified_url is null. */
  verified_date: string | null;
  /**
   * Does the free tier include API access? Vendors routinely offer a free plan
   * whose API is paid-only (Apollo's own docs say API access "depends on your
   * plan"). null = nobody established it, and the router then refuses to treat
   * the free tier as a usable route.
   */
  free_tier_covers_api?: boolean | null;
}

/**
 * Whether one aggregator resells this provider, and at what published price.
 *
 * `per_call_price` is the LOWEST flat per-call (or per-run) price in USD the
 * aggregator publishes for this provider, excluding zero-priced endpoints. It
 * is null when the aggregator prices that provider per *result* or in tiers, so
 * no single per-call number exists -- null is "no comparable price published",
 * never "free". A non-null price requires `price_verified_url`.
 */
export interface AggregatorCarriage {
  name: AggregatorName;
  carries: boolean;
  per_call_price: number | null;
  price_verified_url: string | null;
  /** What the number means, or why it is null. */
  price_note?: string | null;
}

/**
 * Lifecycle of a row discovered by an agent rather than written by a human.
 *
 *   unverified     nothing is confirmed; the facts came off the pages in
 *                  source_urls and nothing has been called
 *   docs-verified  the vendor's OWN docs show the endpoint and how it
 *                  authenticates (and its price, where the vendor lists one).
 *                  Still no working call -- a doc can be wrong or stale
 *   verified       a call to the row's domain through the proxy returned 2xx,
 *                  and promoted_by names the ledger row that proved it
 *
 * `docs-verified` was added because rows read off vendor documentation were
 * being written as `verified`, which this repo reserves for a proven call.
 * A `docs-verified` row is still promotable: promoteFromLedger lifts it to
 * `verified` on the first 2xx, exactly as it does an `unverified` one.
 */
export const ENTRY_STATUSES = ["unverified", "docs-verified", "verified"] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

/**
 * Statuses that have not been proven by a call, so they are not treated as a
 * reviewed row (no "nobody ever checked this" warning, and still promotable).
 */
export const UNPROVEN_STATUSES: readonly EntryStatus[] = ["unverified", "docs-verified"];

// --- vendor offerings: what the vendor sells, in two layers -----------------

/**
 * Layer 1 of a vendor offering: the closed list of service categories an entry
 * may claim. A closed list is the point -- free text here would make
 * "LLM" / "llm" / "language models" three different categories and the field
 * unsearchable.
 */
export const SERVICE_CATEGORIES = [
  "llm",
  "embeddings",
  "rerank",
  "image",
  "video",
  "audio",
  "speech",
  "ocr",
  "vision",
  "moderation",
  "translation",
  "code",
  "agents",
  "search",
  "web-scraping",
  "data-enrichment",
  "seo",
  "social",
  "ecommerce",
  "finance",
  "maps",
  "weather",
  "email",
  "sms",
  "analytics",
  "advertising",
  "science",
  "compute",
  "payments",
  "other",
] as const;
export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];

/**
 * How the vendor documents authentication on the endpoint in `connect.base_url`.
 * `none` is a FACT -- the vendor documents no credential -- while null is
 * "nobody checked". That distinction is the whole reason the field is an enum
 * and not an empty header string.
 */
export const CONNECT_AUTH_KINDS = [
  "api_key",
  "bearer",
  "basic",
  "oauth",
  "query_param",
  "none",
  "unknown",
] as const;
export type ConnectAuthKind = (typeof CONNECT_AUTH_KINDS)[number];

/** Layer 2 rows are either a model you name in a request, or an endpoint path. */
export const HIGHLIGHT_KINDS = ["model", "endpoint"] as const;
export type HighlightKind = (typeof HIGHLIGHT_KINDS)[number];

/**
 * Layer 2 is a SAMPLE, never a catalog. The cap is what enforces it: an agent
 * that needs the full list fetches `offering.catalog_url` live, where it is
 * current, instead of reading a copy that went stale in this repo.
 */
export const HIGHLIGHTS_MAX = 15;

/** A one-line summary is one line: no newlines, and this many characters. */
export const OFFERING_SUMMARY_MAX = 200;

/** Layer 1 is a summary too, so the category list stays short. */
export const OFFERING_CATEGORIES_MAX = 12;

/**
 * What is free, in the vendor's own words. `available: null` is "nobody
 * checked" and never "no free tier"; `limits: null` is "the vendor states no
 * limit on the page we read", which is NOT the same as "unlimited" -- say so
 * in `limits` when the vendor is silent.
 */
export interface OfferingFreeTier {
  available: boolean | null;
  /** Required when available is true: what the free allowance actually is. */
  what: string | null;
  /** Rate/volume/time limits as the vendor states them. */
  limits: string | null;
  /** Does the free tier still need an API key? */
  requires_key: boolean | null;
  /** Does it need an account/sign-in at all? */
  requires_account: boolean | null;
}

/** The minimum an agent needs to form one request: where to, and how to sign it. */
export interface OfferingConnect {
  base_url: string | null;
  auth: ConnectAuthKind | null;
  /** Header name, when the vendor documents one. No colon, no spaces. */
  auth_header: string | null;
  /** Value template containing `{key}`. Needs auth_header set too. */
  auth_format: string | null;
}

/** One highlighted model or endpoint. Never a full catalog row. */
export interface OfferingHighlight {
  /** Model id or endpoint path, exactly as the vendor writes it. */
  id: string;
  kind: HighlightKind;
  /** True only when the vendor says this one is free. null = not established. */
  free: boolean | null;
  note: string | null;
  url: string | null;
}

/**
 * A vendor offering, in the two layers the requirement names.
 *
 * Layer 1 (`summary` ... `catalog_url`) answers "what is this and how do I
 * reach it" for every entry. Layer 2 (`highlights`) is optional and capped: a
 * handful of models or endpoints worth naming, with the live catalog one fetch
 * away at `catalog_url`.
 *
 * Every field is optional and null-when-unknown, so adding the block to an
 * existing row cannot invalidate it, and `verified_url` + `verified_date` say
 * where and when the facts were read -- the same contract `billing` follows.
 */
export interface VendorOffering {
  summary: string | null;
  categories: ServiceCategory[] | null;
  /** Approximate endpoint count, as the vendor states it. */
  endpoint_count: number | null;
  /** Approximate model count, as the vendor states it. */
  model_count: number | null;
  /** Where the counts came from, and that they are approximate. */
  count_note: string | null;
  free_tier: OfferingFreeTier | null;
  connect: OfferingConnect | null;
  /** The VENDOR's own catalog/model-list page. Not an aggregator's. */
  catalog_url: string | null;
  verified_url: string | null;
  verified_date: string | null;
  source_urls: string[] | null;
  highlights: OfferingHighlight[] | null;
}

/**
 * One header the vendor's docs require on every request, for vendors that
 * document more than one.
 *
 * Most are credentials (`secret: true`, the default): a template with `{key}`
 * in it, and SkeletonKey holds the value. Some are required but are not secrets
 * at all -- askRoger's docs demand `source` alongside its two credentials -- and
 * those carry `secret: false`. Recording them is the difference between an
 * agent being able to build a working request and an agent getting a 400 it
 * cannot explain.
 */
export interface AuthHeaderSpec {
  header: string;
  /**
   * Value template containing `{key}` when `secret` is true. For a non-secret
   * header it is the literal value the vendor documents, or null when the
   * vendor requires the header but publishes no accepted values.
   */
  format: string | null;
  /** Which credential this one carries, when the vendor names several. */
  note?: string | null;
  /**
   * False = a required header that is NOT a credential, so SkeletonKey has
   * nothing to inject and the caller supplies it. Absent/null = true, which is
   * what every row written before this field existed means.
   */
  secret?: boolean | null;
}

/** A vendor may document at most this many request headers before it is a smell. */
export const AUTH_HEADERS_MAX = 5;

/** HTTP methods a vendor-documented usage/billing API may be called with. */
export const USAGE_API_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type UsageApiMethod = (typeof USAGE_API_METHODS)[number];

/**
 * Does the vendor expose an API to check your OWN usage/spend/quota --
 * separate from the product API the rest of the row describes. `available:
 * null` is "not verified in official docs", never "no". `docs_url` is the
 * official page that was actually read, and is required whenever `available`
 * is true or false (a verified fact needs the page it was verified on).
 */
export interface UsageApiFacts {
  available: boolean | null;
  /** Required, non-null, when available is true. */
  method: UsageApiMethod | null;
  /** Endpoint URL or path. Required, non-null, when available is true. */
  path: string | null;
  docs_url: string | null;
  /** Auth/plan/rate restrictions, in the vendor's own words. */
  limits: string | null;
  notes: string | null;
  checked_date: string;
}

/**
 * How `auth` says a vendor's endpoint is credentialed. Unlike `auth_required`
 * (a tri-state on the entry itself), this lives inside the `auth:` block and
 * is REQUIRED whenever that block exists -- there is no "unknown" by omission,
 * only the explicit `unknown` member.
 */
export const AUTH_TYPES = ["api_key", "bearer", "oauth2", "basic", "none", "other", "unknown"] as const;
export type AuthType = (typeof AUTH_TYPES)[number];

/** How `pricing.model` says a vendor charges, or null for "nobody checked". */
export const PRICING_MODELS = [
  "free",
  "freemium",
  "pay_as_you_go",
  "subscription",
  "prepaid_credits",
  "contact_sales",
  "unknown",
] as const;
export type PricingModel = (typeof PRICING_MODELS)[number];

/**
 * How `pricing.api_access_gate` says the API itself (not the product in
 * general) is gated, or null for "nobody checked" (ND-12).
 *
 *   none                   free, or pure pay-as-you-go -- no gate at all
 *   prepaid_min            must prepay a minimum balance, but no monthly fee
 *   subscription_required  there is no API without a paid subscription
 *   contact_sales          the API is reachable only through a sales process
 *   unknown                nobody has checked the vendor's own pricing page
 */
export const API_ACCESS_GATES = [
  "none",
  "prepaid_min",
  "subscription_required",
  "contact_sales",
  "unknown",
] as const;
export type ApiAccessGate = (typeof API_ACCESS_GATES)[number];

/** The subset of ApiAccessGate an `alternatives[]` row may cite -- `unknown`
 * says nothing about how the ALTERNATIVE is gated, so it is excluded there. */
export const ALTERNATIVE_ACCESS_GATES = ["none", "prepaid_min", "subscription_required", "contact_sales"] as const;

/**
 * Derived `cost_badge`, never hand-filled -- build.py (or build.py's derive
 * from `derive_cost_badge`) computes it from `pricing.api_access_gate`:
 *
 *   green  none | prepaid_min              -- no recurring fee required
 *   red    subscription_required | contact_sales -- a recurring commitment or a sales call stands between you and the API
 *   gray   unknown, null, or no pricing block at all
 */
export const COST_BADGES = ["green", "red", "gray"] as const;
export type CostBadge = (typeof COST_BADGES)[number];

/** `pricing` -> `cost_badge`. The one place this mapping is computed, so the
 * validator (which only checks a hand-filled value agrees) and the loader
 * (which exposes it on every entry) can never drift apart. */
export function deriveCostBadge(pricing: unknown): CostBadge {
  if (pricing === null || pricing === undefined || typeof pricing !== "object" || Array.isArray(pricing)) {
    return "gray";
  }
  const gate = (pricing as Record<string, unknown>)["api_access_gate"];
  if (gate === "none" || gate === "prepaid_min") return "green";
  if (gate === "subscription_required" || gate === "contact_sales") return "red";
  return "gray";
}

/**
 * Derived `pricing.cost_label` (ND-18b/d), never hand-filled -- build.py
 * computes it from `pricing.api_access_gate` and the hand-filled
 * `pricing.free_usage_source_url`. `pricing.model` is never consulted:
 *
 *   FREE   gate is `none` AND a sourced http(s) free_usage_source_url is present
 *   PAYG   gate is `none` (no sourced free URL) or `prepaid_min`
 *   SUBS   gate is `subscription_required`
 *   null   unknown, contact_sales, missing, or no pricing block at all
 *
 * A vendor billing itself as a subscription (`model: subscription`) says
 * nothing about whether the API *access* requires one -- only a verified
 * `subscription_required` gate does. `prepaid_min` is never FREE, even
 * alongside a one-time trial/signup credit -- the same rule `cost_badge`
 * follows (`prepaid_min` is `green`, not free).
 */
export const COST_LABELS = ["FREE", "PAYG", "SUBS"] as const;
export type CostLabel = (typeof COST_LABELS)[number];

/** `pricing` -> `pricing.cost_label`. The one place this mapping is
 * computed, so the validator (which only checks a value already on the row
 * agrees) and build.py (which writes the computed value) can never drift
 * apart. */
export function deriveCostLabel(pricing: unknown): CostLabel | null {
  if (pricing === null || pricing === undefined || typeof pricing !== "object" || Array.isArray(pricing)) {
    return null;
  }
  const raw = pricing as Record<string, unknown>;
  const gate = raw["api_access_gate"];

  if (gate === "subscription_required") return "SUBS";

  if (gate === "none") {
    const url = raw["free_usage_source_url"];
    if (typeof url === "string" && url.startsWith("http")) return "FREE";
    return "PAYG";
  }

  if (gate === "prepaid_min") return "PAYG";

  return null; // unknown, contact_sales, missing, or any other gate
}

/** HTTP methods an `endpoints[]` row may name. Always uppercase. */
export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

/** `endpoints` is a capped list, same reasoning as `offering.highlights`. */
export const ENDPOINTS_MAX = 50;

/** One-line length caps, so a printed row never wraps into a wall of text. */
export const ENDPOINT_SUMMARY_MAX = 200;
export const ENDPOINT_RETURNS_MAX = 200;
export const PRICING_NOTES_MAX = 300;
export const ENDPOINTS_NOTE_MAX = 300;
export const ALTERNATIVES_WHY_MAX = 200;
export const ALTERNATIVES_NOTE_MAX = 300;

/**
 * `kind` an `endpoints[]` row may carry (ND-20a): `product` (a billed
 * capability) or `account` (wallet/usage plumbing). Absent = `product`.
 */
export const ENDPOINT_KINDS = ["product", "account"] as const;
export type EndpointKind = (typeof ENDPOINT_KINDS)[number];

/**
 * Length caps for the endpoint product/price/base_url fields (ND-20a).
 * Unlike every ND-8/ND-12 field, none of these six is ever written as an
 * explicit `null` -- "unknown" means the key is omitted.
 */
export const ENDPOINT_PRODUCT_MAX = 40;
export const ENDPOINT_PRICE_UNIT_MAX = 60;
export const ENDPOINT_RATE_LIMIT_MAX = 160;

/** A vendor's one-line `purpose` (ND-20a). Also null-is-rejected, omit-when-unknown. */
export const PURPOSE_MAX = 200;
/** `use_when[]` (ND-20a): 2-4 one-line usage scenarios. */
export const USE_WHEN_MIN = 2;
export const USE_WHEN_MAX = 4;
export const USE_WHEN_ITEM_MAX = 140;

/**
 * How a vendor's endpoint is credentialed. `type` is required whenever this
 * block exists; `header`/`format` are null-when-unknown, and both must be null
 * when `type` is `none` -- a vendor with no credential has nothing to name.
 * `format` is a placeholder TEMPLATE ("Bearer <API_KEY>"), never a real key.
 */
export interface ApiAuth {
  type: AuthType;
  header: string | null;
  format: string | null;
  docs_url: string | null;
}

/**
 * What the vendor charges. Every field is null-when-unknown, following the
 * same rule `billing` does: a null is "nobody checked", never "free".
 * `starting_price_usd` is never guessed.
 */
export interface ApiPricing {
  model: PricingModel | null;
  free_tier: boolean | null;
  starting_price_usd: number | null;
  unit: string | null;
  pricing_url: string | null;
  notes: string | null;

  // --- the pricing gate (ND-12) ---------------------------------------------
  // All optional, all null-when-unknown. `api_access_gate` is the fact being
  // recorded; the two minimums only ever apply to ONE gate each, and
  // `gate_source_url` is required whenever the gate is a real (non-"unknown")
  // claim -- see ../data/apis/README.md "ND-12 pricing gate".

  api_access_gate: ApiAccessGate | null;
  /** Only meaningful (and only allowed) when api_access_gate is `subscription_required`. */
  min_monthly_usd: number | null;
  /** Only meaningful (and only allowed) when api_access_gate is `prepaid_min`. */
  min_prepay_usd: number | null;
  /** The vendor's own pricing page the gate above was read from. */
  gate_source_url: string | null;

  // --- the cost label (ND-18b) -----------------------------------------------
  // `free_usage_source_url` is hand-filled; `cost_label` is derived -- see
  // deriveCostLabel and ../data/apis/README.md "ND-18b cost_label".

  /**
   * The vendor's own page proving a usable free allowance. Hand-filled; only
   * allowed (and required) when the derived cost_label is FREE.
   */
  free_usage_source_url: string | null;
  /** `deriveCostLabel(pricing)`, computed by build.py. Never hand-edit. */
  cost_label: CostLabel | null;
}

/**
 * One documented endpoint: a method, a path, and what it is for.
 *
 * The six ND-20a fields below are all optional and, unlike the rest of this
 * interface, never null-when-unknown -- "unknown" means the key is absent.
 * `base_url`, when present, makes `path` relative to it (an absolute `path`
 * starting with `http` is rejected); `price_unit` is required exactly when
 * `price_usd` is, and vice versa; `kind` absent means `"product"`.
 */
export interface ApiEndpoint {
  method: HttpMethod;
  path: string;
  /**
   * The vendor's own host (+ optional path prefix) this specific endpoint is
   * served from, e.g. "https://api.example.com/v2" -- see
   * ../data/apis/README.md "endpoints[].base_url" (ND-16). Optional: absent
   * means not verified yet, never null. Distinguishes same-vendor endpoints
   * served from different hosts (one row's `endpoints[]` all share a
   * `docs_url`/vendor, but not necessarily a host).
   */
  base_url?: string;
  summary: string | null;
  returns: string | null;
  docs_url: string | null;
  /** Short capability name shown beside this row, e.g. "Search". <=40 chars. */
  product?: string;
  /** USD price per `price_unit`. >= 0. */
  price_usd?: number;
  /** e.g. "per request", "per minute". Required iff `price_usd` is present. */
  price_unit?: string;
  /** Short single-line limit string, e.g. "30 req/min". <=160 chars. */
  rate_limit?: string;
  /** `"product"` | `"account"`. Absent means `"product"`. */
  kind?: EndpointKind;
}

/**
 * One alternative vendor to route to instead of paying this row's gate
 * (ND-12). Only meaningful -- and only required -- when `pricing.api_access_gate`
 * is `subscription_required` or `contact_sales`.
 */
export interface ApiAlternative {
  /** Must resolve to a shard `id` or an apis.yaml `name` -- never invented. */
  vendor_id: string;
  /** One line, non-empty, at most ALTERNATIVES_WHY_MAX characters. */
  why: string;
  access_gate: (typeof ALTERNATIVE_ACCESS_GATES)[number];
}

/** True unless the row explicitly says this header carries no secret. */
export function isSecretAuthHeader(spec: { secret?: boolean | null }): boolean {
  return spec.secret !== false;
}

export interface ApiEntry {
  name: string;
  /**
   * http(s) URL of the API or its docs. Required in `apis.yaml`; null is only
   * reachable for a generated index shard that never resolved a vendor URL.
   */
  url: string | null;
  /** Null only for an index shard row whose access path was never determined. */
  access_mode: AccessMode | null;
  /**
   * Every access mode the vendor documents, for the vendors that document more
   * than one -- glim.sh sells an API key AND answers a keyless x402 wallet
   * challenge, and recording only the first loses the second.
   *
   * `access_mode` stays the primary: when this list is present its first
   * element must equal it, because every reader in this repo (CLI, MCP,
   * routing) reads the single field. SkeletonKey pays in fiat, so a
   * wallet-x402 mode is a fact about the vendor and never the primary when a
   * fiat path exists. Null/absent = the single `access_mode` is the whole story.
   */
  access_modes?: AccessMode[] | null;
  /** Minimum top-up in USD, or null when unknown. Never guess a price. */
  min_topup: number | null;
  /** e.g. "per 1M input tokens", "per request". Null when unknown. */
  billing_unit: string | null;
  signup_automatable: boolean | null;
  tos_notes: string | null;
  /** Where the facts above came from. */
  source: string | null;
  /** ISO date (YYYY-MM-DD) the entry was last verified, or null if unverified. */
  checked_date: string | null;
  /** True for illustrative placeholder rows shipped with the repo. */
  example?: boolean;
  /** Free-text capability tags matched by the MCP `find_api` tool. */
  capabilities?: string[];
  /** API hostname, so `skeletonkey add --domain` can be suggested automatically. */
  domain?: string;

  // --- auth facts, so an agent never has to guess how to authenticate -------
  // All of these are optional and null-when-unknown. A null is "nobody checked",
  // never "none needed" -- the same rule min_topup follows.

  /** Header the vendor documents for the key, e.g. `Authorization`, `x-api-key`. */
  auth_header?: string | null;
  /** Header value template containing `{key}`, e.g. `Bearer {key}` or `{key}`. */
  auth_format?: string | null;
  /** Base URL requests go to, e.g. `https://api.apollo.io/api/v1`. */
  base_url?: string | null;
  /** Where signup actually starts. Often NOT the docs root in `url`. */
  signup_url?: string | null;
  /** Page in the vendor's dashboard where the key is created or copied. */
  key_page_url?: string | null;
  /** True when an email address alone completes signup: no card, no phone. */
  email_only_signup?: boolean | null;
  /** True when the vendor requires a saved payment card. */
  requires_card?: boolean | null;
  /** True when the vendor requires phone/SMS verification. */
  requires_phone?: boolean | null;
  /** True when the vendor requires a work email (so a `+alias` may be refused). */
  requires_work_email?: boolean | null;
  /**
   * Does the vendor require a credential at all?
   *
   *   false  the vendor documents NO auth on this API: there is nothing to
   *          register, and a 401 would be a surprise
   *   true   a credential is required (`auth_header` says which one, when known)
   *   null   nobody checked
   *
   * Needed because `auth_header: null` alone is ambiguous: it was being used
   * both for "the vendor needs no key" and for "we never looked".
   */
  auth_required?: boolean | null;
  /**
   * Every credential header the vendor documents, for the vendors that document
   * more than one. `auth_header`/`auth_format` stay the primary pair -- when
   * both are present the first element of this list must match them, so the
   * proxy and `register_key` keep reading one header and get the right one.
   */
  auth_headers?: AuthHeaderSpec[] | null;
  /** Steps only a human can do, in the vendor's own terms. */
  human_steps?: string[] | null;

  // --- billing + routing ----------------------------------------------------

  /** How the vendor charges, and the vendor page it was verified on. */
  billing?: BillingFacts | null;
  /** Which aggregators resell this provider, and their published prices. */
  aggregators?: AggregatorCarriage[] | null;

  // --- what the vendor actually offers (Layer 1 + optional Layer 2) ---------

  /**
   * What this vendor sells, how to reach it, what is free, and a few
   * highlighted models/endpoints. Optional everywhere: a row without it is
   * exactly as valid as it was before the block existed.
   */
  offering?: VendorOffering | null;

  /** Whether the vendor documents an API to check your own usage/spend/quota. */
  usage_api?: UsageApiFacts | null;
  // --- structured core fields (ND-8) ----------------------------------------
  // All optional, all null-when-unknown. `official_docs_url` is the vendor's
  // OWN documentation -- never an aggregator's page.

  /** The vendor's own official API documentation. null = not verified. */
  official_docs_url?: string | null;
  /** How the endpoint is credentialed, or null if nobody checked. */
  auth?: ApiAuth | null;
  /** What the vendor charges, or null if nobody checked. */
  pricing?: ApiPricing | null;
  /**
   * The vendor's documented endpoints. null = not verified yet. `[]` =
   * verified that there is no official self-serve API surface to list, which
   * requires a non-empty `endpoints_note` saying why.
   */
  endpoints?: ApiEndpoint[] | null;
  /** Why `endpoints` is empty or partial, when it is. */
  endpoints_note?: string | null;

  // --- the pricing gate (ND-12) ----------------------------------------------
  // `alternatives`/`alternatives_note` are required together with
  // `pricing.api_access_gate` in {subscription_required, contact_sales}, and
  // forbidden otherwise -- see validateAlternatives. `cost_badge` is written
  // by build.py and never hand-filled; a value present here is only checked
  // for agreement with `deriveCostBadge(pricing)`, never trusted on its own
  // (see IndexEntry.costBadge for the computed value loaders should use).

  /** Where else to get this capability instead of paying the gate above. */
  alternatives?: ApiAlternative[] | null;
  /** Required when `alternatives` is `[]`; optional otherwise. */
  alternatives_note?: string | null;
  /** Derived from pricing.api_access_gate by build.py. Never hand-edit. */
  cost_badge?: CostBadge | null;

  // --- discover-on-miss provenance -----------------------------------------

  /**
   * Set only on rows an agent discovered: `unverified` on write, promoted to
   * `verified` after a 2xx call through the proxy. Hand-maintained rows leave
   * it undefined -- their provenance is `checked_date`.
   */
  status?: EntryStatus | null;
  /** Every page the discovered facts were read from. */
  source_urls?: string[] | null;
  /** ISO date the row was discovered. */
  discovered_date?: string | null;
  /** ISO date the row was promoted to `verified`. */
  promoted_date?: string | null;
  /** What promoted it, e.g. "ledger: 200 from api.example.com at <ts>". */
  promoted_by?: string | null;

  // --- catalog scope (Bei, 2026-11-24): tool/data APIs and aggregators are --
  // --- collected; LLM APIs are set aside, hidden by default but not deleted -

  /** Catalog scope: `null` means derive it (see `effectiveCollectionScope`). */
  collection_scope?: CollectionScope | null;
  /** Listing visibility: `null` means derive it (see `effectiveVisibility`). */
  visibility?: Visibility | null;
  /** Why visibility is hidden, one line, <= VISIBILITY_NOTE_MAX chars. */
  visibility_note?: string | null;

  // --- vendor top-level purpose / use_when (ND-20a) -------------------------
  // Optional, and -- unlike every field above -- never null-when-unknown:
  // "unknown" means the key is omitted, not present with an explicit null.

  /** One-line statement of what this vendor's API is for. <=PURPOSE_MAX chars. */
  purpose?: string;
  /** 2-4 one-line usage scenarios, each <=USE_WHEN_ITEM_MAX chars. */
  use_when?: string[];
}

export interface ApisDocument {
  version: 1;
  entries: ApiEntry[];
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  document: ApisDocument | null;
}

const REQUIRED_FIELDS = [
  "name",
  "url",
  "access_mode",
  "min_topup",
  "billing_unit",
  "signup_automatable",
  "tos_notes",
  "source",
  "checked_date",
] as const;

const OPTIONAL_FIELDS = [
  "example",
  "capabilities",
  "domain",
  "access_modes",
  "auth_header",
  "auth_format",
  "base_url",
  "signup_url",
  "key_page_url",
  "email_only_signup",
  "requires_card",
  "requires_phone",
  "requires_work_email",
  "auth_required",
  "auth_headers",
  "human_steps",
  "billing",
  "aggregators",
  "offering",
  "usage_api",
  "official_docs_url",
  "auth",
  "pricing",
  "endpoints",
  "endpoints_note",
  "alternatives",
  "alternatives_note",
  "cost_badge",
  "status",
  "source_urls",
  "discovered_date",
  "promoted_date",
  "promoted_by",
  "collection_scope",
  "visibility",
  "visibility_note",
  "purpose",
  "use_when",
] as const;

/** Optional auth URLs, all validated the same way: an http(s) URL or null. */
const URL_FIELDS = ["base_url", "signup_url", "key_page_url"] as const;

/** Optional tri-state gates: true, false, or null for "nobody checked". */
const FLAG_FIELDS = [
  "email_only_signup",
  "requires_card",
  "requires_phone",
  "requires_work_email",
  "auth_required",
] as const;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface ValidateApisOptions {
  /**
   * Ids an `alternatives[].vendor_id` may reference, beyond the names already
   * in this same document (which are always included). Production callers
   * (validateApisFile, readShardFile) default this to every shard id plus
   * every apis.yaml name via collectKnownVendorIds; direct unit tests of
   * validateApis pass whatever fixture set they need, with no filesystem
   * access required.
   */
  knownVendorIds?: Iterable<string>;
}

export function validateApis(input: unknown, options: ValidateApisOptions = {}): ValidationResult {
  const errors: string[] = [];

  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return { valid: false, errors: ["root: expected a mapping"], document: null };
  }
  const root = input as Record<string, unknown>;
  if (root["version"] !== 1) errors.push("root.version: expected 1");
  if (!Array.isArray(root["entries"])) {
    errors.push("root.entries: expected a list");
    return { valid: false, errors, document: null };
  }

  // Rows in the same document may cite each other as `alternatives`, so their
  // names are known regardless of what the caller passed in.
  const knownVendorIds = new Set<string>(options.knownVendorIds ?? []);
  for (const raw of root["entries"] as unknown[]) {
    if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
      const name = (raw as Record<string, unknown>)["name"];
      if (typeof name === "string") knownVendorIds.add(name);
    }
  }

  const entries: ApiEntry[] = [];
  const seen = new Set<string>();
  (root["entries"] as unknown[]).forEach((raw, index) => {
    const at = `entries[${index}]`;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push(`${at}: expected a mapping`);
      return;
    }
    const entry = raw as Record<string, unknown>;

    const known = new Set<string>([...REQUIRED_FIELDS, ...OPTIONAL_FIELDS]);
    for (const field of Object.keys(entry)) {
      if (!known.has(field)) errors.push(`${at}.${field}: unknown field`);
    }
    for (const field of REQUIRED_FIELDS) {
      if (!(field in entry)) errors.push(`${at}.${field}: missing (use null if unknown)`);
    }

    const name = entry["name"];
    if (typeof name !== "string" || name.trim() === "") {
      errors.push(`${at}.name: expected a non-empty string`);
    } else if (seen.has(name)) {
      errors.push(`${at}.name: duplicate entry ${JSON.stringify(name)}`);
    } else {
      seen.add(name);
    }

    const url = entry["url"];
    if (typeof url !== "string" || !isHttpUrl(url)) {
      errors.push(`${at}.url: expected an http(s) URL`);
    }

    const mode = entry["access_mode"];
    if (typeof mode !== "string" || !(ACCESS_MODES as readonly string[]).includes(mode)) {
      errors.push(`${at}.access_mode: expected one of ${ACCESS_MODES.join(" | ")}`);
    }

    const minTopup = entry["min_topup"];
    if (minTopup !== null && minTopup !== undefined) {
      if (typeof minTopup !== "number" || !Number.isFinite(minTopup) || minTopup < 0) {
        errors.push(`${at}.min_topup: expected a non-negative number or null`);
      }
    }

    requireStringOrNull(errors, at, "billing_unit", entry["billing_unit"]);
    requireStringOrNull(errors, at, "tos_notes", entry["tos_notes"]);

    const source = entry["source"];
    if (source !== null && source !== undefined && !(typeof source === "string" && isHttpUrl(source))) {
      errors.push(`${at}.source: expected an http(s) URL or null`);
    }

    const automatable = entry["signup_automatable"];
    if (automatable !== null && automatable !== undefined && typeof automatable !== "boolean") {
      errors.push(`${at}.signup_automatable: expected a boolean or null`);
    }

    const checked = entry["checked_date"];
    if (checked !== null && checked !== undefined) {
      if (typeof checked !== "string" || !DATE_RE.test(checked) || Number.isNaN(Date.parse(checked))) {
        errors.push(`${at}.checked_date: expected an ISO date (YYYY-MM-DD) or null`);
      }
    }

    const example = entry["example"];
    if (example !== undefined && typeof example !== "boolean") {
      errors.push(`${at}.example: expected a boolean`);
    }

    const capabilities = entry["capabilities"];
    if (capabilities !== undefined) {
      if (
        !Array.isArray(capabilities) ||
        capabilities.some((item) => typeof item !== "string" || item.trim() === "")
      ) {
        errors.push(`${at}.capabilities: expected a list of non-empty strings`);
      }
    }

    const domain = entry["domain"];
    if (domain !== undefined && (typeof domain !== "string" || domain.trim() === "")) {
      errors.push(`${at}.domain: expected a non-empty hostname string`);
    }

    const authHeader = entry["auth_header"];
    if (authHeader !== null && authHeader !== undefined) {
      if (typeof authHeader !== "string" || authHeader.trim() === "") {
        errors.push(`${at}.auth_header: expected a non-empty header name or null`);
      } else if (/[\s:]/.test(authHeader)) {
        errors.push(`${at}.auth_header: expected a header name only, with no colon or spaces`);
      }
    }

    const authFormat = entry["auth_format"];
    if (authFormat !== null && authFormat !== undefined) {
      if (typeof authFormat !== "string" || authFormat.trim() === "") {
        errors.push(`${at}.auth_format: expected a non-empty template or null`);
      } else if (!authFormat.includes("{key}")) {
        errors.push(`${at}.auth_format: must contain the {key} placeholder`);
      }
    }
    if (authFormat !== null && authFormat !== undefined && (authHeader === null || authHeader === undefined)) {
      errors.push(`${at}.auth_header: required when auth_format is set (which header holds it?)`);
    }

    for (const field of URL_FIELDS) {
      const value = entry[field];
      if (value === null || value === undefined) continue;
      // EB-9: base_url carries the credential at request time, so it is
      // https-only -- signup_url/key_page_url (human-facing pages) keep the
      // permissive http(s) rule.
      if (field === "base_url") {
        if (!(typeof value === "string" && isHttpsUrl(value))) {
          errors.push(`${at}.${field}: expected an absolute https URL with a host`);
        }
      } else if (!(typeof value === "string" && isHttpUrl(value))) {
        errors.push(`${at}.${field}: expected an http(s) URL or null`);
      }
    }

    for (const field of FLAG_FIELDS) {
      const value = entry[field];
      if (value !== null && value !== undefined && typeof value !== "boolean") {
        errors.push(`${at}.${field}: expected a boolean or null`);
      }
    }

    // "Email alone is enough" cannot be true while a card or a phone is required.
    if (entry["email_only_signup"] === true) {
      for (const field of ["requires_card", "requires_phone"] as const) {
        if (entry[field] === true) {
          errors.push(`${at}.email_only_signup: contradicts ${field}: true`);
        }
      }
    }

    validateAccessModes(errors, at, entry);
    validateAuthHeaders(errors, at, entry);
    validateBilling(errors, at, entry["billing"]);
    validateAggregators(errors, at, entry["aggregators"]);
    validateOffering(errors, at, entry["offering"]);
    validateUsageApi(errors, at, entry["usage_api"]);
    validateStructuredFields(errors, at, entry, knownVendorIds, typeof name === "string" ? name : null);
    validateDiscovery(errors, at, entry);
    validateCollectionFields(errors, at, entry);

    const humanSteps = entry["human_steps"];
    if (humanSteps !== null && humanSteps !== undefined) {
      if (
        !Array.isArray(humanSteps) ||
        humanSteps.some((item) => typeof item !== "string" || item.trim() === "")
      ) {
        errors.push(`${at}.human_steps: expected a list of non-empty strings or null`);
      }
    }

    if (errors.length === 0 || errorsFor(errors, at).length === 0) {
      entries.push({
        name: name as string,
        url: url as string,
        access_mode: mode as AccessMode,
        ...("access_modes" in entry
          ? {
              access_modes: Array.isArray(entry["access_modes"])
                ? (entry["access_modes"] as AccessMode[])
                : null,
            }
          : {}),
        min_topup: typeof minTopup === "number" ? minTopup : null,
        billing_unit: typeof entry["billing_unit"] === "string" ? (entry["billing_unit"] as string) : null,
        signup_automatable: typeof automatable === "boolean" ? automatable : null,
        tos_notes: typeof entry["tos_notes"] === "string" ? (entry["tos_notes"] as string) : null,
        source: typeof source === "string" ? source : null,
        checked_date: typeof checked === "string" ? checked : null,
        ...(typeof example === "boolean" ? { example } : {}),
        ...(Array.isArray(capabilities) ? { capabilities: capabilities as string[] } : {}),
        ...(typeof domain === "string" ? { domain } : {}),
        ...optionalAuthFields(entry),
        ...optionalIndexFields(entry),
        ...optionalCollectionFields(entry),
        ...optionalStructuredFields(entry),
      });
    }
  });

  return {
    valid: errors.length === 0,
    errors,
    document: errors.length === 0 ? { version: 1, entries } : null,
  };
}

/** The apis.yaml shipped inside the package. */
export function packagedApisPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.join(here, "..", "apis.yaml");
}

/**
 * Which apis.yaml to read: `SKELETONKEY_APIS` wins, then a user-maintained copy in
 * SKELETONKEY_HOME, then the one shipped with the package.
 */
export function resolveApisPath(home = skeletonKeyHome()): string {
  const override = process.env.SKELETONKEY_APIS;
  if (override !== undefined && override.trim() !== "") return path.resolve(override);
  const local = path.join(home, "apis.yaml");
  if (fs.existsSync(local)) return local;
  return packagedApisPath();
}

export function validateApisFile(
  file: string,
  options: { knownVendorIds?: Iterable<string> } = {},
): ValidationResult {
  if (!fs.existsSync(file)) {
    return { valid: false, errors: [`${file}: file not found`], document: null };
  }
  let parsed: unknown;
  try {
    parsed = YAML.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { valid: false, errors: [`${file}: invalid YAML -- ${message}`], document: null };
  }
  const knownVendorIds = options.knownVendorIds ?? collectKnownVendorIds({ apisFile: file });
  return validateApis(parsed, { knownVendorIds });
}

function requireStringOrNull(
  errors: string[],
  at: string,
  field: string,
  value: unknown,
): void {
  if (value !== null && value !== undefined && typeof value !== "string") {
    errors.push(`${at}.${field}: expected a string or null`);
  }
}

function errorsFor(errors: string[], at: string): string[] {
  return errors.filter((error) => error.startsWith(`${at}.`) || error === `${at}: expected a mapping`);
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * EB-9: like `isHttpUrl`, but https-only -- for the two `base_url` fields that
 * carry credentials at request time (`entries[].base_url`, `connect.base_url`),
 * where `http://` would send them in cleartext. Same rule `checkEndpointBaseUrl`
 * already applies to `endpoints[].base_url` (ND-16-merge).
 */
function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname !== "";
  } catch {
    return false;
  }
}

/**
 * Validates `access_modes`, the list for a vendor that documents more than one
 * way in.
 *
 * Element 0 must equal `access_mode` for the same reason `auth_headers[0]` must
 * equal `auth_header`: every reader in this repo reads the single field, so the
 * single field has to stay the one SkeletonKey actually uses. A list that
 * disagreed with it would be a second, silent answer to the same question.
 */
function validateAccessModes(errors: string[], at: string, entry: Record<string, unknown>): void {
  const list = entry["access_modes"];
  if (list === null || list === undefined) return;
  const field = `${at}.access_modes`;
  if (!Array.isArray(list)) {
    errors.push(`${field}: expected a list or null`);
    return;
  }
  if (list.length === 0) {
    errors.push(
      `${field}: expected a non-empty list or null (null means access_mode is the whole story)`,
    );
    return;
  }
  if (list.length > ACCESS_MODES.length) {
    errors.push(`${field}: expected at most ${ACCESS_MODES.length} modes, got ${list.length}`);
  }
  const seen = new Set<string>();
  list.forEach((item, index) => {
    if (typeof item !== "string" || !(ACCESS_MODES as readonly string[]).includes(item)) {
      errors.push(`${field}[${index}]: expected one of ${ACCESS_MODES.join(" | ")}`);
      return;
    }
    if (seen.has(item)) errors.push(`${field}[${index}]: duplicate mode ${JSON.stringify(item)}`);
    seen.add(item);
  });
  const primary = entry["access_mode"];
  if (typeof primary === "string" && typeof list[0] === "string" && list[0] !== primary) {
    errors.push(
      `${field}[0]: must match access_mode ${JSON.stringify(primary)} -- ` +
        "the primary mode is the one SkeletonKey actually uses",
    );
  }
}

/**
 * Validates `auth_required` against the auth fields, and `auth_headers`.
 *
 * The load-bearing rule is the contradiction: a row may not say the vendor
 * needs no credential while also naming the header the credential goes in.
 * One of the two is wrong, and silently picking a winner is how a key ends up
 * never being sent -- or a keyless API ends up waiting for a key forever.
 */
/** `secret` on a raw `auth_headers[]` row, defaulting to true when absent. */
function isSecretHeaderRow(raw: unknown): boolean {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return false;
  return (raw as Record<string, unknown>)["secret"] !== false;
}

function validateAuthHeaders(errors: string[], at: string, entry: Record<string, unknown>): void {
  const required = entry["auth_required"];
  const header = entry["auth_header"];
  const format = entry["auth_format"];
  const list = entry["auth_headers"];

  if (required === false) {
    if (typeof header === "string" && header.trim() !== "") {
      errors.push(
        `${at}.auth_required: false contradicts auth_header ${JSON.stringify(header)} -- ` +
          "a vendor that needs no credential has no header to put one in",
      );
    }
    if (typeof format === "string" && format.trim() !== "") {
      errors.push(`${at}.auth_required: false contradicts auth_format being set`);
    }
    // Only the credential headers contradict it: a keyless API is allowed to
    // require a non-secret header (an API version, a caller id).
    if (Array.isArray(list) && list.some((item) => isSecretHeaderRow(item))) {
      errors.push(`${at}.auth_required: false contradicts auth_headers having a credential header`);
    }
  }

  if (list === null || list === undefined) return;
  const field = `${at}.auth_headers`;
  if (!Array.isArray(list)) {
    errors.push(`${field}: expected a list or null`);
    return;
  }
  if (list.length === 0) {
    errors.push(`${field}: expected a non-empty list or null (null means nobody checked)`);
    return;
  }
  if (list.length > AUTH_HEADERS_MAX) {
    errors.push(`${field}: expected at most ${AUTH_HEADERS_MAX} headers, got ${list.length}`);
  }
  const seen = new Set<string>();
  list.forEach((raw, index) => {
    const row = `${field}[${index}]`;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push(`${row}: expected a mapping`);
      return;
    }
    const item = raw as Record<string, unknown>;
    const known = new Set(["header", "format", "note", "secret"]);
    for (const key of Object.keys(item)) {
      if (!known.has(key)) errors.push(`${row}.${key}: unknown field`);
    }
    if (item["secret"] !== undefined && item["secret"] !== null && typeof item["secret"] !== "boolean") {
      errors.push(`${row}.secret: expected a boolean or null`);
    }
    const name = item["header"];
    if (typeof name !== "string" || name.trim() === "") {
      errors.push(`${row}.header: expected a non-empty header name`);
    } else if (/[\s:]/.test(name)) {
      errors.push(`${row}.header: expected a header name only, with no colon or spaces`);
    } else if (seen.has(name.toLowerCase())) {
      errors.push(`${row}.header: duplicate header ${JSON.stringify(name)}`);
    } else {
      seen.add(name.toLowerCase());
    }
    const template = item["format"];
    if (isSecretHeaderRow(item)) {
      if (typeof template !== "string" || template.trim() === "") {
        errors.push(`${row}.format: expected a non-empty template`);
      } else if (!template.includes("{key}")) {
        errors.push(`${row}.format: must contain the {key} placeholder`);
      }
    } else if (template !== null && template !== undefined) {
      // A non-secret header holds a literal value, so `{key}` in it would make
      // the proxy look for a credential there is none of.
      if (typeof template !== "string" || template.trim() === "") {
        errors.push(`${row}.format: expected a non-empty literal value or null`);
      } else if (template.includes("{key}")) {
        errors.push(
          `${row}.format: secret: false means the value is not a credential, ` +
            "so it must not contain the {key} placeholder",
        );
      }
    }
    requireStringOrNull(errors, row, "note", item["note"]);
  });

  // The proxy and `register_key` read one header. Keeping element 0 equal to the
  // primary pair means they read the RIGHT one rather than a list they ignore.
  const first = list[0] as Record<string, unknown> | undefined;
  if (first !== undefined && first !== null && typeof first === "object" && !Array.isArray(first)) {
    if (typeof header === "string" && header.trim() !== "" && !isSecretHeaderRow(first)) {
      errors.push(
        `${field}[0].secret: element 0 is the credential the proxy injects into ` +
          `auth_header ${JSON.stringify(header)}, so it cannot be secret: false -- ` +
          "list the non-secret headers after it",
      );
    }
    if (typeof header === "string" && typeof first["header"] === "string" && first["header"] !== header) {
      errors.push(
        `${field}[0].header: must match auth_header ${JSON.stringify(header)} -- ` +
          "the primary credential header is the one the proxy injects",
      );
    }
    if (typeof format === "string" && typeof first["format"] === "string" && first["format"] !== format) {
      errors.push(`${field}[0].format: must match auth_format ${JSON.stringify(format)}`);
    }
  }
}

/**
 * Validates an `offering:` block -- Layer 1 facts about what the vendor sells,
 * plus the optional Layer 2 `highlights` sample.
 *
 * The rules exist for the same reason the billing rules do: to stop a row from
 * reading more confidently than the pages it was read off.
 *   - `summary` is ONE line, so it can be printed in a list without wrecking it.
 *   - `categories` comes from a closed list, so the field stays searchable.
 *   - a free tier that claims to exist has to say WHAT is free.
 *   - `verified_url` and `verified_date` are required together.
 *   - `highlights` is capped at HIGHLIGHTS_MAX: it is a sample, and the live
 *     catalog is one fetch away at `catalog_url`.
 */
function validateOffering(errors: string[], at: string, value: unknown): void {
  if (value === null || value === undefined) return;
  const field = `${at}.offering`;
  if (typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${field}: expected a mapping or null`);
    return;
  }
  const raw = value as Record<string, unknown>;
  const known = new Set([
    "summary",
    "categories",
    "endpoint_count",
    "model_count",
    "count_note",
    "free_tier",
    "connect",
    "catalog_url",
    "verified_url",
    "verified_date",
    "source_urls",
    "highlights",
  ]);
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) errors.push(`${field}.${key}: unknown field`);
  }

  const summary = raw["summary"];
  if (summary !== null && summary !== undefined) {
    if (typeof summary !== "string" || summary.trim() === "") {
      errors.push(`${field}.summary: expected a non-empty string or null`);
    } else if (/[\r\n]/.test(summary)) {
      errors.push(`${field}.summary: expected a single line (no line breaks)`);
    } else if (summary.length > OFFERING_SUMMARY_MAX) {
      errors.push(
        `${field}.summary: expected at most ${OFFERING_SUMMARY_MAX} characters, got ${summary.length}`,
      );
    }
  }

  const categories = raw["categories"];
  if (categories !== null && categories !== undefined) {
    if (!Array.isArray(categories) || categories.length === 0) {
      errors.push(`${field}.categories: expected a non-empty list or null`);
    } else {
      const bad = categories.filter(
        (item) => typeof item !== "string" || !(SERVICE_CATEGORIES as readonly string[]).includes(item),
      );
      if (bad.length > 0) {
        errors.push(
          `${field}.categories: ${JSON.stringify(bad)} not in ${SERVICE_CATEGORIES.join(" | ")}`,
        );
      }
      if (new Set(categories).size !== categories.length) {
        errors.push(`${field}.categories: has duplicates`);
      }
      if (categories.length > OFFERING_CATEGORIES_MAX) {
        errors.push(
          `${field}.categories: expected at most ${OFFERING_CATEGORIES_MAX} categories, ` +
            `got ${categories.length} -- Layer 1 is a summary`,
        );
      }
    }
  }

  for (const key of ["endpoint_count", "model_count"] as const) {
    const count = raw[key];
    if (count === null || count === undefined) continue;
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
      errors.push(`${field}.${key}: expected a non-negative integer or null`);
    }
  }
  requireStringOrNull(errors, field, "count_note", raw["count_note"]);

  validateOfferingFreeTier(errors, field, raw["free_tier"]);
  validateOfferingConnect(errors, field, raw["connect"]);

  const catalog = raw["catalog_url"];
  if (catalog !== null && catalog !== undefined && !(typeof catalog === "string" && isHttpUrl(catalog))) {
    errors.push(`${field}.catalog_url: expected an http(s) URL or null`);
  }

  const verifiedUrl = raw["verified_url"];
  if (
    verifiedUrl !== null &&
    verifiedUrl !== undefined &&
    !(typeof verifiedUrl === "string" && isHttpUrl(verifiedUrl))
  ) {
    errors.push(`${field}.verified_url: expected an http(s) URL or null`);
  }
  const date = raw["verified_date"];
  if (date !== null && date !== undefined) {
    if (typeof date !== "string" || !DATE_RE.test(date) || Number.isNaN(Date.parse(date))) {
      errors.push(`${field}.verified_date: expected an ISO date (YYYY-MM-DD) or null`);
    } else if (typeof raw["verified_url"] !== "string") {
      errors.push(`${field}.verified_url: required when verified_date is set (verified where?)`);
    }
  } else if (typeof raw["verified_url"] === "string") {
    errors.push(`${field}.verified_date: required when verified_url is set (verified when?)`);
  }

  const sources = raw["source_urls"];
  if (sources !== null && sources !== undefined) {
    if (!Array.isArray(sources) || sources.some((item) => typeof item !== "string" || !isHttpUrl(item))) {
      errors.push(`${field}.source_urls: expected a list of http(s) URLs or null`);
    }
  }

  validateHighlights(errors, field, raw["highlights"]);
}

/** `free_tier` inside an offering: yes/no, what, limits, and what it costs you to start. */
function validateOfferingFreeTier(errors: string[], at: string, value: unknown): void {
  if (value === null || value === undefined) return;
  const field = `${at}.free_tier`;
  if (typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${field}: expected a mapping or null`);
    return;
  }
  const raw = value as Record<string, unknown>;
  const known = new Set(["available", "what", "limits", "requires_key", "requires_account"]);
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) errors.push(`${field}.${key}: unknown field`);
  }
  for (const key of ["available", "requires_key", "requires_account"] as const) {
    const flag = raw[key];
    if (flag !== null && flag !== undefined && typeof flag !== "boolean") {
      errors.push(`${field}.${key}: expected a boolean or null`);
    }
  }
  requireStringOrNull(errors, field, "what", raw["what"]);
  requireStringOrNull(errors, field, "limits", raw["limits"]);

  if (raw["available"] === true && (typeof raw["what"] !== "string" || raw["what"].trim() === "")) {
    errors.push(
      `${field}.what: required when available is true -- say what is actually free, ` +
        "in the vendor's own numbers",
    );
  }
  if (raw["available"] === false && typeof raw["what"] === "string") {
    errors.push(`${field}.what: must be null when available is false (nothing is free to describe)`);
  }
}

/** `connect` inside an offering: the base URL, and how the vendor signs a request. */
function validateOfferingConnect(errors: string[], at: string, value: unknown): void {
  if (value === null || value === undefined) return;
  const field = `${at}.connect`;
  if (typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${field}: expected a mapping or null`);
    return;
  }
  const raw = value as Record<string, unknown>;
  const known = new Set(["base_url", "auth", "auth_header", "auth_format"]);
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) errors.push(`${field}.${key}: unknown field`);
  }
  const base = raw["base_url"];
  // EB-9: https-only, same rule and message as entries[].base_url and
  // endpoints[].base_url (ND-16-merge) -- connect.base_url carries the
  // credential at request time too.
  if (base !== null && base !== undefined && !(typeof base === "string" && isHttpsUrl(base))) {
    errors.push(`${field}.base_url: expected an absolute https URL with a host`);
  }
  const auth = raw["auth"];
  if (auth !== null && auth !== undefined) {
    if (typeof auth !== "string" || !(CONNECT_AUTH_KINDS as readonly string[]).includes(auth)) {
      errors.push(`${field}.auth: expected one of ${CONNECT_AUTH_KINDS.join(" | ")} or null`);
    }
  }
  const header = raw["auth_header"];
  if (header !== null && header !== undefined) {
    if (typeof header !== "string" || header.trim() === "") {
      errors.push(`${field}.auth_header: expected a non-empty header name or null`);
    } else if (/[\s:]/.test(header)) {
      errors.push(`${field}.auth_header: expected a header name only, with no colon or spaces`);
    }
  }
  const format = raw["auth_format"];
  if (format !== null && format !== undefined) {
    if (typeof format !== "string" || format.trim() === "") {
      errors.push(`${field}.auth_format: expected a non-empty template or null`);
    } else if (!format.includes("{key}")) {
      errors.push(`${field}.auth_format: must contain the {key} placeholder`);
    }
    if (typeof header !== "string") {
      errors.push(`${field}.auth_header: required when auth_format is set (which header holds it?)`);
    }
  }
  // `auth: none` is a statement that there is no credential. A header name next
  // to it means one of the two was copied from the wrong vendor page.
  if (auth === "none" && typeof header === "string") {
    errors.push(
      `${field}.auth: "none" contradicts auth_header ${JSON.stringify(header)} -- ` +
        "use `unknown` if nobody checked",
    );
  }
}

/**
 * Validates a `usage_api:` block -- whether the vendor documents an API to
 * check your OWN usage/spend/quota, separate from the product API the rest of
 * the row describes.
 *   - `available` and `checked_date` are required keys.
 *   - `method`/`path` are required, non-null, when available is true: a usage
 *     API nobody can call is not documented.
 *   - `docs_url` is required, non-null, whenever available is true or false --
 *     a verified fact (yes or no) needs the page it was verified on.
 */
function validateUsageApi(errors: string[], at: string, value: unknown): void {
  if (value === null || value === undefined) return;
  const field = `${at}.usage_api`;
  if (typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${field}: expected a mapping or null`);
    return;
  }
  const raw = value as Record<string, unknown>;
  const known = new Set(["available", "method", "path", "docs_url", "limits", "notes", "checked_date"]);
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) errors.push(`${field}.${key}: unknown field`);
  }

  if (!("available" in raw)) {
    errors.push(`${field}.available: missing (use null if unknown)`);
  }
  const available = raw["available"];
  if (available !== null && available !== undefined && typeof available !== "boolean") {
    errors.push(`${field}.available: expected a boolean or null`);
  }

  const method = raw["method"];
  if (method !== null && method !== undefined) {
    if (typeof method !== "string" || !(USAGE_API_METHODS as readonly string[]).includes(method)) {
      errors.push(`${field}.method: expected one of ${USAGE_API_METHODS.join(" | ")} or null`);
    }
  }
  requireStringOrNull(errors, field, "path", raw["path"]);
  requireStringOrNull(errors, field, "limits", raw["limits"]);
  requireStringOrNull(errors, field, "notes", raw["notes"]);

  const docsUrl = raw["docs_url"];
  if (docsUrl !== null && docsUrl !== undefined && !(typeof docsUrl === "string" && isHttpUrl(docsUrl))) {
    errors.push(`${field}.docs_url: expected an http(s) URL or null`);
  }

  if (available === true) {
    if (typeof method !== "string" || method.trim() === "") {
      errors.push(`${field}.method: required when available is true (how is it called?)`);
    }
    const path = raw["path"];
    if (typeof path !== "string" || path.trim() === "") {
      errors.push(`${field}.path: required when available is true (what is the endpoint?)`);
    }
  }
  if (available === true || available === false) {
    if (typeof docsUrl !== "string" || docsUrl.trim() === "") {
      errors.push(`${field}.docs_url: required when available is true or false (where was this verified?)`);
    }
  }

  if (!("checked_date" in raw)) {
    errors.push(`${field}.checked_date: missing (when was this checked?)`);
  } else {
    const checked = raw["checked_date"];
    if (typeof checked !== "string" || !DATE_RE.test(checked) || Number.isNaN(Date.parse(checked))) {
      errors.push(`${field}.checked_date: expected an ISO date (YYYY-MM-DD)`);
    }
  }
}

/** Layer 2: a capped sample of models/endpoints, never the catalog. */
function validateHighlights(errors: string[], at: string, value: unknown): void {
  if (value === null || value === undefined) return;
  const field = `${at}.highlights`;
  if (!Array.isArray(value)) {
    errors.push(`${field}: expected a list or null`);
    return;
  }
  if (value.length === 0) {
    errors.push(`${field}: expected a non-empty list or null (null means none recorded)`);
    return;
  }
  if (value.length > HIGHLIGHTS_MAX) {
    errors.push(
      `${field}: expected at most ${HIGHLIGHTS_MAX} entries, got ${value.length} -- ` +
        "highlights are a sample, not the catalog (point an agent at offering.catalog_url)",
    );
  }
  const seen = new Set<string>();
  value.forEach((raw, index) => {
    const row = `${field}[${index}]`;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push(`${row}: expected a mapping`);
      return;
    }
    const item = raw as Record<string, unknown>;
    const known = new Set(["id", "kind", "free", "note", "url"]);
    for (const key of Object.keys(item)) {
      if (!known.has(key)) errors.push(`${row}.${key}: unknown field`);
    }
    const id = item["id"];
    if (typeof id !== "string" || id.trim() === "") {
      errors.push(`${row}.id: expected a non-empty string (the vendor's own model id or path)`);
    } else if (seen.has(id)) {
      errors.push(`${row}.id: duplicate highlight ${JSON.stringify(id)}`);
    } else {
      seen.add(id);
    }
    const kind = item["kind"];
    if (typeof kind !== "string" || !(HIGHLIGHT_KINDS as readonly string[]).includes(kind)) {
      errors.push(`${row}.kind: expected one of ${HIGHLIGHT_KINDS.join(" | ")}`);
    }
    const free = item["free"];
    if (free !== null && free !== undefined && typeof free !== "boolean") {
      errors.push(`${row}.free: expected a boolean or null`);
    }
    requireStringOrNull(errors, row, "note", item["note"]);
    const url = item["url"];
    if (url !== null && url !== undefined && !(typeof url === "string" && isHttpUrl(url))) {
      errors.push(`${row}.url: expected an http(s) URL or null`);
    }
  });
}

/**
 * Validates the five structured core fields added by ND-8 (`official_docs_url`,
 * `auth`, `pricing`, `endpoints`, `endpoints_note`) plus the ND-12 pricing-gate
 * fields nested in `pricing` and the top-level `alternatives` /
 * `alternatives_note` / `cost_badge`. All optional, all null-when-unknown, so
 * every existing row stays valid.
 *
 * `knownVendorIds` and `selfId` exist only for `alternatives[].vendor_id`
 * cross-referencing -- see validateAlternatives.
 */
function validateStructuredFields(
  errors: string[],
  at: string,
  entry: Record<string, unknown>,
  knownVendorIds: ReadonlySet<string>,
  selfId: string | null,
): void {
  const officialDocsUrl = entry["official_docs_url"];
  if (
    officialDocsUrl !== null &&
    officialDocsUrl !== undefined &&
    !(typeof officialDocsUrl === "string" && isHttpUrl(officialDocsUrl))
  ) {
    errors.push(`${at}.official_docs_url: expected an http(s) URL or null`);
  }
  validateAuth(errors, at, entry["auth"]);
  validatePricing(errors, at, entry["pricing"]);
  validateEndpoints(errors, at, entry);
  validateAlternatives(errors, at, entry, knownVendorIds, selfId);
  validateCostBadge(errors, at, entry);
  validatePurposeUseWhen(errors, at, entry);
}

/**
 * Validates `purpose` + `use_when` (ND-20a): a one-line statement of what
 * this vendor's API is for, plus 2-4 one-line usage scenarios. Both
 * optional, and -- unlike every other field this function's siblings check
 * -- an explicit `null` is rejected rather than treated as "unknown"; omit
 * the key instead.
 */
export function validatePurposeUseWhen(errors: string[], at: string, entry: Record<string, unknown>): void {
  if ("purpose" in entry) {
    const purpose = entry["purpose"];
    if (purpose === null) {
      errors.push(`${at}.purpose: explicit null not allowed -- omit the key when unknown`);
    } else if (typeof purpose !== "string" || purpose.trim() === "") {
      errors.push(`${at}.purpose: expected a non-empty string or omitted`);
    } else if (/[\r\n]/.test(purpose)) {
      errors.push(`${at}.purpose: expected a single line (no line breaks)`);
    } else if (purpose.length > PURPOSE_MAX) {
      errors.push(`${at}.purpose: expected at most ${PURPOSE_MAX} characters, got ${purpose.length}`);
    }
  }

  if ("use_when" in entry) {
    const useWhen = entry["use_when"];
    if (useWhen === null) {
      errors.push(`${at}.use_when: explicit null not allowed -- omit the key when unknown`);
    } else if (!Array.isArray(useWhen)) {
      errors.push(`${at}.use_when: expected a list or omitted`);
    } else {
      if (useWhen.length < USE_WHEN_MIN || useWhen.length > USE_WHEN_MAX) {
        errors.push(`${at}.use_when: expected ${USE_WHEN_MIN}-${USE_WHEN_MAX} entries, got ${useWhen.length}`);
      }
      useWhen.forEach((item, index) => {
        const row = `${at}.use_when[${index}]`;
        if (typeof item !== "string" || item.trim() === "") {
          errors.push(`${row}: expected a non-empty string`);
        } else if (/[\r\n]/.test(item)) {
          errors.push(`${row}: expected a single line (no line breaks)`);
        } else if (item.length > USE_WHEN_ITEM_MAX) {
          errors.push(`${row}: expected at most ${USE_WHEN_ITEM_MAX} characters, got ${item.length}`);
        }
      });
    }
  }
}

/**
 * Validates an `auth:` block: how the vendor's endpoint is credentialed.
 * `type` is required whenever the block exists -- there is no bare `{}`.
 * `header`/`format` must both be null when `type` is `none`: a vendor that
 * documents no credential has no header to put one in, the same rule
 * `connect.auth: none` follows in `offering`. `format` must contain a
 * `<...>` placeholder so a real secret is never committed by mistake.
 */
function validateAuth(errors: string[], at: string, value: unknown): void {
  if (value === null || value === undefined) return;
  const field = `${at}.auth`;
  if (typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${field}: expected a mapping or null`);
    return;
  }
  const raw = value as Record<string, unknown>;
  const known = new Set(["type", "header", "format", "docs_url"]);
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) errors.push(`${field}.${key}: unknown field`);
  }
  const type = raw["type"];
  if (!("type" in raw)) {
    errors.push(`${field}.type: missing (required when auth is set)`);
  } else if (typeof type !== "string" || !(AUTH_TYPES as readonly string[]).includes(type)) {
    errors.push(`${field}.type: expected one of ${AUTH_TYPES.join(" | ")}`);
  }
  const header = raw["header"];
  if (header !== null && header !== undefined) {
    if (typeof header !== "string" || header.trim() === "") {
      errors.push(`${field}.header: expected a non-empty header name or null`);
    } else if (/[\s:]/.test(header)) {
      errors.push(`${field}.header: expected a header name only, with no colon or spaces`);
    }
  }
  const format = raw["format"];
  if (format !== null && format !== undefined) {
    if (typeof format !== "string" || format.trim() === "") {
      errors.push(`${field}.format: expected a non-empty template or null`);
    } else if (!/<[^<>]+>/.test(format)) {
      errors.push(`${field}.format: must contain a <...> placeholder`);
    }
  }
  if (type === "none") {
    if (typeof header === "string") {
      errors.push(`${field}.header: must be null when type is none`);
    }
    if (typeof format === "string") {
      errors.push(`${field}.format: must be null when type is none`);
    }
  }
  const docsUrl = raw["docs_url"];
  if (docsUrl !== null && docsUrl !== undefined && !(typeof docsUrl === "string" && isHttpUrl(docsUrl))) {
    errors.push(`${field}.docs_url: expected an http(s) URL or null`);
  }
}

/**
 * Validates a `pricing:` block. `starting_price_usd` is never guessed, the
 * same rule `min_topup` and `billing` follow: a null means nobody checked.
 */
function validatePricing(errors: string[], at: string, value: unknown): void {
  if (value === null || value === undefined) return;
  const field = `${at}.pricing`;
  if (typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${field}: expected a mapping or null`);
    return;
  }
  const raw = value as Record<string, unknown>;
  const known = new Set([
    "model",
    "free_tier",
    "starting_price_usd",
    "unit",
    "pricing_url",
    "notes",
    "api_access_gate",
    "min_monthly_usd",
    "min_prepay_usd",
    "gate_source_url",
    "free_usage_source_url",
    "cost_label",
  ]);
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) errors.push(`${field}.${key}: unknown field`);
  }
  const model = raw["model"];
  if (model !== null && model !== undefined) {
    if (typeof model !== "string" || !(PRICING_MODELS as readonly string[]).includes(model)) {
      errors.push(`${field}.model: expected one of ${PRICING_MODELS.join(" | ")} or null`);
    }
  }
  const freeTier = raw["free_tier"];
  if (freeTier !== null && freeTier !== undefined && typeof freeTier !== "boolean") {
    errors.push(`${field}.free_tier: expected a boolean or null`);
  }
  const price = raw["starting_price_usd"];
  if (price !== null && price !== undefined) {
    if (typeof price !== "number" || !Number.isFinite(price) || price < 0) {
      errors.push(`${field}.starting_price_usd: expected a non-negative number or null`);
    }
  }
  requireStringOrNull(errors, field, "unit", raw["unit"]);
  const pricingUrl = raw["pricing_url"];
  if (
    pricingUrl !== null &&
    pricingUrl !== undefined &&
    !(typeof pricingUrl === "string" && isHttpUrl(pricingUrl))
  ) {
    errors.push(`${field}.pricing_url: expected an http(s) URL or null`);
  }
  const notes = raw["notes"];
  if (notes !== null && notes !== undefined) {
    if (typeof notes !== "string" || notes.trim() === "") {
      errors.push(`${field}.notes: expected a non-empty string or null`);
    } else if (/[\r\n]/.test(notes)) {
      errors.push(`${field}.notes: expected a single line (no line breaks)`);
    } else if (notes.length > PRICING_NOTES_MAX) {
      errors.push(`${field}.notes: expected at most ${PRICING_NOTES_MAX} characters, got ${notes.length}`);
    }
  }

  // --- the pricing gate (ND-12) ----------------------------------------------
  const gate = raw["api_access_gate"];
  if (gate !== null && gate !== undefined) {
    if (typeof gate !== "string" || !(API_ACCESS_GATES as readonly string[]).includes(gate)) {
      errors.push(`${field}.api_access_gate: expected one of ${API_ACCESS_GATES.join(" | ")} or null`);
    }
  }
  const minMonthly = raw["min_monthly_usd"];
  if (minMonthly !== null && minMonthly !== undefined) {
    if (typeof minMonthly !== "number" || !Number.isFinite(minMonthly) || minMonthly < 0) {
      errors.push(`${field}.min_monthly_usd: expected a non-negative number or null`);
    }
    if (gate !== "subscription_required") {
      errors.push(`${field}.min_monthly_usd: only allowed when pricing.api_access_gate is subscription_required`);
    }
  }
  const minPrepay = raw["min_prepay_usd"];
  if (minPrepay !== null && minPrepay !== undefined) {
    if (typeof minPrepay !== "number" || !Number.isFinite(minPrepay) || minPrepay < 0) {
      errors.push(`${field}.min_prepay_usd: expected a non-negative number or null`);
    }
    if (gate !== "prepaid_min") {
      errors.push(`${field}.min_prepay_usd: only allowed when pricing.api_access_gate is prepaid_min`);
    }
  }
  const gateSourceUrl = raw["gate_source_url"];
  if (
    gateSourceUrl !== null &&
    gateSourceUrl !== undefined &&
    !(typeof gateSourceUrl === "string" && isHttpUrl(gateSourceUrl))
  ) {
    errors.push(`${field}.gate_source_url: expected an http(s) URL or null`);
  }
  if (
    gate !== null &&
    gate !== undefined &&
    gate !== "unknown" &&
    (gateSourceUrl === null || gateSourceUrl === undefined)
  ) {
    errors.push(
      `${field}.gate_source_url: required when pricing.api_access_gate is set and not unknown (what proves the gate?)`,
    );
  }

  // ---- the cost label (ND-18b) ----------------------------------------------
  const expectedLabel = deriveCostLabel(raw);
  if ("cost_label" in raw) {
    const gotLabel = raw["cost_label"];
    // Presence is only ever valid when expectedLabel is NOT null -- a key
    // present (any value, explicit null included) while the derived value
    // is null is rejected just like a mismatch, not silently accepted
    // because null === null.
    if (expectedLabel === null || gotLabel !== expectedLabel) {
      errors.push(
        `${field}.cost_label: derived field; expected ${String(expectedLabel)} from pricing, got ${String(gotLabel)}` +
          " (do not hand-edit; run build)",
      );
    }
  }
  const freeUsageUrl = raw["free_usage_source_url"];
  const hasFreeUsageUrl = "free_usage_source_url" in raw;
  if (hasFreeUsageUrl && freeUsageUrl !== null && !(typeof freeUsageUrl === "string" && isHttpUrl(freeUsageUrl))) {
    errors.push(`${field}.free_usage_source_url: expected an http(s) URL or null`);
  }
  if (expectedLabel === "FREE") {
    if (!(typeof freeUsageUrl === "string" && isHttpUrl(freeUsageUrl))) {
      errors.push(
        `${field}.free_usage_source_url: required when the derived cost_label is FREE (what proves the free allowance?)`,
      );
    }
  } else if (hasFreeUsageUrl) {
    errors.push(`${field}.free_usage_source_url: only allowed when the derived cost_label is FREE`);
  }
}

/**
 * Returns an error suffix (the part after `<row>.base_url: `) for an invalid
 * `endpoints[].base_url`, or null when `value` is valid -- see
 * ../data/apis/README.md "endpoints[].base_url" (ND-16). Mirrors Python's
 * `check_endpoint_base_url` in data/apis/scripts/validate.py exactly.
 */
function checkEndpointBaseUrl(value: unknown): string | null {
  if (typeof value !== "string") return "expected a string (omit the key when unknown)";
  if (/\s/.test(value)) return "expected no query string, fragment, credentials or whitespace";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "expected an absolute https URL with a host";
  }
  if (url.protocol !== "https:" || url.hostname === "") {
    return "expected an absolute https URL with a host";
  }
  if (url.username !== "" || url.password !== "") {
    return "expected no query string, fragment, credentials or whitespace";
  }
  if (url.search !== "" || url.hash !== "") {
    return "expected no query string, fragment, credentials or whitespace";
  }
  if (value.endsWith("/")) {
    return 'expected no trailing slash (path carries the leading "/")';
  }
  if (value.includes("{") || value.includes("}")) {
    return 'expected no "{...}" placeholders';
  }
  return null;
}

/**
 * Validates `endpoints` and `endpoints_note` together: `null` means not
 * verified yet, `[]` means verified that there is no official self-serve API
 * surface to list -- and an empty list REQUIRES `endpoints_note` to say why,
 * so the distinction between the two nulls is never lost.
 */
function validateEndpoints(errors: string[], at: string, entry: Record<string, unknown>): void {
  const note = entry["endpoints_note"];
  if (note !== null && note !== undefined) {
    if (typeof note !== "string" || note.trim() === "") {
      errors.push(`${at}.endpoints_note: expected a non-empty string or null`);
    } else if (/[\r\n]/.test(note)) {
      errors.push(`${at}.endpoints_note: expected a single line (no line breaks)`);
    } else if (note.length > ENDPOINTS_NOTE_MAX) {
      errors.push(`${at}.endpoints_note: expected at most ${ENDPOINTS_NOTE_MAX} characters, got ${note.length}`);
    }
  }

  const value = entry["endpoints"];
  if (value === null || value === undefined) return;
  const field = `${at}.endpoints`;
  if (!Array.isArray(value)) {
    errors.push(`${field}: expected a list or null`);
    return;
  }
  if (value.length === 0) {
    if (typeof note !== "string" || note.trim() === "") {
      errors.push(
        `${field}: expected a non-empty endpoints_note when endpoints is [] -- ` +
          "say why there is no API surface to list",
      );
    }
    return;
  }
  if (value.length > ENDPOINTS_MAX) {
    errors.push(`${field}: expected at most ${ENDPOINTS_MAX} entries, got ${value.length}`);
  }
  const seen = new Set<string>();
  value.forEach((raw, index) => {
    const row = `${field}[${index}]`;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push(`${row}: expected a mapping`);
      return;
    }
    const item = raw as Record<string, unknown>;
    const known = new Set([
      "method",
      "path",
      "base_url",
      "summary",
      "returns",
      "docs_url",
      "product",
      "price_usd",
      "price_unit",
      "rate_limit",
      "kind",
    ]);
    for (const key of Object.keys(item)) {
      if (!known.has(key)) errors.push(`${row}.${key}: unknown field`);
    }
    // ---- product/price/rate_limit/kind (ND-20a) ------------------------------
    // Unlike every field below, an explicit null on one of these five is
    // rejected outright -- "unknown" means the key is omitted. base_url
    // (ND-16) follows its own rule set -- checkEndpointBaseUrl() below -- and
    // is not in this list.
    for (const key of ["product", "price_usd", "price_unit", "rate_limit", "kind"] as const) {
      if (key in item && item[key] === null) {
        errors.push(`${row}.${key}: explicit null not allowed -- omit the key when unknown`);
      }
    }
    const method = item["method"];
    if (typeof method !== "string" || !(HTTP_METHODS as readonly string[]).includes(method)) {
      errors.push(`${row}.method: must be one of ${HTTP_METHODS.join(", ")}`);
    }
    const p = item["path"];
    let pathKey = "";
    if (typeof p !== "string" || p.trim() === "") {
      errors.push(`${row}.path: expected a non-empty string starting with "/"`);
    } else if (!p.startsWith("/")) {
      errors.push(`${row}.path: expected a path starting with "/"`);
    } else if (/\s/.test(p)) {
      errors.push(`${row}.path: expected no whitespace`);
    } else {
      pathKey = p;
    }
    let baseValid = false;
    if ("base_url" in item) {
      const baseErr = checkEndpointBaseUrl(item["base_url"]);
      if (baseErr) {
        errors.push(`${row}.base_url: ${baseErr}`);
      } else {
        baseValid = true;
      }
    }
    if (typeof method === "string" && pathKey !== "") {
      // ND-16/ND-20a merge: a row's own (valid) base_url joins the key -- two
      // endpoints that share a method+path on DIFFERENT hosts
      // (api.search.tinyfish.ai's `POST /` vs api.fetch.tinyfish.ai's
      // `POST /`) are not duplicates. A row with no (valid) base_url keys the
      // same way it always did (METHOD path).
      const key = baseValid ? `${method} ${item["base_url"] as string}${pathKey}` : `${method} ${pathKey}`;
      if (seen.has(key)) {
        errors.push(`${row}: duplicate method+path ${JSON.stringify(`${method} ${pathKey}`)}`);
      } else {
        seen.add(key);
      }
    }
    const summary = item["summary"];
    if (summary !== null && summary !== undefined) {
      if (typeof summary !== "string" || summary.trim() === "") {
        errors.push(`${row}.summary: expected a non-empty string or null`);
      } else if (/[\r\n]/.test(summary)) {
        errors.push(`${row}.summary: expected a single line (no line breaks)`);
      } else if (summary.length > ENDPOINT_SUMMARY_MAX) {
        errors.push(`${row}.summary: expected at most ${ENDPOINT_SUMMARY_MAX} characters, got ${summary.length}`);
      }
    }
    const returns = item["returns"];
    if (returns !== null && returns !== undefined) {
      if (typeof returns !== "string" || returns.trim() === "") {
        errors.push(`${row}.returns: expected a non-empty string or null`);
      } else if (/[\r\n]/.test(returns)) {
        errors.push(`${row}.returns: expected a single line (no line breaks)`);
      } else if (returns.length > ENDPOINT_RETURNS_MAX) {
        errors.push(`${row}.returns: expected at most ${ENDPOINT_RETURNS_MAX} characters, got ${returns.length}`);
      }
    }
    const docsUrl = item["docs_url"];
    if (docsUrl !== null && docsUrl !== undefined && !(typeof docsUrl === "string" && isHttpUrl(docsUrl))) {
      errors.push(`${row}.docs_url: expected an http(s) URL or null`);
    }

    const product = item["product"];
    if (product !== undefined && product !== null) {
      if (typeof product !== "string" || product.trim() === "") {
        errors.push(`${row}.product: expected a non-empty string or omitted`);
      } else if (/[\r\n]/.test(product)) {
        errors.push(`${row}.product: expected a single line (no line breaks)`);
      } else if (product.length > ENDPOINT_PRODUCT_MAX) {
        errors.push(`${row}.product: expected at most ${ENDPOINT_PRODUCT_MAX} characters, got ${product.length}`);
      }
    }

    // ND-20a stricter rule ND-16 lacked: once base_url is set, path must be
    // relative (base_url carries the scheme+host, path carries the "/").
    const baseUrl = item["base_url"];
    if (baseUrl !== undefined && baseUrl !== null && typeof p === "string" && p.startsWith("http")) {
      errors.push(`${row}.path: must be relative (not starting with http) when base_url is set`);
    }

    const priceUsd = item["price_usd"];
    if (priceUsd !== undefined && priceUsd !== null) {
      if (typeof priceUsd !== "number" || !Number.isFinite(priceUsd) || priceUsd < 0) {
        errors.push(`${row}.price_usd: expected a non-negative number or omitted`);
      }
    }

    const priceUnit = item["price_unit"];
    if (priceUnit !== undefined && priceUnit !== null) {
      if (typeof priceUnit !== "string" || priceUnit.trim() === "") {
        errors.push(`${row}.price_unit: expected a non-empty string or omitted`);
      } else if (/[\r\n]/.test(priceUnit)) {
        errors.push(`${row}.price_unit: expected a single line (no line breaks)`);
      } else if (priceUnit.length > ENDPOINT_PRICE_UNIT_MAX) {
        errors.push(`${row}.price_unit: expected at most ${ENDPOINT_PRICE_UNIT_MAX} characters, got ${priceUnit.length}`);
      }
    }

    const hasPriceUsd = "price_usd" in item && item["price_usd"] !== null && item["price_usd"] !== undefined;
    const hasPriceUnit = "price_unit" in item && item["price_unit"] !== null && item["price_unit"] !== undefined;
    if (hasPriceUsd && !hasPriceUnit) {
      errors.push(`${row}.price_unit: required when price_usd is present`);
    }
    if (hasPriceUnit && !hasPriceUsd) {
      errors.push(`${row}.price_usd: required when price_unit is present`);
    }

    const rateLimit = item["rate_limit"];
    if (rateLimit !== undefined && rateLimit !== null) {
      if (typeof rateLimit !== "string" || rateLimit.trim() === "") {
        errors.push(`${row}.rate_limit: expected a non-empty string or omitted`);
      } else if (/[\r\n]/.test(rateLimit)) {
        errors.push(`${row}.rate_limit: expected a single line (no line breaks)`);
      } else if (rateLimit.length > ENDPOINT_RATE_LIMIT_MAX) {
        errors.push(`${row}.rate_limit: expected at most ${ENDPOINT_RATE_LIMIT_MAX} characters, got ${rateLimit.length}`);
      }
    }

    const kind = item["kind"];
    if (kind !== undefined && kind !== null) {
      if (typeof kind !== "string" || !(ENDPOINT_KINDS as readonly string[]).includes(kind)) {
        errors.push(`${row}.kind: expected one of ${ENDPOINT_KINDS.join(" | ")} or omitted`);
      }
    }
  });
}

const ALTERNATIVE_ROW_KEYS = ["vendor_id", "why", "access_gate"] as const;
const GATED_ACCESS_GATES = ["subscription_required", "contact_sales"] as const;

/**
 * Validates `alternatives` and `alternatives_note` together (ND-12).
 *
 * Required together with `pricing.api_access_gate` in {subscription_required,
 * contact_sales} -- that is the whole point: a row that forces a recurring fee
 * or a sales call must say where else to go. Forbidden otherwise, so the field
 * can never read as "checked" on a row nobody gated. `vendor_id` must resolve
 * to a real index entry (never invented), never the row's own id, and never
 * repeated within one list.
 */
function validateAlternatives(
  errors: string[],
  at: string,
  entry: Record<string, unknown>,
  knownVendorIds: ReadonlySet<string>,
  selfId: string | null,
): void {
  const pricing = entry["pricing"];
  const gate =
    pricing !== null && typeof pricing === "object" && !Array.isArray(pricing)
      ? (pricing as Record<string, unknown>)["api_access_gate"]
      : undefined;
  const gated = typeof gate === "string" && (GATED_ACCESS_GATES as readonly string[]).includes(gate);
  const alts = entry["alternatives"];
  const note = entry["alternatives_note"];

  if (gated) {
    if (!Array.isArray(alts)) {
      errors.push(
        `${at}.alternatives: required (a list) when pricing.api_access_gate is subscription_required or contact_sales`,
      );
    } else {
      const seen = new Set<string>();
      alts.forEach((raw, index) => {
        const row = `${at}.alternatives[${index}]`;
        if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
          errors.push(`${row}: expected a mapping`);
          return;
        }
        const item = raw as Record<string, unknown>;
        const known = new Set<string>(ALTERNATIVE_ROW_KEYS);
        for (const key of Object.keys(item)) {
          if (!known.has(key)) errors.push(`${row}.${key}: unknown field`);
        }
        const vid = item["vendor_id"];
        const validVid = typeof vid === "string" && vid.trim() !== "";
        if (!validVid) {
          errors.push(`${row}.vendor_id: expected a non-empty string`);
        } else if (vid === selfId) {
          errors.push(`${row}.vendor_id: must not equal this row's own id`);
        } else if (seen.has(vid)) {
          errors.push(`${row}.vendor_id: duplicate vendor_id ${JSON.stringify(vid)}`);
        } else if (!knownVendorIds.has(vid)) {
          errors.push(`${row}.vendor_id: unknown vendor ${JSON.stringify(vid)} -- not a shard id or apis.yaml name`);
        }
        if (validVid) seen.add(vid as string);

        const why = item["why"];
        if (typeof why !== "string" || why.trim() === "") {
          errors.push(`${row}.why: expected a non-empty string`);
        } else if (/[\r\n]/.test(why)) {
          errors.push(`${row}.why: expected a single line (no line breaks)`);
        } else if (why.length > ALTERNATIVES_WHY_MAX) {
          errors.push(`${row}.why: expected at most ${ALTERNATIVES_WHY_MAX} characters, got ${why.length}`);
        }

        const accessGate = item["access_gate"];
        if (typeof accessGate !== "string" || !(ALTERNATIVE_ACCESS_GATES as readonly string[]).includes(accessGate)) {
          errors.push(`${row}.access_gate: expected one of ${ALTERNATIVE_ACCESS_GATES.join(" | ")}`);
        }
      });
      if (alts.length === 0 && (typeof note !== "string" || note.trim() === "")) {
        errors.push(
          `${at}.alternatives: expected a non-empty alternatives_note when alternatives is [] -- say where else to go`,
        );
      }
    }
  } else if (alts !== null && alts !== undefined) {
    errors.push(
      `${at}.alternatives: must be absent or null unless pricing.api_access_gate is subscription_required or contact_sales`,
    );
  }

  if (note !== null && note !== undefined) {
    if (typeof note !== "string" || note.trim() === "") {
      errors.push(`${at}.alternatives_note: expected a non-empty string or null`);
    } else if (/[\r\n]/.test(note)) {
      errors.push(`${at}.alternatives_note: expected a single line (no line breaks)`);
    } else if (note.length > ALTERNATIVES_NOTE_MAX) {
      errors.push(`${at}.alternatives_note: expected at most ${ALTERNATIVES_NOTE_MAX} characters, got ${note.length}`);
    }
    if (!gated) {
      errors.push(
        `${at}.alternatives_note: must be absent or null unless pricing.api_access_gate is subscription_required or contact_sales`,
      );
    }
  }
}

/**
 * Validates a hand-filled `cost_badge`, if present: it must equal
 * `deriveCostBadge(pricing)` exactly. `cost_badge` is written by build.py and
 * never hand-filled, so this is the only check it gets -- absence is always
 * valid (old data, or a row build.py has not regenerated yet).
 */
function validateCostBadge(errors: string[], at: string, entry: Record<string, unknown>): void {
  if (!("cost_badge" in entry)) return;
  const expected = deriveCostBadge(entry["pricing"]);
  const got = entry["cost_badge"];
  if (got !== expected) {
    errors.push(
      `${at}.cost_badge: derived field; expected ${expected} from pricing.api_access_gate, got ${String(got)}` +
        " (do not hand-edit; run build)",
    );
  }
}

/**
 * Validates a `billing:` block. The rules all exist to stop an unverified
 * claim from reading like a verified one:
 *   - `model` must be one of BILLING_MODELS, or null for "nobody checked".
 *   - a model naming a free tier must say what the free tier IS.
 *   - `verified_date` without `verified_url` is unverifiable, and vice versa.
 */
function validateBilling(errors: string[], at: string, value: unknown): void {
  if (value === null || value === undefined) return;
  const field = `${at}.billing`;
  if (typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${field}: expected a mapping or null`);
    return;
  }
  const raw = value as Record<string, unknown>;
  const known = new Set([
    "model",
    "free_tier_note",
    "verified_url",
    "verified_date",
    "free_tier_covers_api",
  ]);
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) errors.push(`${field}.${key}: unknown field`);
  }
  if (!("model" in raw)) {
    errors.push(`${field}.model: missing (use null if nobody checked)`);
  }
  const model = raw["model"];
  if (model !== null && model !== undefined) {
    if (typeof model !== "string" || !(BILLING_MODELS as readonly string[]).includes(model)) {
      errors.push(`${field}.model: expected one of ${BILLING_MODELS.join(" | ")} or null`);
    } else if (model.startsWith("free_tier") && typeof raw["free_tier_note"] !== "string") {
      errors.push(
        `${field}.free_tier_note: required when model is ${model} -- say what the free tier actually is`,
      );
    }
  }
  requireStringOrNull(errors, field, "free_tier_note", raw["free_tier_note"]);

  const verifiedUrl = raw["verified_url"];
  if (
    verifiedUrl !== null &&
    verifiedUrl !== undefined &&
    !(typeof verifiedUrl === "string" && isHttpUrl(verifiedUrl))
  ) {
    errors.push(`${field}.verified_url: expected an http(s) URL or null`);
  }
  const date = raw["verified_date"];
  if (date !== null && date !== undefined) {
    if (typeof date !== "string" || !DATE_RE.test(date) || Number.isNaN(Date.parse(date))) {
      errors.push(`${field}.verified_date: expected an ISO date (YYYY-MM-DD) or null`);
    } else if (typeof raw["verified_url"] !== "string") {
      errors.push(`${field}.verified_url: required when verified_date is set (verified where?)`);
    }
  } else if (typeof raw["verified_url"] === "string") {
    errors.push(`${field}.verified_date: required when verified_url is set (verified when?)`);
  }
  const covers = raw["free_tier_covers_api"];
  if (covers !== null && covers !== undefined && typeof covers !== "boolean") {
    errors.push(`${field}.free_tier_covers_api: expected a boolean or null`);
  }
}

/**
 * Validates `aggregators:`. The load-bearing rule is the last one: a price with
 * no `price_verified_url` is exactly the invented number this repo refuses to
 * ship, so it is rejected rather than quietly nulled.
 */
function validateAggregators(errors: string[], at: string, value: unknown): void {
  if (value === null || value === undefined) return;
  const field = `${at}.aggregators`;
  if (!Array.isArray(value)) {
    errors.push(`${field}: expected a list or null`);
    return;
  }
  const seen = new Set<string>();
  value.forEach((raw, index) => {
    const row = `${field}[${index}]`;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push(`${row}: expected a mapping`);
      return;
    }
    const item = raw as Record<string, unknown>;
    const known = new Set([
      "name",
      "carries",
      "per_call_price",
      "price_verified_url",
      "price_note",
    ]);
    for (const key of Object.keys(item)) {
      if (!known.has(key)) errors.push(`${row}.${key}: unknown field`);
    }
    const name = item["name"];
    if (typeof name !== "string" || !(AGGREGATOR_NAMES as readonly string[]).includes(name)) {
      errors.push(`${row}.name: expected one of ${AGGREGATOR_NAMES.join(" | ")}`);
    } else if (seen.has(name)) {
      errors.push(`${row}.name: duplicate aggregator ${JSON.stringify(name)}`);
    } else {
      seen.add(name);
    }
    if (typeof item["carries"] !== "boolean") {
      errors.push(`${row}.carries: expected a boolean`);
    }
    const price = item["per_call_price"];
    if (price !== null && price !== undefined) {
      if (typeof price !== "number" || !Number.isFinite(price) || price < 0) {
        errors.push(`${row}.per_call_price: expected a non-negative number or null`);
      }
      if (item["carries"] === false) {
        errors.push(`${row}.per_call_price: must be null when carries is false`);
      }
      if (typeof item["price_verified_url"] !== "string") {
        errors.push(
          `${row}.price_verified_url: required when per_call_price is set -- never ship a price with no source`,
        );
      }
    }
    const url = item["price_verified_url"];
    if (url !== null && url !== undefined && !(typeof url === "string" && isHttpUrl(url))) {
      errors.push(`${row}.price_verified_url: expected an http(s) URL or null`);
    }
    requireStringOrNull(errors, row, "price_note", item["price_note"]);
  });
}

/** Validates the discover-on-miss provenance fields. */
function validateDiscovery(errors: string[], at: string, entry: Record<string, unknown>): void {
  const status = entry["status"];
  if (status !== null && status !== undefined) {
    if (typeof status !== "string" || !(ENTRY_STATUSES as readonly string[]).includes(status)) {
      errors.push(`${at}.status: expected one of ${ENTRY_STATUSES.join(" | ")} or null`);
    }
  }
  const sources = entry["source_urls"];
  if (sources !== null && sources !== undefined) {
    if (!Array.isArray(sources) || sources.some((item) => typeof item !== "string" || !isHttpUrl(item))) {
      errors.push(`${at}.source_urls: expected a list of http(s) URLs or null`);
    }
  }
  for (const field of ["discovered_date", "promoted_date"] as const) {
    const date = entry[field];
    if (date !== null && date !== undefined) {
      if (typeof date !== "string" || !DATE_RE.test(date) || Number.isNaN(Date.parse(date))) {
        errors.push(`${at}.${field}: expected an ISO date (YYYY-MM-DD) or null`);
      }
    }
  }
  requireStringOrNull(errors, at, "promoted_by", entry["promoted_by"]);
  // A row cannot claim promotion without saying what promoted it: promotion is
  // only ever earned by a 2xx row in the ledger.
  if (typeof entry["promoted_date"] === "string" && typeof entry["promoted_by"] !== "string") {
    errors.push(`${at}.promoted_by: required when promoted_date is set (promoted by what?)`);
  }
}

/**
 * Validates the optional catalog-scope fields. `visibility: hidden` is
 * deliberately NOT required to carry a `visibility_note` -- the note is
 * encouraged (and every row this task sets hidden has one), but the schema
 * does not enforce it.
 */
function validateCollectionFields(errors: string[], at: string, entry: Record<string, unknown>): void {
  const scope = entry["collection_scope"];
  if (scope !== null && scope !== undefined) {
    if (typeof scope !== "string" || !(COLLECTION_SCOPES as readonly string[]).includes(scope)) {
      errors.push(`${at}.collection_scope: must be one of ${COLLECTION_SCOPES.join(", ")}`);
    }
  }
  const visibility = entry["visibility"];
  if (visibility !== null && visibility !== undefined) {
    if (typeof visibility !== "string" || !(VISIBILITIES as readonly string[]).includes(visibility)) {
      errors.push(`${at}.visibility: must be one of ${VISIBILITIES.join(", ")}`);
    }
  }
  const note = entry["visibility_note"];
  if (note !== null && note !== undefined) {
    if (typeof note !== "string" || note.trim() === "") {
      errors.push(`${at}.visibility_note: expected a non-empty string or null`);
    } else if (/[\r\n]/.test(note)) {
      errors.push(`${at}.visibility_note: expected a single line (no line breaks)`);
    } else if (note.length > VISIBILITY_NOTE_MAX) {
      errors.push(
        `${at}.visibility_note: expected at most ${VISIBILITY_NOTE_MAX} characters, got ${note.length}`,
      );
    }
  }
}

/**
 * Copies billing, aggregator carriage, and discovery provenance onto a
 * validated entry, normalising "absent" (undefined) and "unknown" (null) the
 * same way the auth fields do.
 */
function optionalIndexFields(entry: Record<string, unknown>): Partial<ApiEntry> {
  const out: Record<string, unknown> = {};
  if ("billing" in entry) {
    const raw = entry["billing"];
    out["billing"] =
      raw === null || typeof raw !== "object" || Array.isArray(raw)
        ? null
        : billingFacts(raw as Record<string, unknown>);
  }
  if ("aggregators" in entry) {
    const raw = entry["aggregators"];
    out["aggregators"] = Array.isArray(raw)
      ? raw.map((item) => carriage(item as Record<string, unknown>))
      : null;
  }
  if ("offering" in entry) {
    const raw = entry["offering"];
    out["offering"] =
      raw === null || typeof raw !== "object" || Array.isArray(raw)
        ? null
        : vendorOffering(raw as Record<string, unknown>);
  }
  if ("usage_api" in entry) {
    const raw = entry["usage_api"];
    out["usage_api"] =
      raw === null || typeof raw !== "object" || Array.isArray(raw)
        ? null
        : usageApiFacts(raw as Record<string, unknown>);
  }
  if ("status" in entry) {
    out["status"] = typeof entry["status"] === "string" ? entry["status"] : null;
  }
  if ("source_urls" in entry) {
    out["source_urls"] = Array.isArray(entry["source_urls"]) ? entry["source_urls"] : null;
  }
  for (const field of ["discovered_date", "promoted_date", "promoted_by"] as const) {
    if (field in entry) out[field] = typeof entry[field] === "string" ? entry[field] : null;
  }
  return out as Partial<ApiEntry>;
}

/** Copies the optional catalog-scope fields, "absent" vs. "explicitly null" preserved. */
function optionalCollectionFields(entry: Record<string, unknown>): Partial<ApiEntry> {
  const out: Record<string, unknown> = {};
  if ("collection_scope" in entry) {
    out["collection_scope"] = typeof entry["collection_scope"] === "string" ? entry["collection_scope"] : null;
  }
  if ("visibility" in entry) {
    out["visibility"] = typeof entry["visibility"] === "string" ? entry["visibility"] : null;
  }
  if ("visibility_note" in entry) {
    out["visibility_note"] = typeof entry["visibility_note"] === "string" ? entry["visibility_note"] : null;
  }
  return out as Partial<ApiEntry>;
}

function billingFacts(raw: Record<string, unknown>): BillingFacts {
  const text = (field: string): string | null =>
    typeof raw[field] === "string" ? (raw[field] as string) : null;
  const flag = (field: string): boolean | null =>
    typeof raw[field] === "boolean" ? (raw[field] as boolean) : null;
  return {
    model: (text("model") as BillingModel | null) ?? null,
    free_tier_note: text("free_tier_note"),
    verified_url: text("verified_url"),
    verified_date: text("verified_date"),
    free_tier_covers_api: flag("free_tier_covers_api"),
  };
}

/**
 * Normalises an `offering:` block: every unknown becomes an explicit null, so a
 * consumer never has to tell `undefined` from "the vendor does not say".
 * Only reached for a block the validator already accepted.
 */
function vendorOffering(raw: Record<string, unknown>): VendorOffering {
  const text = (field: string): string | null =>
    typeof raw[field] === "string" ? (raw[field] as string) : null;
  const count = (field: string): number | null =>
    typeof raw[field] === "number" ? (raw[field] as number) : null;
  const flag = (source: Record<string, unknown>, field: string): boolean | null =>
    typeof source[field] === "boolean" ? (source[field] as boolean) : null;
  const str = (source: Record<string, unknown>, field: string): string | null =>
    typeof source[field] === "string" ? (source[field] as string) : null;

  const freeRaw = raw["free_tier"];
  const freeTier: OfferingFreeTier | null =
    freeRaw === null || freeRaw === undefined || typeof freeRaw !== "object" || Array.isArray(freeRaw)
      ? null
      : {
          available: flag(freeRaw as Record<string, unknown>, "available"),
          what: str(freeRaw as Record<string, unknown>, "what"),
          limits: str(freeRaw as Record<string, unknown>, "limits"),
          requires_key: flag(freeRaw as Record<string, unknown>, "requires_key"),
          requires_account: flag(freeRaw as Record<string, unknown>, "requires_account"),
        };

  const connectRaw = raw["connect"];
  const connect: OfferingConnect | null =
    connectRaw === null ||
    connectRaw === undefined ||
    typeof connectRaw !== "object" ||
    Array.isArray(connectRaw)
      ? null
      : {
          base_url: str(connectRaw as Record<string, unknown>, "base_url"),
          auth: str(connectRaw as Record<string, unknown>, "auth") as ConnectAuthKind | null,
          auth_header: str(connectRaw as Record<string, unknown>, "auth_header"),
          auth_format: str(connectRaw as Record<string, unknown>, "auth_format"),
        };

  const highlightsRaw = raw["highlights"];
  const highlights: OfferingHighlight[] | null = Array.isArray(highlightsRaw)
    ? highlightsRaw.map((item) => {
        const row = item as Record<string, unknown>;
        return {
          id: String(row["id"]),
          kind: row["kind"] as HighlightKind,
          free: flag(row, "free"),
          note: str(row, "note"),
          url: str(row, "url"),
        };
      })
    : null;

  return {
    summary: text("summary"),
    categories: Array.isArray(raw["categories"]) ? (raw["categories"] as ServiceCategory[]) : null,
    endpoint_count: count("endpoint_count"),
    model_count: count("model_count"),
    count_note: text("count_note"),
    free_tier: freeTier,
    connect,
    catalog_url: text("catalog_url"),
    verified_url: text("verified_url"),
    verified_date: text("verified_date"),
    source_urls: Array.isArray(raw["source_urls"]) ? (raw["source_urls"] as string[]) : null,
    highlights,
  };
}

/**
 * Normalises a `usage_api:` block: every unknown becomes an explicit null.
 * Only reached for a block the validator already accepted, so `checked_date`
 * is always a real date string here.
 */
function usageApiFacts(raw: Record<string, unknown>): UsageApiFacts {
  const text = (field: string): string | null =>
    typeof raw[field] === "string" ? (raw[field] as string) : null;
  return {
    available: typeof raw["available"] === "boolean" ? (raw["available"] as boolean) : null,
    method: typeof raw["method"] === "string" ? (raw["method"] as UsageApiMethod) : null,
    path: text("path"),
    docs_url: text("docs_url"),
    limits: text("limits"),
    notes: text("notes"),
    checked_date: typeof raw["checked_date"] === "string" ? (raw["checked_date"] as string) : "",
  };
}

function carriage(raw: Record<string, unknown>): AggregatorCarriage {
  return {
    name: raw["name"] as AggregatorName,
    carries: raw["carries"] === true,
    per_call_price: typeof raw["per_call_price"] === "number" ? raw["per_call_price"] : null,
    price_verified_url:
      typeof raw["price_verified_url"] === "string" ? (raw["price_verified_url"] as string) : null,
    price_note: typeof raw["price_note"] === "string" ? (raw["price_note"] as string) : null,
  };
}

/**
 * Copies the five structured core fields (ND-8) onto a validated entry,
 * omitting the ones the row never mentioned -- same "absent vs. unknown" rule
 * `optionalIndexFields` follows. Only reached for a row the validator (or
 * `shardEntry`) already accepted.
 */
function optionalStructuredFields(entry: Record<string, unknown>): Partial<ApiEntry> {
  const out: Record<string, unknown> = {};
  if ("official_docs_url" in entry) {
    out["official_docs_url"] = typeof entry["official_docs_url"] === "string" ? entry["official_docs_url"] : null;
  }
  if ("auth" in entry) {
    const raw = entry["auth"];
    out["auth"] =
      raw === null || typeof raw !== "object" || Array.isArray(raw)
        ? null
        : apiAuth(raw as Record<string, unknown>);
  }
  if ("pricing" in entry) {
    const raw = entry["pricing"];
    out["pricing"] =
      raw === null || typeof raw !== "object" || Array.isArray(raw)
        ? null
        : apiPricing(raw as Record<string, unknown>);
  }
  if ("endpoints" in entry) {
    const raw = entry["endpoints"];
    out["endpoints"] = Array.isArray(raw)
      ? raw.map((item) => apiEndpoint(item as Record<string, unknown>))
      : null;
  }
  if ("endpoints_note" in entry) {
    out["endpoints_note"] = typeof entry["endpoints_note"] === "string" ? entry["endpoints_note"] : null;
  }
  if ("alternatives" in entry) {
    const raw = entry["alternatives"];
    out["alternatives"] = Array.isArray(raw) ? raw.map((item) => apiAlternative(item as Record<string, unknown>)) : null;
  }
  if ("alternatives_note" in entry) {
    out["alternatives_note"] = typeof entry["alternatives_note"] === "string" ? entry["alternatives_note"] : null;
  }
  if ("cost_badge" in entry) {
    const raw = entry["cost_badge"];
    out["cost_badge"] =
      typeof raw === "string" && (COST_BADGES as readonly string[]).includes(raw) ? (raw as CostBadge) : null;
  }
  // ND-20a: optional, never null-when-unknown -- only copied when the
  // validator already accepted a non-null value (see validatePurposeUseWhen).
  if ("purpose" in entry && typeof entry["purpose"] === "string") {
    out["purpose"] = entry["purpose"];
  }
  if ("use_when" in entry && Array.isArray(entry["use_when"])) {
    out["use_when"] = entry["use_when"] as string[];
  }
  return out as Partial<ApiEntry>;
}

function apiAuth(raw: Record<string, unknown>): ApiAuth {
  return {
    type: raw["type"] as AuthType,
    header: typeof raw["header"] === "string" ? (raw["header"] as string) : null,
    format: typeof raw["format"] === "string" ? (raw["format"] as string) : null,
    docs_url: typeof raw["docs_url"] === "string" ? (raw["docs_url"] as string) : null,
  };
}

function apiPricing(raw: Record<string, unknown>): ApiPricing {
  return {
    model: typeof raw["model"] === "string" ? (raw["model"] as PricingModel) : null,
    free_tier: typeof raw["free_tier"] === "boolean" ? (raw["free_tier"] as boolean) : null,
    starting_price_usd: typeof raw["starting_price_usd"] === "number" ? (raw["starting_price_usd"] as number) : null,
    unit: typeof raw["unit"] === "string" ? (raw["unit"] as string) : null,
    pricing_url: typeof raw["pricing_url"] === "string" ? (raw["pricing_url"] as string) : null,
    notes: typeof raw["notes"] === "string" ? (raw["notes"] as string) : null,
    api_access_gate: typeof raw["api_access_gate"] === "string" ? (raw["api_access_gate"] as ApiAccessGate) : null,
    min_monthly_usd: typeof raw["min_monthly_usd"] === "number" ? (raw["min_monthly_usd"] as number) : null,
    min_prepay_usd: typeof raw["min_prepay_usd"] === "number" ? (raw["min_prepay_usd"] as number) : null,
    gate_source_url: typeof raw["gate_source_url"] === "string" ? (raw["gate_source_url"] as string) : null,
    free_usage_source_url:
      typeof raw["free_usage_source_url"] === "string" ? (raw["free_usage_source_url"] as string) : null,
    cost_label:
      typeof raw["cost_label"] === "string" && (COST_LABELS as readonly string[]).includes(raw["cost_label"])
        ? (raw["cost_label"] as CostLabel)
        : null,
  };
}

function apiEndpoint(raw: Record<string, unknown>): ApiEndpoint {
  const endpoint: ApiEndpoint = {
    method: raw["method"] as HttpMethod,
    path: String(raw["path"]),
    summary: typeof raw["summary"] === "string" ? (raw["summary"] as string) : null,
    returns: typeof raw["returns"] === "string" ? (raw["returns"] as string) : null,
    docs_url: typeof raw["docs_url"] === "string" ? (raw["docs_url"] as string) : null,
  };
  // ND-16/ND-20a: all six optional, never null-when-unknown -- only copied
  // when the validator already accepted a non-null value (see
  // validateEndpoints).
  if (typeof raw["base_url"] === "string") endpoint.base_url = raw["base_url"];
  if (typeof raw["product"] === "string") endpoint.product = raw["product"];
  if (typeof raw["price_usd"] === "number") endpoint.price_usd = raw["price_usd"];
  if (typeof raw["price_unit"] === "string") endpoint.price_unit = raw["price_unit"];
  if (typeof raw["rate_limit"] === "string") endpoint.rate_limit = raw["rate_limit"];
  if (typeof raw["kind"] === "string" && (ENDPOINT_KINDS as readonly string[]).includes(raw["kind"])) {
    endpoint.kind = raw["kind"] as EndpointKind;
  }
  return endpoint;
}

function apiAlternative(raw: Record<string, unknown>): ApiAlternative {
  return {
    vendor_id: String(raw["vendor_id"]),
    why: String(raw["why"]),
    access_gate: raw["access_gate"] as ApiAlternative["access_gate"],
  };
}

/**
 * Copies the optional auth fields onto a validated entry, omitting the ones the
 * file never mentioned (so `undefined` = absent, `null` = explicitly unknown).
 */
function optionalAuthFields(entry: Record<string, unknown>): Partial<ApiEntry> {
  const out: Record<string, unknown> = {};
  for (const field of ["auth_header", "auth_format", ...URL_FIELDS] as const) {
    if (field in entry) out[field] = typeof entry[field] === "string" ? entry[field] : null;
  }
  for (const field of FLAG_FIELDS) {
    if (field in entry) out[field] = typeof entry[field] === "boolean" ? entry[field] : null;
  }
  if ("auth_headers" in entry) {
    out["auth_headers"] = Array.isArray(entry["auth_headers"])
      ? (entry["auth_headers"] as Record<string, unknown>[]).map((item) => ({
          header: String(item["header"]),
          format: typeof item["format"] === "string" ? (item["format"] as string) : null,
          note: typeof item["note"] === "string" ? (item["note"] as string) : null,
          secret: item["secret"] === false ? false : true,
        }))
      : null;
  }
  if ("human_steps" in entry) {
    out["human_steps"] = Array.isArray(entry["human_steps"]) ? entry["human_steps"] : null;
  }
  return out as Partial<ApiEntry>;
}

// --- the merged index: apis.yaml + the generated data/apis/*.yaml shards ----

export type IndexOrigin = "apis.yaml" | "user" | "shard";

/** An index row plus where it came from. Agents are told the difference. */
export interface IndexEntry extends ApiEntry {
  origin: IndexOrigin;
  /** Absolute path of the file this row was read from. */
  origin_file: string;
  /** Shard category (`people-company-data`), when `origin` is "shard". */
  category?: string;
  /**
   * The shard's `provider_url` (the vendor's homepage). Kept because `url`
   * prefers the docs URL, and because both hosts are used to recognise a vendor
   * that `apis.yaml` already covers.
   */
  vendor_url?: string | null;
  /**
   * Where `aggregators` came from when the row did not declare it: the shard
   * row for the same vendor that this row displaced in the merge.
   */
  aggregators_source?: string;
  /** `deriveCostBadge(pricing)`, computed here -- never read off the row. */
  costBadge?: CostBadge;
}

export interface ApiIndex {
  entries: IndexEntry[];
  /** Files actually read, apis.yaml first. */
  files: string[];
  errors: string[];
  counts: {
    apis_yaml: number;
    /** Rows from the local user index written by `propose_entry`. */
    user_index: number;
    shards: number;
    /** Shard rows dropped because a hand-written row already covers that vendor. */
    merged_duplicates: number;
    total: number;
  };
}

/** Suffixes where the registrable name is the third label from the right. */
const TWO_PART_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "gov.uk",
  "ac.uk",
  "com.au",
  "com.br",
  "com.cn",
  "com.mx",
  "com.tr",
  "co.jp",
  "co.kr",
  "co.in",
  "co.nz",
  "co.za",
]);

/**
 * `www.apollo.io` and `api.apollo.io` reduce to `apollo.io`, so a hand-written
 * apis.yaml row and a generated shard row for the same vendor can be recognised
 * as the same vendor. Returns "" for anything that is not a dotted hostname
 * (an IP literal, a single label) rather than guessing.
 */
export function registrableDomain(input: string): string {
  let host = input.trim().toLowerCase();
  if (host === "") return "";
  if (host.includes("://")) {
    try {
      host = new URL(host).hostname;
    } catch {
      return "";
    }
  }
  host = host.replace(/\/.*$/, "").replace(/:\d+$/, "").replace(/^\.+|\.+$/g, "");
  if (/^[\d.]+$/.test(host) || host.includes(":")) return "";
  const labels = host.split(".").filter((label) => label !== "");
  if (labels.length < 2) return "";
  const lastTwo = labels.slice(-2).join(".");
  if (labels.length >= 3 && TWO_PART_SUFFIXES.has(lastTwo)) return labels.slice(-3).join(".");
  return lastTwo;
}

/** The generated provider shards shipped inside the package. */
export function packagedShardDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.join(here, "..", "data", "apis");
}

/**
 * Which shard directories `find_api` reads, in precedence order: a
 * `SKELETONKEY_API_SHARDS` override (path-separator list, or the literal `none`
 * to switch shards off), else a user-maintained `apis.d/` in SKELETONKEY_HOME,
 * then the shards shipped with the package.
 */
export function resolveShardDirs(home = skeletonKeyHome()): string[] {
  const override = process.env.SKELETONKEY_API_SHARDS;
  if (override !== undefined && override.trim() !== "") {
    if (override.trim().toLowerCase() === "none") return [];
    return override
      .split(path.delimiter)
      .map((part) => part.trim())
      .filter((part) => part !== "")
      .map((part) => path.resolve(part));
  }
  const dirs: string[] = [];
  const local = path.join(home, "apis.d");
  if (fs.existsSync(local)) dirs.push(local);
  const packaged = packagedShardDir();
  if (fs.existsSync(packaged)) dirs.push(packaged);
  return dirs;
}

function shardDate(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "string" && DATE_RE.test(value.trim())) return value.trim();
  return null;
}

function shardUrl(value: unknown): string | null {
  return typeof value === "string" && isHttpUrl(value) ? value : null;
}

/**
 * Converts one row of a generated shard into an index entry.
 *
 * The shards are a different shape (`id`, `capability`, `provider_url`,
 * `auth_type`, string tri-states) and a different provenance: machine-generated
 * from three aggregator catalogs, with prices and free tiers deliberately null.
 * Nothing is invented here -- "unknown" becomes `null`, and no auth header is
 * synthesised from `auth_type` because `api_key` does not say *which* header.
 */
/** A shard row's optional `access_modes`, or null when it has none worth keeping. */
function shardAccessModes(raw: unknown): AccessMode[] | null {
  if (!Array.isArray(raw)) return null;
  const modes = raw.filter(
    (item): item is AccessMode =>
      typeof item === "string" && (ACCESS_MODES as readonly string[]).includes(item),
  );
  return modes.length === 0 ? null : modes;
}

function shardEntry(
  raw: unknown,
  file: string,
  knownVendorIds: ReadonlySet<string>,
): { entry?: IndexEntry; error?: string } {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { error: `${file}: expected a mapping in apis[]` };
  }
  const row = raw as Record<string, unknown>;
  const id = typeof row["id"] === "string" ? row["id"].trim() : "";
  if (id === "") return { error: `${file}: an apis[] row has no id` };

  const displayName = typeof row["name"] === "string" ? row["name"].trim() : "";
  const capability = typeof row["capability"] === "string" ? row["capability"].trim() : "";
  const category = typeof row["category"] === "string" ? row["category"].trim() : "";
  const mode = typeof row["access_mode"] === "string" ? row["access_mode"] : "";
  const automatable = typeof row["signup_automatable"] === "string" ? row["signup_automatable"] : "";
  const authType = typeof row["auth_type"] === "string" ? row["auth_type"] : "";

  const capabilities = [displayName, category.replace(/[-_]+/g, " "), capability].filter(
    (text) => text !== "",
  );

  // Carriage comes straight out of the catalog scrape: `seen_in` is the list of
  // aggregator catalogs this provider was found in, so a name missing from it is
  // a verified negative as of the shard's checked_date -- not an unknown. No
  // price is carried: the shards deliberately record none, and the aggregators'
  // own resale prices have to be read off their own catalogs (see
  // `price_verified_url`).
  const seenIn = Array.isArray(row["seen_in"])
    ? (row["seen_in"] as unknown[]).filter((item): item is string => typeof item === "string")
    : [];
  // ...unless the row is vendor-direct: its facts came off the vendor's own
  // pages, so no aggregator catalog was searched and `carries: false` would be
  // a negative nobody established. Null is the honest answer there.
  const vendorDirect =
    seenIn.includes(VENDOR_DIRECT_SOURCE) && !AGGREGATOR_NAMES.some((name) => seenIn.includes(name));
  const aggregators: AggregatorCarriage[] | null = vendorDirect
    ? null
    : AGGREGATOR_NAMES.map((name) => ({
        name,
        carries: seenIn.includes(name),
        per_call_price: null,
        price_verified_url: null,
        price_note: seenIn.includes(name)
          ? `Carriage from the generated index (seen_in). ${name} publishes its own resale price; ` +
            "nobody has read it, so per_call_price is null (unknown, not free)."
          : null,
      }));

  // The only thing auth_type is allowed to produce is a warning for a human:
  // an OAuth vendor may have no static header for the proxy to inject at all.
  // `offering` is the one nested block a shard row may carry. A malformed one is
  // reported and dropped rather than thrown: one bad shard row must not take
  // `find_api` down (readShardFile's contract everywhere else too).
  const offeringErrors: string[] = [];
  validateOffering(offeringErrors, `${file}(${id})`, row["offering"]);
  const offeringRaw = row["offering"];
  const offering =
    offeringErrors.length === 0 &&
    offeringRaw !== null &&
    offeringRaw !== undefined &&
    typeof offeringRaw === "object" &&
    !Array.isArray(offeringRaw)
      ? vendorOffering(offeringRaw as Record<string, unknown>)
      : null;

  const usageApiErrors: string[] = [];
  validateUsageApi(usageApiErrors, `${file}(${id})`, row["usage_api"]);
  const usageApiRaw = row["usage_api"];
  const usageApi =
    usageApiErrors.length === 0 &&
    usageApiRaw !== null &&
    usageApiRaw !== undefined &&
    typeof usageApiRaw === "object" &&
    !Array.isArray(usageApiRaw)
      ? usageApiFacts(usageApiRaw as Record<string, unknown>)
      : null;
  // The five ND-8 structured fields are, like `offering`, optional on a shard
  // row. A malformed one is reported and dropped, never thrown -- same
  // contract as `offering` above.
  const structuredErrors: string[] = [];
  validateStructuredFields(structuredErrors, `${file}(${id})`, row, knownVendorIds, id);
  const structured = structuredErrors.length === 0 ? optionalStructuredFields(row) : {};
  const allErrors = [...offeringErrors, ...usageApiErrors, ...structuredErrors];

  const humanSteps =
    authType === "oauth"
      ? [
          `The index records OAuth for ${displayName === "" ? id : displayName}, not a static ` +
            "API key: complete the OAuth consent yourself and check whether a long-lived token " +
            "exists that the proxy could inject.",
        ]
      : [];

  return {
    ...(allErrors.length === 0 ? {} : { error: allErrors.join("; ") }),
    entry: {
      name: id,
      url: shardUrl(row["docs_url"]) ?? shardUrl(row["provider_url"]),
      access_mode: (ACCESS_MODES as readonly string[]).includes(mode) ? (mode as AccessMode) : null,
      access_modes: shardAccessModes(row["access_modes"]),
      min_topup: typeof row["min_topup"] === "number" ? row["min_topup"] : null,
      billing_unit: typeof row["billing_unit"] === "string" ? row["billing_unit"] : null,
      signup_automatable: automatable === "yes" ? true : automatable === "no" ? false : null,
      tos_notes: typeof row["tos_notes"] === "string" ? row["tos_notes"] : null,
      source: shardUrl(row["source_url"]),
      checked_date: shardDate(row["checked_date"]),
      ...(capabilities.length > 0 ? { capabilities } : {}),
      // No `domain`: the shards record the vendor's homepage and docs host, not
      // the API host a key would be registered for. Guessing one would send a
      // key to the wrong place.
      auth_header: null,
      auth_format: null,
      // `auth_type: none` on a shard row is the vendor documenting no
      // credential, which is exactly what auth_required: false records.
      // `api_key`/`oauth` mean one is required even though the shard never says
      // which header carries it; anything else stays "nobody checked".
      auth_required: authType === "none" ? false : authType === "api_key" || authType === "oauth" ? true : null,
      base_url: null,
      signup_url: null,
      key_page_url: null,
      email_only_signup: null,
      requires_card: null,
      requires_phone: null,
      requires_work_email: null,
      human_steps: humanSteps,
      // The shards record `free_tier: null` on every row by design, so there is
      // no verified billing model to report -- only the carriage above.
      billing: null,
      aggregators,
      offering,
      usage_api: usageApi,
      ...structured,
      vendor_url: shardUrl(row["provider_url"]),
      origin: "shard",
      origin_file: file,
      ...(category === "" ? {} : { category }),
      ...(typeof row["collection_scope"] === "string" &&
      (COLLECTION_SCOPES as readonly string[]).includes(row["collection_scope"])
        ? { collection_scope: row["collection_scope"] as CollectionScope }
        : {}),
      ...(typeof row["visibility"] === "string" && (VISIBILITIES as readonly string[]).includes(row["visibility"])
        ? { visibility: row["visibility"] as Visibility }
        : {}),
      ...(typeof row["visibility_note"] === "string" ? { visibility_note: row["visibility_note"] } : {}),
    },
  };
}

/**
 * Reads one generated shard file. Never throws: bad files become errors.
 *
 * `knownVendorIds` defaults to `collectKnownVendorIds()` (every shard id plus
 * every apis.yaml name, scanned fresh) when not given -- callers reading many
 * shards in one pass (buildApiIndex) compute it once and pass it down instead.
 */
export function readShardFile(
  file: string,
  knownVendorIds?: ReadonlySet<string>,
): { entries: IndexEntry[]; errors: string[] } {
  let parsed: unknown;
  try {
    parsed = YAML.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { entries: [], errors: [`${file}: invalid YAML -- ${message}`] };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { entries: [], errors: [`${file}: expected a mapping with an apis: list`] };
  }
  const list = (parsed as Record<string, unknown>)["apis"];
  if (!Array.isArray(list)) {
    return { entries: [], errors: [`${file}: expected an apis: list`] };
  }
  // Scoped to this file's own directory by default (mirroring
  // collect_known_vendor_ids(root) in validate.py), so a sibling row in the
  // SAME shard directory resolves without the caller having to compute a
  // broader set first. Production callers reading many directories at once
  // (buildApiIndex) pass their own precomputed set instead.
  const ids = knownVendorIds ?? collectKnownVendorIds({ shardDirs: [path.dirname(file)] });
  const entries: IndexEntry[] = [];
  const errors: string[] = [];
  for (const raw of list) {
    const { entry, error } = shardEntry(raw, file, ids);
    if (entry !== undefined) entries.push(entry);
    if (error !== undefined) errors.push(error);
  }
  return { entries, errors };
}

/** Every `*.yaml` in a shard directory, sorted so the merge is deterministic. */
export function shardFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.endsWith(".yaml") || name.endsWith(".yml"))
    .sort()
    .map((name) => path.join(dir, name));
}

/**
 * Every id an `alternatives[].vendor_id` may reference: every shard row's
 * `id` under `shardDirs`, plus every entry `name` in `apisFile`. Both default
 * to the packaged locations (resolveApisPath / resolveShardDirs).
 *
 * Best-effort: a missing or malformed file contributes no ids rather than
 * throwing -- it is reported as an error elsewhere in the normal validation
 * path, and a vendor_id that happens to reference something inside it would
 * then correctly fail as "unknown vendor".
 */
export function collectKnownVendorIds(options: { apisFile?: string; shardDirs?: string[] } = {}): Set<string> {
  const ids = new Set<string>();
  const apisFile = options.apisFile ?? resolveApisPath();
  if (fs.existsSync(apisFile)) {
    try {
      const parsed = YAML.parse(fs.readFileSync(apisFile, "utf8"));
      const entries =
        parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>)["entries"] : undefined;
      if (Array.isArray(entries)) {
        for (const raw of entries) {
          if (raw !== null && typeof raw === "object") {
            const name = (raw as Record<string, unknown>)["name"];
            if (typeof name === "string") ids.add(name);
          }
        }
      }
    } catch {
      // best effort -- a malformed apis.yaml is reported elsewhere
    }
  }
  const dirs = options.shardDirs ?? resolveShardDirs();
  for (const dir of dirs) {
    for (const file of shardFiles(dir)) {
      try {
        const parsed = YAML.parse(fs.readFileSync(file, "utf8"));
        const list =
          parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>)["apis"] : undefined;
        if (Array.isArray(list)) {
          for (const raw of list) {
            if (raw !== null && typeof raw === "object") {
              const id = (raw as Record<string, unknown>)["id"];
              if (typeof id === "string") ids.add(id);
            }
          }
        }
      } catch {
        // best effort -- a malformed shard is reported elsewhere
      }
    }
  }
  return ids;
}

/**
 * The local user index: rows an agent discovered itself with `discover_api` /
 * `propose_entry`, kept apart from the packaged `apis.yaml` so a shipped file is
 * never rewritten and a discovered row is never mistaken for a reviewed one.
 *
 * `SKELETONKEY_DISCOVERED` overrides the location (tests use it); the default
 * sits next to the vault metadata, inside SKELETONKEY_HOME.
 */
export function resolveUserIndexPath(home = skeletonKeyHome()): string {
  const override = process.env.SKELETONKEY_DISCOVERED;
  if (override !== undefined && override.trim() !== "") return path.resolve(override);
  return path.join(home, "discovered.yaml");
}

/**
 * Reads the user index. A missing file is not an error -- most homes never have
 * one. A malformed one is reported, never thrown, so one bad row cannot take
 * `find_api` down.
 */
export function loadUserIndex(file: string): { entries: ApiEntry[]; errors: string[]; exists: boolean } {
  if (!fs.existsSync(file)) return { entries: [], errors: [], exists: false };
  const result = validateApisFile(file);
  return {
    entries: result.document?.entries ?? [],
    errors: result.errors.map((error) => (error.startsWith(file) ? error : `${file}: ${error}`)),
    exists: true,
  };
}

/**
 * The index `find_api` and `request_access` search: the hand-maintained
 * `apis.yaml` merged with every generated `data/apis/*.yaml` shard.
 *
 * `apis.yaml` wins. A shard row is dropped when apis.yaml already has a row
 * with the same name or the same registrable domain, so the richer hand-written
 * row (the one that knows the auth header) is the one an agent sees. Shard rows
 * are deduped against each other by id only -- two providers may legitimately
 * share a registrable domain.
 */
export interface LoadApiIndexOptions {
  apisFile?: string;
  home?: string;
  shardDirs?: string[];
  /** Path to the local user index, or `null` to ignore it entirely. */
  userIndexFile?: string | null;
  /** Bypass the parse cache (and refill it). Mostly for tests. */
  noCache?: boolean;
}

/** Which files an index is built from, with every path already resolved. */
interface ResolvedIndexSources {
  apisFile: string;
  userFile: string | null;
  shardDirs: string[];
}

export function loadApiIndex(options: LoadApiIndexOptions = {}): ApiIndex {
  const home = options.home ?? skeletonKeyHome();
  const sources: ResolvedIndexSources = {
    apisFile: options.apisFile ?? resolveApisPath(home),
    userFile:
      options.userIndexFile === null
        ? null
        : options.userIndexFile ?? resolveUserIndexPath(home),
    shardDirs: options.shardDirs ?? resolveShardDirs(home),
  };
  return cachedApiIndex(sources, options.noCache === true);
}

/**
 * Parse cache.
 *
 * Building the index parses `apis.yaml`, ~25 generated shards and the user
 * index: roughly 180 rows of YAML. Every MCP tool call did that from scratch,
 * several times per agent turn. The cache is keyed by the resolved file list
 * plus each file's mtime and size, so an edit (or a `propose_entry` write) is
 * picked up on the very next call without anyone having to invalidate anything.
 *
 * The cached `ApiIndex` is shared, so treat it as read-only.
 */
interface CacheRecord {
  signature: string;
  index: ApiIndex;
}

const indexCache = new Map<string, CacheRecord>();

/** Plenty for one process: a home, a test fixture, and an explicit override. */
const INDEX_CACHE_LIMIT = 16;

/** Counters a test (or a curious human) can read to prove nothing reparsed. */
export const apiIndexCacheStats = { hits: 0, misses: 0 };

/** Drops every cached index. Tests call this; nothing else needs to. */
export function clearApiIndexCache(): void {
  indexCache.clear();
  apiIndexCacheStats.hits = 0;
  apiIndexCacheStats.misses = 0;
}

/** `path:mtimeMs:size`, or `path:-` when the file does not exist. */
function fileStamp(file: string): string {
  try {
    const stat = fs.statSync(file);
    return `${file}:${stat.mtimeMs}:${stat.size}`;
  } catch {
    return `${file}:-`;
  }
}

/**
 * Identity of the inputs: every file that would be read, in the order it would
 * be read, with its mtime and size. Listing the shard directories is a readdir
 * and a stat per file -- microseconds against the YAML parse it saves.
 */
function sourceSignature(sources: ResolvedIndexSources): string {
  const files = [
    sources.apisFile,
    ...(sources.userFile === null ? [] : [sources.userFile]),
    ...sources.shardDirs.flatMap((dir) => shardFiles(dir)),
  ];
  return files.map(fileStamp).join("|");
}

function cachedApiIndex(sources: ResolvedIndexSources, noCache: boolean): ApiIndex {
  const key = JSON.stringify([sources.apisFile, sources.userFile, sources.shardDirs]);
  const signature = sourceSignature(sources);
  const hit = indexCache.get(key);
  if (!noCache && hit !== undefined && hit.signature === signature) {
    apiIndexCacheStats.hits += 1;
    return hit.index;
  }
  apiIndexCacheStats.misses += 1;
  const index = buildApiIndex(sources);
  if (indexCache.size >= INDEX_CACHE_LIMIT) {
    const oldest = indexCache.keys().next();
    if (!oldest.done) indexCache.delete(oldest.value);
  }
  indexCache.set(key, { signature, index });
  return index;
}

function buildApiIndex(sources: ResolvedIndexSources): ApiIndex {
  const { apisFile, userFile, shardDirs } = sources;
  // Computed once and reused for every file below: scanning apis.yaml and
  // every shard per-file (once per readShardFile call) would be quadratic in
  // the shard count for no benefit, since the answer does not change within
  // one build.
  const knownVendorIds = collectKnownVendorIds({ apisFile, shardDirs });
  const primary = validateApisFile(apisFile, { knownVendorIds });
  const errors = [...primary.errors];
  const files = [apisFile];

  const entries: IndexEntry[] = (primary.document?.entries ?? []).map((entry) => ({
    ...entry,
    origin: "apis.yaml" as const,
    origin_file: apisFile,
  }));
  const apisYamlCount = entries.length;

  const claimedNames = new Set(entries.map((entry) => entry.name.toLowerCase()));
  const claimedDomains = new Set<string>();
  const claim = (entry: IndexEntry): void => {
    for (const candidate of [entry.domain, entry.base_url, entry.url]) {
      const registrable =
        candidate === undefined || candidate === null ? "" : registrableDomain(candidate);
      if (registrable !== "") claimedDomains.add(registrable);
    }
  };
  for (const entry of entries) claim(entry);

  // The user index sits between apis.yaml and the shards: a row an agent
  // researched knows the auth header and the billing model, which a generated
  // shard row never does -- but a reviewed apis.yaml row still wins over both.
  let userCount = 0;
  if (userFile !== null) {
    const user = loadUserIndex(userFile);
    errors.push(...user.errors);
    if (user.exists) files.push(userFile);
    for (const entry of user.entries) {
      const name = entry.name.toLowerCase();
      if (claimedNames.has(name)) {
        errors.push(
          `${userFile}: ${JSON.stringify(entry.name)} is already in ${path.basename(apisFile)}; ` +
            "the reviewed row wins and the discovered one was dropped",
        );
        continue;
      }
      const row: IndexEntry = { ...entry, origin: "user", origin_file: userFile };
      claimedNames.add(name);
      claim(row);
      entries.push(row);
      userCount += 1;
    }
  }

  let shardCount = 0;
  let duplicates = 0;
  /** Carriage from shard rows displaced by a hand-written row, by lookup key. */
  const displacedCarriage = new Map<string, { aggregators: AggregatorCarriage[]; file: string }>();

  for (const dir of shardDirs) {
    for (const file of shardFiles(dir)) {
      const shard = readShardFile(file, knownVendorIds);
      errors.push(...shard.errors);
      files.push(file);
      for (const entry of shard.entries) {
        const name = entry.name.toLowerCase();
        const hosts = [entry.url, entry.vendor_url ?? null]
          .map((candidate) => (candidate === null ? "" : registrableDomain(candidate)))
          .filter((registrable) => registrable !== "");
        const displaced = claimedNames.has(name) || hosts.some((host) => claimedDomains.has(host));
        if (displaced) {
          duplicates += 1;
          // Keep what the catalogs knew about this vendor so the richer row can
          // inherit its carriage instead of silently losing it.
          if (entry.aggregators != null) {
            for (const lookupKey of [name, ...hosts]) {
              if (!displacedCarriage.has(lookupKey)) {
                displacedCarriage.set(lookupKey, { aggregators: entry.aggregators, file });
              }
            }
          }
          continue;
        }
        claimedNames.add(name);
        entries.push(entry);
        shardCount += 1;
      }
    }
  }

  // Inherit carriage, but never override a row that states its own: a
  // hand-verified price always beats "seen in this catalog".
  for (const entry of entries) {
    if (entry.origin === "shard" || entry.aggregators != null) continue;
    const keys = [
      entry.name.toLowerCase(),
      ...[entry.domain, entry.base_url, entry.url]
        .map((candidate) => (candidate === undefined || candidate === null ? "" : registrableDomain(candidate)))
        .filter((host) => host !== ""),
    ];
    for (const key of keys) {
      const found = displacedCarriage.get(key);
      if (found !== undefined) {
        entry.aggregators = found.aggregators;
        entry.aggregators_source = found.file;
        break;
      }
    }
  }

  // ND-12: exposed as a computed property on every entry, never read off the
  // row itself -- see deriveCostBadge and IndexEntry.costBadge.
  for (const entry of entries) {
    entry.costBadge = deriveCostBadge(entry.pricing);
  }

  return {
    entries,
    files,
    errors,
    counts: {
      apis_yaml: apisYamlCount,
      user_index: userCount,
      shards: shardCount,
      merged_duplicates: duplicates,
      total: entries.length,
    },
  };
}
