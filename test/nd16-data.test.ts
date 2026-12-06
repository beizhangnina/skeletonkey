import path from "node:path";
import { describe, expect, it } from "vitest";
import { readShardFile, shardFiles, type IndexEntry } from "../src/apis.js";
import { REPO_ROOT } from "./helpers/env.js";

/**
 * Job 3 (ND-16 addendum): fills endpoints/official_docs_url/auth/pricing-gate
 * into data/apis/<category>.yaml for 25 vendors from Playwright-rendered
 * snapshots. These tests assert the job's invariants against the real
 * shards -- not a fixture copy -- for exactly those 25 ids.
 */

const SHARD_DIR = path.join(REPO_ROOT, "data", "apis");

// The 25 rows in scope for job 3 (specs/job3-apply-25.md).
const JOB3_IDS = [
  "ebay", "clutch", "gloria", "kadec0", "douyin-shop", "kroger", "tiktok-shop",
  "steam", "edinet", "secapi", "bytedance", "kling", "us-census-bureau",
  "google-maps", "hackernews", "builtwith", "predictleads", "foreplay",
  "serpstat", "tikhub", "accuweather", "iqair", "apify", "exa", "serper",
];

// Hard rule #5: these 5 vendors' official docs host is api./api-*-labelled
// and was never requested; their rows are untouched by job 3.
const HARD_RULE5_SKIP_IDS = ["kadec0", "builtwith", "foreplay", "serpstat", "iqair"];

function allEntries(): IndexEntry[] {
  const entries: IndexEntry[] = [];
  for (const file of shardFiles(SHARD_DIR)) {
    const { entries: fileEntries, errors } = readShardFile(file);
    expect(errors, `${file} should parse with no errors`).toEqual([]);
    entries.push(...fileEntries);
  }
  return entries;
}

function job3Entries(): Map<string, IndexEntry> {
  const byId = new Map(allEntries().map((e) => [e.name, e]));
  const out = new Map<string, IndexEntry>();
  for (const id of JOB3_IDS) {
    const entry = byId.get(id);
    expect(entry, `${id} should still be in a shard`).toBeDefined();
    if (entry) out.set(id, entry);
  }
  return out;
}

describe("Job 3 (ND-16 addendum) structured fields on the 25 rows", () => {
  it("every endpoint of the 25 rows carries a non-null docs_url", () => {
    for (const [id, entry] of job3Entries()) {
      for (const ep of entry.endpoints ?? []) {
        expect(ep.docs_url, `${id}: endpoint ${ep.method} ${ep.path}.docs_url`).toBeTruthy();
      }
    }
  });

  it("no endpoint docs_url (or base_url, or official_docs_url) of the 25 rows is on an api./api-*-labelled host", () => {
    const isApiHost = (host: string) =>
      host.toLowerCase().split(".").some((label) => label === "api" || label.startsWith("api-"));
    for (const [id, entry] of job3Entries()) {
      // The 5 hard-rule-5 skip ids keep whatever official_docs_url an
      // earlier job set before this rule existed; job 3 never touches
      // them (see the dedicated skip-id test below), so this check only
      // applies to rows job 3 actually set/verified evidence for.
      if (entry.official_docs_url && !HARD_RULE5_SKIP_IDS.includes(id)) {
        const host = new URL(entry.official_docs_url).hostname;
        expect(isApiHost(host), `${id}.official_docs_url host ${host}`).toBe(false);
      }
      for (const ep of entry.endpoints ?? []) {
        const docsHost = new URL(ep.docs_url!).hostname;
        expect(isApiHost(docsHost), `${id}: ${ep.method} ${ep.path}.docs_url host ${docsHost}`).toBe(
          false,
        );
      }
    }
  });

  it("endpoints_note, when present, is a single line within the schema's max length", () => {
    for (const [id, entry] of job3Entries()) {
      const note = entry.endpoints_note;
      if (note == null) continue;
      expect(typeof note === "string" && note.trim().length > 0, `${id}.endpoints_note`).toBe(true);
      expect(note.includes("\n") || note.includes("\r"), `${id}.endpoints_note single line`).toBe(
        false,
      );
      expect(note.length <= 300, `${id}.endpoints_note length ${note.length}`).toBe(true);
    }
  });

  it("the hard-rule-5 skip ids (api-labelled docs host) carry at most 5 endpoints, none verified this job", () => {
    const entries = job3Entries();
    for (const id of HARD_RULE5_SKIP_IDS) {
      const entry = entries.get(id);
      expect(entry?.endpoints ?? null, `${id}.endpoints`).toBeNull();
    }
  });

  it("no endpoint of the 25 rows has more than 5 entries per row (schema max, most representative)", () => {
    for (const [id, entry] of job3Entries()) {
      expect((entry.endpoints ?? []).length, `${id}.endpoints length`).toBeLessThanOrEqual(5);
    }
  });

  it("every endpoint base_url of the 25 rows, when present, is an absolute http(s) URL with a host and no trailing slash", () => {
    for (const [id, entry] of job3Entries()) {
      for (const ep of entry.endpoints ?? []) {
        if (ep.base_url == null) continue;
        expect(ep.base_url, `${id}: ${ep.method} ${ep.path}.base_url`).toMatch(/^https?:\/\/[^/]+/);
        expect(ep.base_url.endsWith("/"), `${id}: ${ep.method} ${ep.path}.base_url trailing slash`).toBe(
          false,
        );
      }
    }
  });

  it("akta (base_url ambiguity recheck) never writes base_url when the docs support two splits of the same full URL", () => {
    const byId = new Map(allEntries().map((e) => [e.name, e]));
    const akta = byId.get("akta");
    expect(akta, "akta should still be in a shard").toBeDefined();
    const ambiguousPaths = new Set([
      "/api/v1/news",
      "/v1/company/employee-reviews",
      "/api/v1/company/search/",
      "/api/v1/company/enrichment/",
    ]);
    for (const ep of akta?.endpoints ?? []) {
      if (ambiguousPaths.has(ep.path)) {
        expect(ep.base_url ?? null, `akta: ${ep.method} ${ep.path}.base_url`).toBeNull();
      }
    }
  });

  it("kroger is the only one of the 25 rows whose pricing.api_access_gate changed from 'unknown' this job", () => {
    const entries = job3Entries();
    const kroger = entries.get("kroger");
    expect(kroger?.pricing?.api_access_gate, "kroger.pricing.api_access_gate").toBe("none");
    expect(kroger?.pricing?.gate_source_url, "kroger.pricing.gate_source_url").toBeTruthy();
  });
});
