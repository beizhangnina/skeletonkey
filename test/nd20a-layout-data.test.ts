/**
 * ND-20a: `endpoints[].product/base_url/price_usd/price_unit/rate_limit/kind`,
 * vendor-level `purpose`/`use_when`, and the `site/data/aggregator-preview.json`
 * overlay. Unlike every ND-8/ND-12/ND-18b field, none of these new keys is
 * null-when-unknown: "unknown" means the key is omitted, never present with an
 * explicit `null`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ENDPOINT_KINDS,
  ENDPOINT_PRICE_UNIT_MAX,
  ENDPOINT_PRODUCT_MAX,
  ENDPOINT_RATE_LIMIT_MAX,
  PURPOSE_MAX,
  USE_WHEN_ITEM_MAX,
  USE_WHEN_MAX,
  USE_WHEN_MIN,
  readShardFile,
  validateApis,
  validateApisFile,
  type ApiEndpoint,
} from "../src/apis.js";
import { REPO_ROOT } from "./helpers/env.js";

const APIS_YAML = path.join(REPO_ROOT, "apis.yaml");
const SCRIPTS = path.join(REPO_ROOT, "data", "apis", "scripts");
const VALIDATE_PY = path.join(SCRIPTS, "validate.py");
const BUILD_PY = path.join(SCRIPTS, "build.py");
const SHARD_DIR = path.join(REPO_ROOT, "data", "apis");
const WEB_SCRAPING_YAML = path.join(SHARD_DIR, "web-scraping.yaml");
const PREVIEW_JSON = path.join(REPO_ROOT, "site", "data", "aggregator-preview.json");

function hasPython(): boolean {
  try {
    execFileSync("python3", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const python = hasPython();
const rawCatalogs = fs.existsSync(path.join(SHARD_DIR, "raw", "glasser_public_catalog.json"));

function entry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "thing",
    url: "https://example.com",
    access_mode: "own-account",
    min_topup: null,
    billing_unit: null,
    signup_automatable: null,
    tos_notes: null,
    source: null,
    checked_date: null,
    ...overrides,
  };
}

const errorsOf = (overrides: Record<string, unknown>): string[] =>
  validateApis({ version: 1, entries: [entry(overrides)] }).errors;

/** A valid endpoint fixture, carrying every ND-20a field. */
function endpointFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    method: "GET",
    path: "/",
    summary: "Does a thing.",
    returns: "A thing.",
    docs_url: "https://vendor.test/docs",
    product: "Search",
    base_url: "https://api.vendor.test",
    price_usd: 0.01,
    price_unit: "per request",
    rate_limit: "30 req/min",
    kind: "product",
    ...overrides,
  };
}

describe("existing data stays valid", () => {
  it("apis.yaml still validates with the new fields added to the schema", () => {
    expect(validateApisFile(APIS_YAML).errors).toEqual([]);
  });

  it("every shipped shard still validates", () => {
    for (const file of fs.readdirSync(SHARD_DIR).filter((name) => name.endsWith(".yaml"))) {
      const { errors } = readShardFile(path.join(SHARD_DIR, file));
      expect(errors, file).toEqual([]);
    }
  });

  it("a plain endpoint row with none of the six new fields is as valid as it ever was", () => {
    expect(
      errorsOf({
        endpoints: [{ method: "GET", path: "/", summary: null, returns: null, docs_url: null }],
      }),
    ).toEqual([]);
  });
});

describe("endpoints[]: the six new fields round-trip", () => {
  it("accepts a full fixture and keeps every value", () => {
    const result = validateApis({ version: 1, entries: [entry({ endpoints: [endpointFixture()] })] });
    expect(result.errors).toEqual([]);
    const ep = (result.document?.entries[0]?.endpoints as ApiEndpoint[])[0];
    expect(ep.product).toBe("Search");
    expect(ep.base_url).toBe("https://api.vendor.test");
    expect(ep.price_usd).toBe(0.01);
    expect(ep.price_unit).toBe("per request");
    expect(ep.rate_limit).toBe("30 req/min");
    expect(ep.kind).toBe("product");
  });

  it("accepts every ENDPOINT_KINDS value, and absence", () => {
    for (const kind of ENDPOINT_KINDS) {
      expect(errorsOf({ endpoints: [endpointFixture({ kind })] }), kind).toEqual([]);
    }
    const { price_usd, price_unit, rate_limit, product, base_url, kind, ...rest } = endpointFixture();
    expect(errorsOf({ endpoints: [rest] })).toEqual([]);
  });

  it("rejects an explicit null on any of the five ND-20a fields -- omit instead", () => {
    for (const key of ["product", "price_usd", "price_unit", "rate_limit", "kind"]) {
      expect(
        errorsOf({ endpoints: [endpointFixture({ [key]: null })] }).join(" "),
        key,
      ).toMatch(new RegExp(`endpoints\\[0\\]\\.${key}: explicit null not allowed`));
    }
  });

  // base_url (ND-16) follows its own rule set, unified in the ND-16-merge --
  // an explicit null is "not a string", same text as any other invalid value.
  it("rejects an explicit null on base_url with the ND-16 base_url text, not 'explicit null not allowed'", () => {
    expect(errorsOf({ endpoints: [endpointFixture({ base_url: null })] }).join(" ")).toMatch(
      /endpoints\[0\]\.base_url: expected a string \(omit the key when unknown\)/,
    );
  });

  it("rejects an unknown kind", () => {
    expect(errorsOf({ endpoints: [endpointFixture({ kind: "subscription" })] }).join(" ")).toMatch(
      /endpoints\[0\]\.kind: expected one of product \| account/,
    );
  });

  it("rejects base_url with a trailing slash, a query string, or a non-https scheme", () => {
    expect(errorsOf({ endpoints: [endpointFixture({ base_url: "https://api.vendor.test/" })] }).join(" ")).toMatch(
      /endpoints\[0\]\.base_url: expected no trailing slash/,
    );
    expect(
      errorsOf({ endpoints: [endpointFixture({ base_url: "https://api.vendor.test?x=1" })] }).join(" "),
    ).toMatch(/endpoints\[0\]\.base_url: expected no query string, fragment, credentials or whitespace/);
    // ND-16-merge: base_url is https-only -- keys/secrets are injected into
    // requests at request time, and an http:// base_url would send them in
    // cleartext (see ../data/apis/README.md "endpoints[].base_url").
    expect(errorsOf({ endpoints: [endpointFixture({ base_url: "http://api.vendor.test" })] }).join(" ")).toMatch(
      /endpoints\[0\]\.base_url: expected an absolute https URL with a host/,
    );
  });

  it("rejects an absolute path when base_url is set", () => {
    expect(
      errorsOf({
        endpoints: [endpointFixture({ base_url: "https://api.vendor.test", path: "https://api.vendor.test/x" })],
      }).join(" "),
    ).toMatch(/endpoints\[0\]\.path: must be relative/);
  });

  it("requires price_unit and price_usd together", () => {
    const { price_unit, ...withoutUnit } = endpointFixture();
    expect(errorsOf({ endpoints: [withoutUnit] }).join(" ")).toMatch(/endpoints\[0\]\.price_unit: required/);
    const { price_usd, ...withoutUsd } = endpointFixture();
    expect(errorsOf({ endpoints: [withoutUsd] }).join(" ")).toMatch(/endpoints\[0\]\.price_usd: required/);
  });

  it("rejects a negative price_usd", () => {
    expect(errorsOf({ endpoints: [endpointFixture({ price_usd: -1 })] }).join(" ")).toMatch(
      /endpoints\[0\]\.price_usd: expected a non-negative number/,
    );
  });

  it("caps product, price_unit and rate_limit length, and rejects multi-line values", () => {
    expect(
      errorsOf({ endpoints: [endpointFixture({ product: "x".repeat(ENDPOINT_PRODUCT_MAX + 1) })] }).join(" "),
    ).toMatch(/endpoints\[0\]\.product: expected at most 40 characters/);
    expect(
      errorsOf({ endpoints: [endpointFixture({ price_unit: "x".repeat(ENDPOINT_PRICE_UNIT_MAX + 1) })] }).join(" "),
    ).toMatch(/endpoints\[0\]\.price_unit: expected at most 60 characters/);
    expect(
      errorsOf({ endpoints: [endpointFixture({ rate_limit: "x".repeat(ENDPOINT_RATE_LIMIT_MAX + 1) })] }).join(" "),
    ).toMatch(/endpoints\[0\]\.rate_limit: expected at most 160 characters/);
    expect(errorsOf({ endpoints: [endpointFixture({ product: "two\nlines" })] }).join(" ")).toMatch(
      /endpoints\[0\]\.product: expected a single line/,
    );
  });

  it("rejects an unknown field, same as every other endpoint field", () => {
    expect(errorsOf({ endpoints: [endpointFixture({ probe: "x" })] }).join(" ")).toMatch(
      /endpoints\[0\]\.probe: unknown field/,
    );
  });
});

describe("endpoints[]: duplicate method+path now folds in base_url", () => {
  it("does not flag the same method+path on two different hosts", () => {
    expect(
      errorsOf({
        endpoints: [
          endpointFixture({ method: "POST", path: "/", base_url: "https://api.one.test" }),
          endpointFixture({ method: "POST", path: "/", base_url: "https://api.two.test" }),
        ],
      }),
    ).toEqual([]);
  });

  it("still flags the same method+path+base_url", () => {
    expect(
      errorsOf({
        endpoints: [
          endpointFixture({ method: "POST", path: "/", base_url: "https://api.one.test" }),
          endpointFixture({ method: "POST", path: "/", base_url: "https://api.one.test" }),
        ],
      }).join(" "),
    ).toMatch(/duplicate method\+path/);
  });

  it("still flags the same method+path when neither row has a base_url", () => {
    const { base_url, ...withoutBaseUrl } = endpointFixture();
    expect(
      errorsOf({
        endpoints: [
          { ...withoutBaseUrl, method: "GET", path: "/x" },
          { ...withoutBaseUrl, method: "GET", path: "/x" },
        ],
      }).join(" "),
    ).toMatch(/duplicate method\+path/);
  });
});

describe("vendor-level purpose / use_when", () => {
  it("round-trips a valid purpose and use_when", () => {
    const result = validateApis({
      version: 1,
      entries: [entry({ purpose: "What this API is for.", use_when: ["Scenario one.", "Scenario two."] })],
    });
    expect(result.errors).toEqual([]);
    expect(result.document?.entries[0]?.purpose).toBe("What this API is for.");
    expect(result.document?.entries[0]?.use_when).toEqual(["Scenario one.", "Scenario two."]);
  });

  it("is absent on a row that never mentions it", () => {
    const result = validateApis({ version: 1, entries: [entry()] });
    expect(result.document?.entries[0]?.purpose).toBeUndefined();
    expect(result.document?.entries[0]?.use_when).toBeUndefined();
  });

  it("rejects an explicit null -- omit instead", () => {
    expect(errorsOf({ purpose: null }).join(" ")).toMatch(/purpose: explicit null not allowed/);
    expect(errorsOf({ use_when: null }).join(" ")).toMatch(/use_when: explicit null not allowed/);
  });

  it(`requires ${USE_WHEN_MIN}-${USE_WHEN_MAX} entries`, () => {
    expect(errorsOf({ use_when: ["only one"] }).join(" ")).toMatch(/use_when: expected 2-4 entries, got 1/);
    expect(errorsOf({ use_when: ["1", "2", "3", "4", "5"] }).join(" ")).toMatch(
      /use_when: expected 2-4 entries, got 5/,
    );
    expect(errorsOf({ use_when: ["one scenario", "two scenario"] })).toEqual([]);
  });

  it(`caps purpose at ${PURPOSE_MAX} and each use_when item at ${USE_WHEN_ITEM_MAX} characters`, () => {
    expect(errorsOf({ purpose: "x".repeat(PURPOSE_MAX + 1) }).join(" ")).toMatch(
      /purpose: expected at most 200 characters/,
    );
    expect(errorsOf({ use_when: ["x".repeat(USE_WHEN_ITEM_MAX + 1), "fine"] }).join(" ")).toMatch(
      /use_when\[0\]: expected at most 140 characters/,
    );
  });

  it("rejects a multi-line purpose or use_when item", () => {
    expect(errorsOf({ purpose: "two\nlines" }).join(" ")).toMatch(/purpose: expected a single line/);
    expect(errorsOf({ use_when: ["two\nlines", "fine"] }).join(" ")).toMatch(
      /use_when\[0\]: expected a single line/,
    );
  });
});

describe("tinyfish: five products in order, every endpoint has base_url, account rows are kind=account", () => {
  const tinyfish = readShardFile(WEB_SCRAPING_YAML).entries.find((e) => e.name === "tinyfish");

  it("validates with no errors", () => {
    expect(readShardFile(WEB_SCRAPING_YAML).errors).toEqual([]);
  });

  it("has a purpose and 2-4 use_when scenarios", () => {
    expect(tinyfish?.purpose).toBeTruthy();
    expect((tinyfish?.use_when ?? []).length).toBeGreaterThanOrEqual(2);
    expect((tinyfish?.use_when ?? []).length).toBeLessThanOrEqual(4);
  });

  it("lists Search, Fetch, Agent, Browser, Monitor as product rows, in that order", () => {
    const endpoints = (tinyfish?.endpoints ?? []) as ApiEndpoint[];
    const productOrder: string[] = [];
    for (const ep of endpoints) {
      if (ep.kind === "account") continue;
      if (ep.product && !productOrder.includes(ep.product)) productOrder.push(ep.product);
    }
    expect(productOrder).toEqual(["Search", "Fetch", "Agent", "Browser", "Monitor"]);
  });

  it("gives every endpoint a base_url with a distinct host per product boundary", () => {
    const endpoints = (tinyfish?.endpoints ?? []) as ApiEndpoint[];
    expect(endpoints.length).toBeGreaterThan(0);
    for (const ep of endpoints) {
      expect(ep.base_url, `${ep.method} ${ep.path}`).toMatch(/^https:\/\//);
    }
    const hosts = new Set(endpoints.map((ep) => new URL(ep.base_url as string).host));
    // Search, Fetch, Agent/Monitor, Browser -- at least 3 distinct subdomains.
    expect(hosts.size).toBeGreaterThanOrEqual(3);
  });

  it("marks the account rows kind=account and omits their price keys", () => {
    const endpoints = (tinyfish?.endpoints ?? []) as ApiEndpoint[];
    const accountRows = endpoints.filter((ep) => ep.kind === "account");
    expect(accountRows.length).toBeGreaterThanOrEqual(1);
    for (const ep of accountRows) {
      expect(ep.price_usd, `${ep.method} ${ep.path}`).toBeUndefined();
      expect(ep.price_unit, `${ep.method} ${ep.path}`).toBeUndefined();
    }
  });

  it("has no account row among the five product rows", () => {
    const endpoints = (tinyfish?.endpoints ?? []) as ApiEndpoint[];
    const products = endpoints.filter((ep) => ep.kind !== "account");
    expect(products.every((ep) => ep.product !== "Account")).toBe(true);
  });
});

describe("aggregator preview overlay (site/data/aggregator-preview.json)", () => {
  const exists = fs.existsSync(PREVIEW_JSON);

  it("exists and parses as JSON", () => {
    expect(exists).toBe(true);
  });

  it.skipIf(!exists)("has 6-8 preview entries for glasser, all required keys, distinct names/purposes", () => {
    const doc = JSON.parse(fs.readFileSync(PREVIEW_JSON, "utf8"));
    expect(typeof doc.checked).toBe("string");
    const glasser = doc.aggregators.glasser;
    expect(glasser.purpose.length).toBeGreaterThan(0);
    expect(glasser.use_when.length).toBeGreaterThanOrEqual(2);
    expect(glasser.use_when.length).toBeLessThanOrEqual(4);
    const preview = glasser.preview as Array<Record<string, unknown>>;
    expect(preview.length).toBeGreaterThanOrEqual(6);
    expect(preview.length).toBeLessThanOrEqual(8);
    const names = new Set<string>();
    const purposes = new Set<string>();
    for (const row of preview) {
      for (const key of ["name", "purpose", "purpose_source", "purpose_source_url", "glasser_listing_url", "vendor_page"]) {
        expect(typeof row[key], `${row.name as string}.${key}`).toBe("string");
      }
      expect(["glasser_listing", "index_summary"]).toContain(row.purpose_source);
      expect(row.glasser_listing_url).toMatch(/^https:\/\/glasser\.ai\/data-sources\/[a-z0-9-]+$/);
      expect((row.purpose_source_url as string).startsWith("http")).toBe(true);
      expect((row.vendor_page as string).startsWith("http")).toBe(true);
      names.add(row.name as string);
      purposes.add(row.purpose as string);
    }
    expect(names.size).toBe(preview.length);
    expect(purposes.size).toBe(preview.length);
  });
});

describe.skipIf(!python)("data/apis/scripts/validate.py: ND-20a mirrors the TS validator", () => {
  let dir: string | undefined;

  const run = (target: string): { code: number; out: string } => {
    try {
      return { code: 0, out: execFileSync("python3", [VALIDATE_PY, target], { encoding: "utf8" }) };
    } catch (error) {
      const failure = error as { status?: number; stdout?: string; stderr?: string };
      return { code: failure.status ?? 1, out: `${failure.stdout ?? ""}${failure.stderr ?? ""}` };
    }
  };

  const write = (endpointExtra: string, topExtra = ""): string => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "skeletonkey-nd20a-"));
    fs.writeFileSync(
      path.join(dir, "llm-models.yaml"),
      `apis:
  - id: "probe"
    name: "Probe"
    capability: "A probe row for ND-20a."
    category: "llm-models"
    provider_url: "https://vendor.test"
    docs_url: null
    access_mode: "own-account"
    signup: "self-serve"
    signup_automatable: "unknown"
    min_topup: null
    billing_unit: null
    free_tier: null
    auth_type: "api_key"
    seen_in: ["monid"]
    tos_notes: "Probe row."
    source_url: "https://vendor.test/docs"
    checked_date: 2026-11-29
${topExtra}    endpoints:
      - method: "GET"
        path: "/"
        summary: null
        returns: null
        docs_url: null
${endpointExtra}`,
    );
    return dir;
  };

  afterEach(() => {
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("accepts the six new endpoint fields", () => {
    const result = run(
      write(
        '        product: "Search"\n        base_url: "https://api.vendor.test"\n        price_usd: 0.01\n' +
          '        price_unit: "per request"\n        rate_limit: "30 req/min"\n        kind: "product"\n',
      ),
    );
    expect(result.out).toContain("OK: all entries valid");
    expect(result.code).toBe(0);
  });

  it("rejects an explicit null on product", () => {
    const result = run(write('        product: null\n'));
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/product: explicit null not allowed/);
  });

  it("rejects an unknown kind", () => {
    const result = run(write('        kind: "subscription"\n'));
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/kind: expected one of product \| account/);
  });

  it("rejects base_url with a trailing slash", () => {
    const result = run(write('        base_url: "https://api.vendor.test/"\n'));
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/base_url: expected no trailing slash/);
  });

  it("rejects price_unit without price_usd", () => {
    const result = run(write('        price_unit: "per request"\n'));
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/price_usd: required when price_unit is present/);
  });

  it("rejects an absolute path when base_url is set", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "skeletonkey-nd20a-"));
    fs.writeFileSync(
      path.join(dir, "llm-models.yaml"),
      `apis:
  - id: "probe"
    name: "Probe"
    capability: "A probe row for ND-20a."
    category: "llm-models"
    provider_url: "https://vendor.test"
    docs_url: null
    access_mode: "own-account"
    signup: "self-serve"
    signup_automatable: "unknown"
    min_topup: null
    billing_unit: null
    free_tier: null
    auth_type: "api_key"
    seen_in: ["monid"]
    tos_notes: "Probe row."
    source_url: "https://vendor.test/docs"
    checked_date: 2026-11-29
    endpoints:
      - method: "GET"
        path: "https://api.vendor.test/x"
        summary: null
        returns: null
        docs_url: null
        base_url: "https://api.vendor.test"
`,
    );
    const result = run(dir);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/path: must be relative/);
  });

  it("rejects an explicit null on top-level purpose/use_when", () => {
    const result = run(write("", "    purpose: null\n"));
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/purpose: explicit null not allowed/);
  });

  it("requires 2-4 use_when entries", () => {
    const result = run(write("", '    use_when: ["only one"]\n'));
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/use_when: expected 2-4 entries, got 1/);
  });

  it("names every optional key in one list, so a row carrying none is still valid", () => {
    const source = fs.readFileSync(VALIDATE_PY, "utf8");
    const optional = [...(/OPTIONAL = \[([^\]]*)\]/.exec(source)?.[1] ?? "").matchAll(/'([^']+)'/g)].map(
      (hit) => hit[1] as string,
    );
    expect(optional).toContain("purpose");
    expect(optional).toContain("use_when");
  });

  it("still passes on every shard shipped in the repo", () => {
    const result = run(SHARD_DIR);
    expect(result.out).toContain("OK: all entries valid");
    expect(result.code).toBe(0);
  });
});

describe.skipIf(!python)("data/apis/scripts/validate.py: aggregator-preview.json overlay", () => {
  let tmp: string | undefined;

  const baseAgg = (): Record<string, unknown> => ({
    purpose: "What glasser is for.",
    use_when: ["Scenario one.", "Scenario two."],
    preview: Array.from({ length: 6 }, (_v, i) => ({
      name: `Vendor ${i}`,
      purpose: `Purpose ${i}`,
      purpose_source: "index_summary",
      purpose_source_url: "https://vendor.test/docs",
      glasser_listing_url: `https://glasser.ai/data-sources/vendor-${i}`,
      vendor_page: "https://vendor.test/docs",
    })),
  });

  const runPreview = (overlay: unknown): { out: string[] } => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skeletonkey-nd20a-preview-"));
    const file = path.join(tmp, "preview.json");
    fs.writeFileSync(file, JSON.stringify(overlay));
    const code = `import sys, json
sys.path.insert(0, ${JSON.stringify(SCRIPTS)})
import validate
errs = []
validate.check_aggregator_preview(errs, ${JSON.stringify(file)})
print(json.dumps(errs))
`;
    const out = execFileSync("python3", ["-c", code], { encoding: "utf8" });
    return { out: JSON.parse(out) };
  };

  afterEach(() => {
    if (tmp !== undefined) fs.rmSync(tmp, { recursive: true, force: true });
    tmp = undefined;
  });

  it("accepts a valid 6-entry overlay", () => {
    const { out } = runPreview({ aggregators: { glasser: baseAgg() }, checked: "2026-11-29" });
    expect(out).toEqual([]);
  });

  it("rejects fewer than 6 or more than 8 preview entries", () => {
    const agg = baseAgg();
    (agg.preview as unknown[]).pop();
    (agg.preview as unknown[]).pop();
    (agg.preview as unknown[]).pop();
    const { out } = runPreview({ aggregators: { glasser: agg }, checked: "2026-11-29" });
    expect(out.join(" ")).toMatch(/preview: expected 6-8 entries, got 3/);
  });

  it("requires checked to be an ISO date", () => {
    const { out } = runPreview({ aggregators: { glasser: baseAgg() }, checked: "not-a-date" });
    expect(out.join(" ")).toMatch(/checked: expected an ISO date/);
  });

  it("rejects a glasser_listing_url outside glasser.ai/data-sources/", () => {
    const agg = baseAgg();
    (agg.preview as Array<Record<string, unknown>>)[0].glasser_listing_url = "https://glasser.ai/pricing";
    const { out } = runPreview({ aggregators: { glasser: agg }, checked: "2026-11-29" });
    expect(out.join(" ")).toMatch(/glasser_listing_url: expected https:\/\/glasser\.ai\/data-sources\//);
  });

  it("rejects an unknown purpose_source", () => {
    const agg = baseAgg();
    (agg.preview as Array<Record<string, unknown>>)[0].purpose_source = "made_up";
    const { out } = runPreview({ aggregators: { glasser: agg }, checked: "2026-11-29" });
    expect(out.join(" ")).toMatch(/purpose_source: expected one of/);
  });

  it("requires every required key", () => {
    const agg = baseAgg();
    delete (agg.preview as Array<Record<string, unknown>>)[0].vendor_page;
    const { out } = runPreview({ aggregators: { glasser: agg }, checked: "2026-11-29" });
    expect(out.join(" ")).toMatch(/vendor_page: required non-empty string/);
  });

  it("is a no-op when the file does not exist", () => {
    const code = `import sys, json
sys.path.insert(0, ${JSON.stringify(SCRIPTS)})
import validate
errs = []
validate.check_aggregator_preview(errs, "/nonexistent/aggregator-preview.json")
print(json.dumps(errs))
`;
    const out = JSON.parse(execFileSync("python3", ["-c", code], { encoding: "utf8" }));
    expect(out).toEqual([]);
  });

  it("validates the real committed overlay with no errors", () => {
    const code = `import sys, json
sys.path.insert(0, ${JSON.stringify(SCRIPTS)})
import validate
errs = []
validate.check_aggregator_preview(errs, ${JSON.stringify(PREVIEW_JSON)})
print(json.dumps(errs))
`;
    const out = JSON.parse(execFileSync("python3", ["-c", code], { encoding: "utf8" }));
    expect(out).toEqual([]);
  });
});

describe.skipIf(!python)("data/apis/scripts/build.py: ND-20a endpoint extra keys", () => {
  // ND-16-merge: base_url moved out of the ND-20a extras and into
  // ENDPOINT_KEYS, right after path -- see ../data/apis/README.md
  // "endpoints[].base_url". The other five ND-20a extras still emit after
  // ENDPOINT_KEYS (now method/path/base_url/summary/returns/docs_url).
  it("emits base_url right after path, and the five other new keys after ENDPOINT_KEYS, only when present on the row", () => {
    const code = `import sys
sys.path.insert(0, ${JSON.stringify(SCRIPTS)})
import build
row = {
    'id': 'probe', 'name': 'Probe', 'capability': 'x', 'category': 'web-scraping',
    'provider_url': None, 'docs_url': None, 'access_mode': 'own-account', 'signup': 'unknown',
    'signup_automatable': 'unknown', 'min_topup': None, 'billing_unit': None, 'free_tier': None,
    'auth_type': 'api_key', 'seen_in': ['monid'], 'tos_notes': 'x', 'source_url': 'https://vendor.test',
    'checked_date': '2026-11-29',
    'endpoints': [
        {'method': 'GET', 'path': '/plain', 'summary': None, 'returns': None, 'docs_url': None},
        {'method': 'POST', 'path': '/rich', 'base_url': 'https://api.example.com', 'summary': None,
         'returns': None, 'docs_url': None, 'product': 'Search', 'price_usd': 0.0,
         'price_unit': 'per request', 'rate_limit': 'x', 'kind': 'product'},
    ],
}
print(build.emit_row(row))
`;
    const out = execFileSync("python3", ["-c", code], { encoding: "utf8" });
    // The plain row carries none of the extras, and no base_url.
    const plainBlock = out.slice(out.indexOf('path: "/plain"'), out.indexOf('path: "/rich"'));
    expect(plainBlock).not.toMatch(/product|base_url|price_usd|price_unit|rate_limit|kind/);
    // The rich row carries base_url right after path, then the five other
    // extras in fixed order, right after docs_url.
    const richBlock = out.slice(out.indexOf('path: "/rich"'));
    expect(richBlock).toMatch(
      /path: "\/rich"\s*\n\s*base_url: "https:\/\/api\.example\.com"\s*\n\s*summary: null\s*\n\s*returns: null\s*\n\s*docs_url: null\s*\n\s*product: "Search"\s*\n\s*price_usd: 0\.0\s*\n\s*price_unit: "per request"\s*\n\s*rate_limit: "x"\s*\n\s*kind: "product"/,
    );
  });

  it("knows the same ENDPOINT_KINDS as src/apis.ts", () => {
    const pySource = fs.readFileSync(VALIDATE_PY, "utf8");
    const kinds = [...(/^ENDPOINT_KINDS = \[([^\]]*)\]/m.exec(pySource)?.[1] ?? "").matchAll(/'([^']+)'/g)].map(
      (hit) => hit[1] as string,
    );
    expect(kinds).toEqual([...ENDPOINT_KINDS]);
  });
});

describe.skipIf(!python || !rawCatalogs)("data/apis/scripts/build.py: full-repo round trip stays byte-identical", () => {
  let out: string | undefined;

  afterEach(() => {
    if (out !== undefined) fs.rmSync(out, { recursive: true, force: true });
    out = undefined;
  });

  it("rebuilds every shard byte for byte, with tinyfish's new fields preserved", () => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), "skeletonkey-nd20a-build-"));
    execFileSync("python3", [BUILD_PY], { cwd: SCRIPTS, env: { ...process.env, SKELETONKEY_BUILD_OUT: out } });
    for (const file of fs.readdirSync(SHARD_DIR).filter((name) => name.endsWith(".yaml"))) {
      expect(fs.readFileSync(path.join(out as string, file), "utf8"), file).toBe(
        fs.readFileSync(path.join(SHARD_DIR, file), "utf8"),
      );
    }
  });
});
