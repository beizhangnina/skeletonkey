/**
 * ND-23a Verify round 1 (fresh QA session, no Build context).
 *
 * Independent coverage of `data/apis/scripts/validate.py`'s
 * `check_aggregator_profiles()` against the handoff's exact error-message
 * list (handoffs/ND-23a-backend.md), plus edge cases the handoff asked to be
 * probed (bool-as-number, invalid calendar dates, case-sensitive scheme,
 * whitespace-only strings) and a cross-check of the real committed data
 * against the handoff's 16-row table. Writes only mutated temp copies to
 * os.tmpdir() -- never touches the committed `site/data/aggregator-profiles.json`.
 *
 * Does not duplicate test/aggregator-profiles.test.ts on purpose -- this file
 * is written independently so its passes/failures are not contingent on the
 * Build session's own test having the right expectations.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "./helpers/env.js";

const SCRIPTS = path.join(REPO_ROOT, "data", "apis", "scripts");
const PROFILES_JSON = path.join(REPO_ROOT, "site", "data", "aggregator-profiles.json");

function hasPython(): boolean {
  try {
    execFileSync("python3", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const python = hasPython();

type Json = Record<string, unknown>;

function loadRealDoc(): { checked: string; aggregators: Json[] } {
  return JSON.parse(fs.readFileSync(PROFILES_JSON, "utf8"));
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

/** Runs check_aggregator_profiles() on `doc` via a fresh tmpdir copy; returns the error list. */
function runOn(doc: unknown): string[] {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skeletonkey-verify-nd23a-"));
  try {
    const file = path.join(tmp, "aggregator-profiles.json");
    fs.writeFileSync(file, JSON.stringify(doc));
    const code = `import sys, json
sys.path.insert(0, ${JSON.stringify(SCRIPTS)})
import validate
errs = []
validate.check_aggregator_profiles(errs, ${JSON.stringify(file)})
print(json.dumps(errs))
`;
    return JSON.parse(execFileSync("python3", ["-c", code], { encoding: "utf8" }));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Runs check_aggregator_profiles() on a raw string written verbatim to disk (for parse-failure cases). */
function runOnRaw(raw: string): string[] {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skeletonkey-verify-nd23a-raw-"));
  try {
    const file = path.join(tmp, "aggregator-profiles.json");
    fs.writeFileSync(file, raw);
    const code = `import sys, json
sys.path.insert(0, ${JSON.stringify(SCRIPTS)})
import validate
errs = []
validate.check_aggregator_profiles(errs, ${JSON.stringify(file)})
print(json.dumps(errs))
`;
    return JSON.parse(execFileSync("python3", ["-c", code], { encoding: "utf8" }));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const mutate = (slug: string, fn: (agg: Json) => void): Json => {
  const doc = clone(loadRealDoc());
  const agg = doc.aggregators.find((a) => a.slug === slug);
  if (!agg) throw new Error(`fixture bug: no aggregator with slug ${slug}`);
  fn(agg);
  return doc;
};

describe.skipIf(!python)("ND-23a verify: exact validate.py error text, per handoff's error list", () => {
  it("baseline: the real committed file has zero errors", () => {
    expect(runOn(loadRealDoc())).toEqual([]);
  });

  describe("top-level", () => {
    it('failed to parse -- exact prefix "aggregator-profiles.json: failed to parse ("', () => {
      const errs = runOnRaw("{ not json");
      expect(errs).toHaveLength(1);
      expect(errs[0]).toMatch(/^aggregator-profiles\.json: failed to parse \(/);
    });

    it('top-level non-mapping: "aggregator-profiles.json: expected a top-level mapping"', () => {
      expect(runOn([])).toEqual(["aggregator-profiles.json: expected a top-level mapping"]);
    });

    it('unknown top-level key: "aggregator-profiles.json.<k>: unknown top-level key"', () => {
      const doc = clone(loadRealDoc()) as Json;
      doc.extra_bogus_key = 1;
      expect(runOn(doc)).toContain("aggregator-profiles.json.extra_bogus_key: unknown top-level key");
    });

    it('bad checked date: "aggregator-profiles.json.checked: expected an ISO date (YYYY-MM-DD)"', () => {
      const doc = clone(loadRealDoc()) as Json;
      doc.checked = "2026/12/05";
      expect(runOn(doc)).toContain(
        "aggregator-profiles.json.checked: expected an ISO date (YYYY-MM-DD)",
      );
    });

    it('empty aggregators list: "aggregator-profiles.json.aggregators: expected a non-empty list"', () => {
      const doc = clone(loadRealDoc()) as Json;
      doc.aggregators = [];
      expect(runOn(doc)).toContain("aggregator-profiles.json.aggregators: expected a non-empty list");
    });

    it('aggregators as a non-list: same "expected a non-empty list" message', () => {
      const doc = clone(loadRealDoc()) as Json;
      doc.aggregators = { oops: true };
      expect(runOn(doc)).toContain("aggregator-profiles.json.aggregators: expected a non-empty list");
    });

    it('non-mapping entry: "aggregator-profiles.json.aggregators[<i>]: expected a mapping"', () => {
      const doc = clone(loadRealDoc()) as { checked: string; aggregators: Json[] };
      doc.aggregators[3] = "oops" as unknown as Json;
      expect(runOn(doc)).toContain("aggregator-profiles.json.aggregators[3]: expected a mapping");
    });

    it('missing profile: "...missing profile for existing aggregator \'<slug>\'" -- exact quoting', () => {
      const doc = clone(loadRealDoc()) as { checked: string; aggregators: Json[] };
      doc.aggregators = doc.aggregators.filter((a) => a.slug !== "treg");
      expect(runOn(doc)).toContain(
        "aggregator-profiles.json.aggregators: missing profile for existing aggregator 'treg'",
      );
    });

    it("explicit null at the top level is rejected before anything else runs", () => {
      const doc = clone(loadRealDoc()) as Json;
      doc.checked = null;
      const errs = runOn(doc);
      expect(errs).toContain(
        "aggregator-profiles.json.checked: explicit null not allowed -- omit the key when unknown",
      );
    });
  });

  describe("entry-level required fields -- exact text", () => {
    it(".bogus: unknown field", () => {
      expect(runOn(mutate("glasser", (a) => (a.bogus = "x")))).toContain(
        "aggregator-profiles.json.aggregators[glasser].bogus: unknown field",
      );
    });

    it(".slug: expected a lowercase slug (uppercase, underscore, leading hyphen)", () => {
      for (const bad of ["Glasser", "glass_er", "-glasser", "glasser-"]) {
        const errs = runOn(mutate("glasser", (a) => (a.slug = bad)));
        expect(errs.join(" "), bad).toMatch(/\.slug: expected a lowercase slug/);
      }
    });

    it(".slug: duplicate slug, also used at index <n> -- exact index of the first occurrence", () => {
      const doc = clone(loadRealDoc()) as { checked: string; aggregators: Json[] };
      doc.aggregators[1].slug = doc.aggregators[0].slug; // treg -> glasser (index 0)
      expect(runOn(doc)).toContain(
        "aggregator-profiles.json.aggregators[glasser].slug: duplicate slug, also used at index 0",
      );
    });

    it(".name: required non-empty string (missing, empty, whitespace-only)", () => {
      for (const bad of [undefined, "", "   "]) {
        const errs = runOn(
          mutate("glasser", (a) => {
            if (bad === undefined) delete a.name;
            else a.name = bad;
          }),
        );
        expect(errs, String(bad)).toContain("aggregator-profiles.json.aggregators[glasser].name: required non-empty string");
      }
    });

    it(".url: expected an https URL (http, no scheme, uppercase HTTPS, embedded whitespace)", () => {
      for (const bad of ["http://glasser.ai", "glasser.ai", "HTTPS://glasser.ai", "https://glasser .ai", " https://glasser.ai"]) {
        const errs = runOn(mutate("glasser", (a) => (a.url = bad)));
        expect(errs, bad).toContain("aggregator-profiles.json.aggregators[glasser].url: expected an https URL");
      }
    });

    it(".one_liner: required non-empty string / single line / 200-char cap -- exact got-length", () => {
      expect(runOn(mutate("glasser", (a) => (a.one_liner = "")))).toContain(
        "aggregator-profiles.json.aggregators[glasser].one_liner: required non-empty string",
      );
      expect(runOn(mutate("glasser", (a) => (a.one_liner = "line one\nline two")))).toContain(
        "aggregator-profiles.json.aggregators[glasser].one_liner: expected a single line (no line breaks)",
      );
      expect(runOn(mutate("glasser", (a) => (a.one_liner = "x".repeat(201))))).toContain(
        "aggregator-profiles.json.aggregators[glasser].one_liner: expected at most 200 characters, got 201",
      );
    });

    it(".one_liner: exactly 200 non-ASCII characters passes (no length false positive on Unicode)", () => {
      expect(runOn(mutate("glasser", (a) => (a.one_liner = "聚合站".repeat(66) + "聚")))).toEqual([]);
    });

    it(".kind: expected one of first-party | llm-router | marketplace | reseller -- exact sorted list text", () => {
      expect(runOn(mutate("glasser", (a) => (a.kind = "affiliate")))).toContain(
        "aggregator-profiles.json.aggregators[glasser].kind: expected one of first-party | llm-router | marketplace | reseller",
      );
    });

    it("accepts the marketplace kind (ND-23b, 2026-12-05: rapidapi/zyla-api-hub/api-market)", () => {
      expect(runOn(mutate("glasser", (a) => (a.kind = "marketplace")))).toEqual([]);
    });

    it(".featured/.hidden: required boolean -- rejects 1/0 (int, not bool) and string 'true'", () => {
      expect(runOn(mutate("glasser", (a) => (a.featured = 1)))).toContain(
        "aggregator-profiles.json.aggregators[glasser].featured: required boolean",
      );
      expect(runOn(mutate("glasser", (a) => (a.hidden = "true")))).toContain(
        "aggregator-profiles.json.aggregators[glasser].hidden: required boolean",
      );
    });

    it(".featured: llm-router aggregators must not be featured", () => {
      expect(runOn(mutate("flatkey", (a) => (a.featured = true)))).toContain(
        "aggregator-profiles.json.aggregators[flatkey].featured: llm-router aggregators must not be featured",
      );
    });
  });

  describe("size_claim -- exact text", () => {
    it(".size_claim: expected a mapping", () => {
      expect(runOn(mutate("glasser", (a) => (a.size_claim = "lots")))).toContain(
        "aggregator-profiles.json.aggregators[glasser].size_claim: expected a mapping",
      );
    });

    it(".size_claim.<k>: unknown field", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.size_claim as Json).bogus = 1;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].size_claim.bogus: unknown field");
    });

    it('.size_claim.basis: expected "vendor-stated" -- exact quoting', () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.size_claim as Json).basis = "self-reported";
          }),
        ),
      ).toContain('aggregator-profiles.json.aggregators[glasser].size_claim.basis: expected "vendor-stated"');
    });

    it(".size_claim.source: expected an https URL", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.size_claim as Json).source = "http://glasser.ai";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].size_claim.source: expected an https URL");
    });

    it(".size_claim.checked: expected an ISO date (YYYY-MM-DD) -- invalid calendar date 2026-02-30", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.size_claim as Json).checked = "2026-02-30";
          }),
        ),
      ).toContain(
        "aggregator-profiles.json.aggregators[glasser].size_claim.checked: expected an ISO date (YYYY-MM-DD)",
      );
    });

    it(".size_claim: expected providers and/or tools -- both omitted", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            const sc = a.size_claim as Json;
            delete sc.providers;
            delete sc.tools;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].size_claim: expected providers and/or tools");
    });

    it(".size_claim.providers / .tools: expected a string -- number is rejected", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.size_claim as Json).providers = 100;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].size_claim.providers: expected a string");
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.size_claim as Json).tools = 2000;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].size_claim.tools: expected a string");
    });

    it(".size_claim.note: expected a string", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.size_claim as Json).note = 123;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].size_claim.note: expected a string");
    });
  });

  describe("billing -- exact text", () => {
    it(".billing: required mapping (key omitted entirely)", () => {
      const doc = mutate("glasser", (a) => {
        delete a.billing;
      });
      expect(runOn(doc)).toContain("aggregator-profiles.json.aggregators[glasser].billing: required mapping");
    });

    it(".billing.<k>: unknown field", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.billing as Json).bogus = 1;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].billing.bogus: unknown field");
    });

    it(".billing.model: expected one of ... -- exact sorted enum text", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.billing as Json).model = "pay-what-you-want";
          }),
        ),
      ).toContain(
        "aggregator-profiles.json.aggregators[glasser].billing.model: expected one of credit-plans | hybrid | prepaid-payg | subscription | unknown",
      );
    });

    it(".billing.summary: required non-empty string / exact 240-cap got-length", () => {
      expect(runOn(mutate("glasser", (a) => ((a.billing as Json).summary = "")))).toContain(
        "aggregator-profiles.json.aggregators[glasser].billing.summary: required non-empty string",
      );
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.billing as Json).summary = "x".repeat(241);
          }),
        ),
      ).toContain(
        "aggregator-profiles.json.aggregators[glasser].billing.summary: expected at most 240 characters, got 241",
      );
    });

    it(".billing.source: expected an https URL", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.billing as Json).source = "not a url";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].billing.source: expected an https URL");
    });

    it(".billing.checked: expected an ISO date (YYYY-MM-DD)", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.billing as Json).checked = "Dec 5 2026";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].billing.checked: expected an ISO date (YYYY-MM-DD)");
    });

    it(".billing.free_start: expected a string -- number rejected", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.billing as Json).free_start = 1;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].billing.free_start: expected a string");
    });
  });

  describe("access / auth -- exact text", () => {
    it(".access: required non-empty list", () => {
      expect(runOn(mutate("glasser", (a) => (a.access = [])))).toContain(
        "aggregator-profiles.json.aggregators[glasser].access: required non-empty list",
      );
    });

    it(".access: unknown access kind(s) [...] -- exact bracketed, sorted list", () => {
      expect(runOn(mutate("glasser", (a) => (a.access = ["api", "carrier-pigeon", "modem"])))).toContain(
        "aggregator-profiles.json.aggregators[glasser].access: unknown access kind(s) ['carrier-pigeon', 'modem']",
      );
    });

    it(".access: duplicate entries", () => {
      expect(runOn(mutate("glasser", (a) => (a.access = ["api", "api"])))).toContain(
        "aggregator-profiles.json.aggregators[glasser].access: duplicate entries",
      );
    });

    it(".auth: required non-empty string / 160-char cap exact got-length", () => {
      expect(runOn(mutate("glasser", (a) => (a.auth = "   ")))).toContain(
        "aggregator-profiles.json.aggregators[glasser].auth: required non-empty string",
      );
      expect(runOn(mutate("glasser", (a) => (a.auth = "x".repeat(161))))).toContain(
        "aggregator-profiles.json.aggregators[glasser].auth: expected at most 160 characters, got 161",
      );
    });
  });

  describe("skills -- exact text", () => {
    it(".skills: required array (can be empty) -- key omitted", () => {
      const doc = mutate("glasser", (a) => {
        delete a.skills;
      });
      expect(runOn(doc)).toContain("aggregator-profiles.json.aggregators[glasser].skills: required array (can be empty)");
    });

    it(".skills: expected at most 8 entries, got 9", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            a.skills = Array.from({ length: 9 }, (_v, i) => ({
              name: `Skill ${i}`,
              type: "task-page",
              url: "https://glasser.ai",
              blurb: "filler",
            }));
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills: expected at most 8 entries, got 9");
    });

    it(".skills[<j>]: expected a mapping", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills as unknown[])[2] = "oops";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills[2]: expected a mapping");
    });

    it(".skills[<j>].<k>: unknown field", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills as Json[])[0].bogus = 1;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills[0].bogus: unknown field");
    });

    it(".skills[<j>].name: required non-empty string", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills as Json[])[0].name = "";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills[0].name: required non-empty string");
    });

    it(".skills[<j>].type: expected one of guide | installable | kit | task-page", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills as Json[])[0].type = "freeform";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills[0].type: expected one of guide | installable | kit | task-page");
    });

    it(".skills[<j>].url: expected an https URL", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills as Json[])[0].url = "http://glasser.ai";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills[0].url: expected an https URL");
    });

    it(".skills[<j>].blurb: required non-empty string / 140-char cap exact got-length", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills as Json[])[0].blurb = "";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills[0].blurb: required non-empty string");
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills as Json[])[0].blurb = "x".repeat(141);
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills[0].blurb: expected at most 140 characters, got 141");
    });

    it(".skills[<j>].highlight: expected a boolean -- string 'true' rejected", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills as Json[])[0].highlight = "true";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills[0].highlight: expected a boolean");
    });

    it("skills_total: not-mapping / unknown field / bad basis / bad source / bad checked", () => {
      expect(runOn(mutate("glasser", (a) => (a.skills_total = "lots")))).toContain(
        "aggregator-profiles.json.aggregators[glasser].skills_total: expected a mapping",
      );
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills_total as Json).bogus = 1;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills_total.bogus: unknown field");
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills_total as Json).basis = "guess";
          }),
        ),
      ).toContain('aggregator-profiles.json.aggregators[glasser].skills_total.basis: expected "vendor-stated"');
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills_total as Json).source = "ftp://glasser.ai";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills_total.source: expected an https URL");
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills_total as Json).checked = "today";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills_total.checked: expected an ISO date (YYYY-MM-DD)");
    });

    it("skills_total.count: expected a non-negative integer -- rejects negative, string, AND bool (True)", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills_total as Json).count = -1;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills_total.count: expected a non-negative integer");
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills_total as Json).count = "29";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills_total.count: expected a non-negative integer");
      // Explicit edge case the verify brief calls out: bool is an int subclass in
      // Python, so this only works because validate.py explicitly excludes bool.
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.skills_total as Json).count = true;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].skills_total.count: expected a non-negative integer");
    });
  });

  describe("representative_tools -- exact text", () => {
    it(".representative_tools: required array (can be empty) -- key omitted", () => {
      const doc = mutate("glasser", (a) => {
        delete a.representative_tools;
      });
      expect(runOn(doc)).toContain(
        "aggregator-profiles.json.aggregators[glasser].representative_tools: required array (can be empty)",
      );
    });

    it(".representative_tools: expected at most 6 entries, got 7", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            a.representative_tools = Array.from({ length: 7 }, (_v, i) => ({
              group: `g${i}`,
              name: `Tool ${i}`,
              action: "does a thing",
              price: { text: "$0.01" },
              source: "https://glasser.ai",
              checked: "2026-12-05",
            }));
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools: expected at most 6 entries, got 7");
    });

    it(".representative_tools[<j>]: expected a mapping", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.representative_tools as unknown[])[0] = "oops";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools[0]: expected a mapping");
    });

    it(".representative_tools[<j>].<k>: unknown field", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.representative_tools as Json[])[0].bogus = 1;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools[0].bogus: unknown field");
    });

    it(".group: required non-empty string / duplicate group '<g>' -- exact quoting", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.representative_tools as Json[])[0].group = "";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools[0].group: required non-empty string");
      const dupDoc = mutate("glasser", (a) => {
        const reps = a.representative_tools as Json[];
        reps[1].group = reps[0].group;
      });
      expect(runOn(dupDoc)).toContain(
        "aggregator-profiles.json.aggregators[glasser].representative_tools[1].group: duplicate group 'Web search'",
      );
    });

    it(".name / .action: required non-empty string", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.representative_tools as Json[])[0].name = "";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools[0].name: required non-empty string");
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.representative_tools as Json[])[0].action = "";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools[0].action: required non-empty string");
    });

    it(".price: required mapping -- key omitted", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            delete (a.representative_tools as Json[])[0].price;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools[0].price: required mapping");
    });

    it(".price.<k>: unknown field", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            ((a.representative_tools as Json[])[0].price as Json).bogus = 1;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools[0].price.bogus: unknown field");
    });

    it(".price.text: required non-empty string", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            ((a.representative_tools as Json[])[0].price as Json).text = "   ";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools[0].price.text: required non-empty string");
    });

    it(".price.amount_usd: expected a number -- rejects a string", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            ((a.representative_tools as Json[])[0].price as Json).amount_usd = "0.005";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools[0].price.amount_usd: expected a number");
    });

    it(".price.amount_usd rejects a boolean (bool is an int subclass in Python, excluded like skills_total.count)", () => {
      // skills_total.count explicitly excludes bool (`isinstance(count, bool)`);
      // price.amount_usd now mirrors that exclusion, so `"amount_usd": true` is
      // rejected the same way a string would be. Was Bug 1 in
      // tasks/ND-23a-verify-bugs.md, fixed in validate.py.
      const errs = runOn(
        mutate("glasser", (a) => {
          ((a.representative_tools as Json[])[0].price as Json).amount_usd = true;
        }),
      );
      expect(errs).toContain(
        "aggregator-profiles.json.aggregators[glasser].representative_tools[0].price.amount_usd: expected a number",
      );
    });

    it(".price.unit: expected a string -- rejects a number", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            ((a.representative_tools as Json[])[0].price as Json).unit = 1;
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools[0].price.unit: expected a string");
    });

    it(".source: expected an https URL / .checked: expected an ISO date -- at the rep-tool level, not price", () => {
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.representative_tools as Json[])[0].source = "http://glasser.ai";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools[0].source: expected an https URL");
      expect(
        runOn(
          mutate("glasser", (a) => {
            (a.representative_tools as Json[])[0].checked = "2026-13-40";
          }),
        ),
      ).toContain("aggregator-profiles.json.aggregators[glasser].representative_tools[0].checked: expected an ISO date (YYYY-MM-DD)");
    });
  });

  describe("unknown[] / notes[] -- exact text", () => {
    it(".unknown: expected a list -- a bare string is rejected", () => {
      expect(runOn(mutate("glasser", (a) => (a.unknown = "size_claim")))).toContain(
        "aggregator-profiles.json.aggregators[glasser].unknown: expected a list",
      );
    });

    it(".unknown: unknown field name '<x>' -- exact quoting", () => {
      expect(runOn(mutate("glasser", (a) => (a.unknown = ["made_up_field"])))).toContain(
        "aggregator-profiles.json.aggregators[glasser].unknown: unknown field name 'made_up_field'",
      );
    });

    it('.unknown: "size_claim" contradicts a present size_claim field', () => {
      expect(runOn(mutate("glasser", (a) => (a.unknown = ["size_claim"])))).toContain(
        'aggregator-profiles.json.aggregators[glasser].unknown: "size_claim" contradicts a present size_claim field',
      );
    });

    it('.unknown: "skills_total" contradicts a present skills_total field', () => {
      expect(runOn(mutate("glasser", (a) => (a.unknown = ["skills_total"])))).toContain(
        'aggregator-profiles.json.aggregators[glasser].unknown: "skills_total" contradicts a present skills_total field',
      );
    });

    it('.unknown: "representative_tools" contradicts a non-empty representative_tools', () => {
      expect(runOn(mutate("glasser", (a) => (a.unknown = ["representative_tools"])))).toContain(
        'aggregator-profiles.json.aggregators[glasser].unknown: "representative_tools" contradicts a non-empty representative_tools',
      );
    });

    it('.unknown: "billing.free_start" contradicts a present billing.free_start field', () => {
      expect(runOn(mutate("glasser", (a) => (a.unknown = ["billing.free_start"])))).toContain(
        'aggregator-profiles.json.aggregators[glasser].unknown: "billing.free_start" contradicts a present billing.free_start field',
      );
    });

    it("unknown[] does NOT false-positive when the named field is genuinely absent (flatkey fixture)", () => {
      // flatkey really is missing skills_total and representative_tools is
      // really empty, so its own unknown: [...] must stay error-free.
      expect(runOn(loadRealDoc())).toEqual([]);
    });

    it(".notes: expected a list -- a bare string is rejected", () => {
      expect(runOn(mutate("glasser", (a) => (a.notes = "a plain string")))).toContain(
        "aggregator-profiles.json.aggregators[glasser].notes: expected a list",
      );
    });

    it(".notes[<n>]: expected a non-empty string / 200-char cap exact got-length", () => {
      expect(runOn(mutate("glasser", (a) => (a.notes = ["   "])))).toContain(
        "aggregator-profiles.json.aggregators[glasser].notes[0]: expected a non-empty string",
      );
      expect(runOn(mutate("glasser", (a) => (a.notes = ["x".repeat(201)])))).toContain(
        "aggregator-profiles.json.aggregators[glasser].notes[0]: expected at most 200 characters, got 201",
      );
    });
  });

  describe("explicit null rejected at depth, addressed by <slug> like every other error", () => {
    it("rejects the null, addressed by slug [treg], not array index", () => {
      // treg is aggregators[1] (0-based) in the committed file. The handoff's
      // own addressing rule (handoffs/ND-23a-backend.md: 'at = ...aggregators[<slug>]
      // slug 不可用时用下标 [<i>]') says every error should read [treg], the
      // same way every other check in this file does (see the entry-level,
      // size_claim, billing, etc. describe blocks above, all of which use
      // [glasser]/[flatkey]/[treg]). Was Bug 2 in tasks/ND-23a-verify-bugs.md,
      // fixed in validate.py by scanning each entry for nulls once `at` is
      // computed from its slug, instead of scanning the whole doc up front.
      const errs = runOn(
        mutate("treg", (a) => {
          (a.skills as Json[])[7].highlight = null;
        }),
      );
      expect(errs).toEqual([
        "aggregator-profiles.json.aggregators[treg].skills[7].highlight: explicit null not allowed -- omit the key when unknown",
      ]);
    });

    it("same slug-addressing on a slug whose index does NOT match any other field (deepline is index 6)", () => {
      const errs = runOn(
        mutate("deepline", (a) => {
          ((a.representative_tools as Json[])[1].price as Json).unit = null;
        }),
      );
      expect(errs).toEqual([
        "aggregator-profiles.json.aggregators[deepline].representative_tools[1].price.unit: explicit null not allowed -- omit the key when unknown",
      ]);
    });
  });
});

describe.skipIf(!python)("ND-23b verify: the real committed data matches the data-edits' 14-row table", () => {
  const doc = loadRealDoc();
  const bySlug = new Map(doc.aggregators.map((a) => [a.slug as string, a]));

  // slug -> [kind, featured, hidden, skills.length, skills_total.count or null, representative_tools.length, unknown[] sorted, tags or undefined]
  const want: Record<
    string,
    [string, boolean, boolean, number, number | null, number, string[], string[] | undefined]
  > = {
    glasser: ["reseller", true, false, 8, 29, 6, [], undefined],
    treg: ["reseller", true, false, 8, 7, 6, [], undefined],
    o11: ["reseller", true, false, 5, 5, 6, [], undefined],
    monid: ["reseller", true, false, 8, 34, 5, [], undefined],
    flatkey: ["llm-router", false, true, 0, null, 0, ["representative_tools", "skills_total"], undefined],
    "context-dev": ["first-party", true, false, 0, null, 6, ["size_claim"], undefined],
    deepline: ["reseller", false, false, 8, 10, 4, [], undefined],
    "apify-store": ["reseller", true, false, 0, null, 0, ["representative_tools"], undefined],
    rapidapi: ["marketplace", false, false, 0, null, 0, ["representative_tools", "size_claim"], undefined],
    "zyla-api-hub": ["marketplace", false, false, 0, null, 0, ["representative_tools"], undefined],
    "eden-ai": ["reseller", false, false, 0, null, 0, ["representative_tools"], undefined],
    "api-market": ["marketplace", false, false, 0, null, 0, ["representative_tools"], undefined],
    "agentic-market": ["reseller", false, false, 0, null, 0, ["representative_tools"], ["x402-crypto"]],
    x402scan: ["reseller", false, false, 0, null, 0, ["representative_tools", "size_claim"], ["x402-crypto"]],
  };

  it("has exactly the 14 slugs in the data-edits table, no more, no fewer (coldiq and apilayer dropped 2026-12-05)", () => {
    expect(new Set(doc.aggregators.map((a) => a.slug)).size).toBe(14);
    expect(Array.from(bySlug.keys()).sort()).toEqual(Object.keys(want).sort());
    expect(bySlug.has("coldiq")).toBe(false);
    expect(bySlug.has("apilayer")).toBe(false);
  });

  for (const [slug, [kind, featured, hidden, skillsLen, skillsTotal, repsLen, unknownList, tags]] of Object.entries(
    want,
  )) {
    it(`${slug}: kind/featured/hidden/skills/skills_total/representative_tools/unknown[]/tags match the data-edits row`, () => {
      const a = bySlug.get(slug) as Json;
      expect(a, slug).toBeTruthy();
      expect(a.kind, `${slug}.kind`).toBe(kind);
      expect(a.featured, `${slug}.featured`).toBe(featured);
      expect(a.hidden, `${slug}.hidden`).toBe(hidden);
      expect((a.skills as unknown[]).length, `${slug}.skills.length`).toBe(skillsLen);
      const st = a.skills_total as Json | undefined;
      expect(st ? (st.count as number) : null, `${slug}.skills_total.count`).toBe(skillsTotal);
      expect(((a.representative_tools as unknown[]) ?? []).length, `${slug}.representative_tools.length`).toBe(repsLen);
      expect(((a.unknown as string[]) ?? []).slice().sort(), `${slug}.unknown`).toEqual(unknownList);
      expect(a.tags, `${slug}.tags`).toEqual(tags);
    });
  }

  it("featured count is exactly 6 (glasser, treg, o11, monid, context-dev, apify-store)", () => {
    const featuredSlugs = doc.aggregators.filter((a) => a.featured === true).map((a) => a.slug).sort();
    expect(featuredSlugs).toEqual(["apify-store", "context-dev", "glasser", "monid", "o11", "treg"].sort());
  });

  it("flatkey is the only hidden aggregator (ND-25, 2026-12-06: not a primary tool, taken off the directory)", () => {
    const hiddenSlugs = doc.aggregators.filter((a) => a.hidden === true).map((a) => a.slug);
    expect(hiddenSlugs).toEqual(["flatkey"]);
  });

  it("flatkey is the only llm-router left, and it is not featured", () => {
    const llmRouters = doc.aggregators.filter((a) => a.kind === "llm-router").map((a) => a.slug);
    expect(llmRouters).toEqual(["flatkey"]);
    expect(bySlug.get("flatkey")?.featured).toBe(false);
  });

  it("rapidapi, zyla-api-hub and api-market are marketplace; no other slug is", () => {
    const marketplace = doc.aggregators.filter((a) => a.kind === "marketplace").map((a) => a.slug).sort();
    expect(marketplace).toEqual(["api-market", "rapidapi", "zyla-api-hub"].sort());
  });

  it("only agentic-market and x402scan carry the x402-crypto tag", () => {
    const tagged = doc.aggregators
      .filter((a) => Array.isArray(a.tags) && (a.tags as string[]).includes("x402-crypto"))
      .map((a) => a.slug)
      .sort();
    expect(tagged).toEqual(["agentic-market", "x402scan"].sort());
  });

  it("every representative_tools entry on every aggregator has a non-empty price.text", () => {
    let checked = 0;
    for (const agg of doc.aggregators) {
      for (const rep of (agg.representative_tools as Json[]) ?? []) {
        checked++;
        const price = rep.price as Json;
        expect(typeof price?.text, `${agg.slug}.${rep.name}`).toBe("string");
        expect((price.text as string).trim().length, `${agg.slug}.${rep.name}`).toBeGreaterThan(0);
      }
    }
    // glasser 6 + treg 6 + o11 6 + monid 5 + context-dev 6 + deepline 4 = 33 (coldiq's 6 dropped 2026-12-05)
    expect(checked).toBe(33);
  });

  it("group is unique within each aggregator's representative_tools (spec: unique per-aggregator, not globally)", () => {
    for (const agg of doc.aggregators) {
      const groups = ((agg.representative_tools as Json[]) ?? []).map((r) => r.group);
      expect(new Set(groups).size, agg.slug as string).toBe(groups.length);
    }
  });
});
