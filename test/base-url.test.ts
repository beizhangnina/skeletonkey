import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readShardFile, validateApis, type ApiEndpoint } from "../src/apis.js";
import { REPO_ROOT } from "./helpers/env.js";

const VALIDATE_PY = path.join(REPO_ROOT, "data", "apis", "scripts", "validate.py");
const SHARD_DIR = path.join(REPO_ROOT, "data", "apis");

function hasPython(): boolean {
  try {
    execFileSync("python3", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const python = hasPython();

function entryWithEndpoints(endpoints: unknown): Record<string, unknown> {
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
    endpoints,
  };
}

function errorsOf(endpoints: unknown): string[] {
  return validateApis({ version: 1, entries: [entryWithEndpoints(endpoints)] }).errors;
}

describe("endpoints[].base_url -- TypeScript validator", () => {
  it("lets GET / on two different hosts coexist (same vendor, different host, not a duplicate)", () => {
    expect(
      errorsOf([
        { method: "GET", path: "/", base_url: "https://api.browser.tinyfish.test" },
        { method: "GET", path: "/", base_url: "https://api.search.tinyfish.test" },
      ]),
    ).toEqual([]);
  });

  it("rejects the same method+base_url+path repeated within one row", () => {
    const errors = errorsOf([
      { method: "GET", path: "/", base_url: "https://api.tinyfish.test" },
      { method: "GET", path: "/", base_url: "https://api.tinyfish.test" },
    ]);
    // ND-20a/ND-16 merge: the seen-set key folds in base_url (so a repeat is
    // only flagged when method+base_url+path all match), but the reported
    // message itself stays method+path, same as it always was -- consistent
    // with validate.py's %s %s % (method, path_key) text.
    expect(errors.join(" ")).toMatch(/endpoints\[1\]: duplicate method\+path "GET \/"/);
  });

  it("does not confuse a base_url row with a plain row sharing the same path", () => {
    expect(
      errorsOf([
        { method: "GET", path: "/v1/x" },
        { method: "GET", path: "/v1/x", base_url: "https://api.vendor.test" },
      ]),
    ).toEqual([]);
  });

  it.each(["/", "/{session_id}", "/api/v1"])("accepts base_url alongside path %s", (p) => {
    expect(errorsOf([{ method: "GET", path: p, base_url: "https://api.vendor.test" }])).toEqual([]);
  });

  it("accepts a base_url with a path prefix", () => {
    expect(errorsOf([{ method: "GET", path: "/v1/x", base_url: "https://api.vendor.test/v2" }])).toEqual([]);
  });

  it("rejects a trailing slash", () => {
    expect(
      errorsOf([{ method: "GET", path: "/v1/x", base_url: "https://api.vendor.test/" }]).join(" "),
    ).toMatch(/endpoints\[0\]\.base_url: expected no trailing slash/);
  });

  it("rejects a query string", () => {
    expect(
      errorsOf([{ method: "GET", path: "/v1/x", base_url: "https://api.vendor.test?x=1" }]).join(" "),
    ).toMatch(/endpoints\[0\]\.base_url: expected no query string, fragment, credentials or whitespace/);
  });

  it("rejects a fragment", () => {
    expect(
      errorsOf([{ method: "GET", path: "/v1/x", base_url: "https://api.vendor.test#frag" }]).join(" "),
    ).toMatch(/endpoints\[0\]\.base_url: expected no query string, fragment, credentials or whitespace/);
  });

  it("rejects userinfo credentials", () => {
    expect(
      errorsOf([{ method: "GET", path: "/v1/x", base_url: "https://user:pass@api.vendor.test" }]).join(" "),
    ).toMatch(/endpoints\[0\]\.base_url: expected no query string, fragment, credentials or whitespace/);
  });

  it("rejects whitespace", () => {
    expect(
      errorsOf([{ method: "GET", path: "/v1/x", base_url: "https://api.vendor.test /v2" }]).join(" "),
    ).toMatch(/endpoints\[0\]\.base_url: expected no query string, fragment, credentials or whitespace/);
  });

  it('rejects a "{...}" placeholder', () => {
    expect(
      errorsOf([{ method: "GET", path: "/v1/x", base_url: "https://{tenant}.vendor.test" }]).join(" "),
    ).toMatch(/endpoints\[0\]\.base_url: expected no "\{\.\.\.\}" placeholders/);
  });

  it("rejects a non-https scheme", () => {
    expect(
      errorsOf([{ method: "GET", path: "/v1/x", base_url: "ftp://api.vendor.test" }]).join(" "),
    ).toMatch(/endpoints\[0\]\.base_url: expected an absolute https URL with a host/);
  });

  it("rejects a host-less value", () => {
    expect(
      errorsOf([{ method: "GET", path: "/v1/x", base_url: "api.vendor.test" }]).join(" "),
    ).toMatch(/endpoints\[0\]\.base_url: expected an absolute https URL with a host/);
  });

  it("rejects http://api.example.com and accepts https://api.example.com (ND-16-merge: https-only, keys are injected at request time)", () => {
    expect(
      errorsOf([{ method: "GET", path: "/v1/x", base_url: "http://api.example.com" }]).join(" "),
    ).toMatch(/endpoints\[0\]\.base_url: expected an absolute https URL with a host/);
    expect(errorsOf([{ method: "GET", path: "/v1/x", base_url: "https://api.example.com" }])).toEqual([]);
  });

  it("rejects an explicit null instead of omitting the key", () => {
    expect(
      errorsOf([{ method: "GET", path: "/v1/x", base_url: null }]).join(" "),
    ).toMatch(/endpoints\[0\]\.base_url: expected a string \(omit the key when unknown\)/);
  });

  it("is absent (undefined) on the parsed entry when the shard omits it", () => {
    const result = validateApis({
      version: 1,
      entries: [entryWithEndpoints([{ method: "GET", path: "/v1/x" }])],
    });
    expect(result.errors).toEqual([]);
    const ep = (result.document?.entries[0]?.endpoints as ApiEndpoint[])[0];
    expect(ep?.base_url).toBeUndefined();
  });

  it("round-trips a valid base_url onto the parsed entry", () => {
    const result = validateApis({
      version: 1,
      entries: [entryWithEndpoints([{ method: "GET", path: "/v1/x", base_url: "https://api.vendor.test/v2" }])],
    });
    expect(result.errors).toEqual([]);
    const ep = (result.document?.entries[0]?.endpoints as ApiEndpoint[])[0];
    expect(ep?.base_url).toBe("https://api.vendor.test/v2");
  });
});

describe.skipIf(!python)("endpoints[].base_url -- data/apis/scripts/validate.py agrees", () => {
  let dir: string;

  const row = (extra: string): string => `apis:
  - id: "py-base-url-vendor"
    name: "Py Base Url Vendor"
    capability: "A row for the base_url validator."
    category: "llm-models"
    provider_url: "https://vendor.test"
    docs_url: null
    access_mode: "own-account"
    signup: "unknown"
    signup_automatable: "unknown"
    min_topup: null
    billing_unit: null
    free_tier: null
    auth_type: "none"
    seen_in: ["monid"]
    tos_notes: "Nothing reviewed."
    source_url: "https://monid.ai/tools/py-base-url-vendor"
    checked_date: 2026-10-28
${extra}`;

  const write = (body: string): string => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "skeletonkey-base-url-pyshard-"));
    fs.writeFileSync(path.join(dir, "llm-models.yaml"), body);
    return dir;
  };

  const run = (target: string): { code: number; out: string } => {
    try {
      const out = execFileSync("python3", [VALIDATE_PY, target], { encoding: "utf8" });
      return { code: 0, out };
    } catch (error) {
      const failure = error as { status?: number; stdout?: string; stderr?: string };
      return { code: failure.status ?? 1, out: `${failure.stdout ?? ""}${failure.stderr ?? ""}` };
    }
  };

  afterEach(() => {
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("accepts a two-host endpoints list (not a duplicate) with GET / on each host", () => {
    const target = write(
      row(`    endpoints:
      - method: "GET"
        path: "/"
        base_url: "https://api.browser.tinyfish.test"
      - method: "GET"
        path: "/"
        base_url: "https://api.search.tinyfish.test"
`),
    );
    const result = run(target);
    expect(result.out, result.out).toMatch(/OK: all entries valid/);
    expect(result.code).toBe(0);
  });

  it("rejects the same method+base_url+path repeated within one row", () => {
    const target = write(
      row(`    endpoints:
      - method: "GET"
        path: "/"
        base_url: "https://api.tinyfish.test"
      - method: "GET"
        path: "/"
        base_url: "https://api.tinyfish.test"
`),
    );
    const result = run(target);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/endpoints\[1\]: duplicate method\+path/);
  });

  it("rejects the same set of bad values the TypeScript validator rejects", () => {
    const target = write(
      row(`    endpoints:
      - method: "GET"
        path: "/v1/a"
        base_url: "https://api.vendor.test/"
      - method: "GET"
        path: "/v1/b"
        base_url: "https://api.vendor.test?x=1"
      - method: "GET"
        path: "/v1/c"
        base_url: "https://{tenant}.vendor.test"
      - method: "GET"
        path: "/v1/d"
        base_url: "ftp://api.vendor.test"
      - method: "GET"
        path: "/v1/e"
        base_url: null
`),
    );
    const result = run(target);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/endpoints\[0\]\.base_url: expected no trailing slash/);
    expect(result.out).toMatch(/endpoints\[1\]\.base_url: expected no query string, fragment, credentials or whitespace/);
    expect(result.out).toMatch(/endpoints\[2\]\.base_url: expected no "\{\.\.\.\}" placeholders/);
    expect(result.out).toMatch(/endpoints\[3\]\.base_url: expected an absolute https URL with a host/);
    expect(result.out).toMatch(/endpoints\[4\]\.base_url: expected a string \(omit the key when unknown\)/);
  });

  it("rejects http://api.example.com and accepts https://api.example.com (ND-16-merge: https-only, keys are injected at request time)", () => {
    const target = write(
      row(`    endpoints:
      - method: "GET"
        path: "/v1/x"
        base_url: "http://api.example.com"
      - method: "GET"
        path: "/v1/y"
        base_url: "https://api.example.com"
`),
    );
    const result = run(target);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/endpoints\[0\]\.base_url: expected an absolute https URL with a host/);
    expect(result.out).not.toMatch(/endpoints\[1\]\.base_url/);
  });

  it("accepts a path prefix on base_url", () => {
    const target = write(
      row(`    endpoints:
      - method: "GET"
        path: "/v1/x"
        base_url: "https://api.vendor.test/v2"
`),
    );
    const result = run(target);
    expect(result.out, result.out).toMatch(/OK: all entries valid/);
    expect(result.code).toBe(0);
  });
});

describe.skipIf(!python)("build.py round-trips base_url", () => {
  const SCRIPTS_DIR = path.join(REPO_ROOT, "data", "apis", "scripts");

  function runPy(code: string): { code: number; out: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skeletonkey-base-url-build-"));
    try {
      const script = `import sys\nsys.path.insert(0, ${JSON.stringify(SCRIPTS_DIR)})\n${code}`;
      const file = path.join(dir, "run.py");
      fs.writeFileSync(file, script);
      try {
        const out = execFileSync("python3", [file], { encoding: "utf8" });
        return { code: 0, out };
      } catch (error) {
        const failure = error as { status?: number; stdout?: string; stderr?: string };
        return { code: failure.status ?? 1, out: `${failure.stdout ?? ""}${failure.stderr ?? ""}` };
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("emits base_url right after path, and omits the key entirely when absent", () => {
    const result = runPy(`
import build, json

row = {
    "method": "POST", "path": "/", "base_url": "https://api.browser.tinyfish.test",
    "summary": None, "returns": None, "docs_url": None,
}
text_with = "\\n".join(
    ("%s%s: %s" % ("      - " if i == 0 else "        ", k, build.yval(row.get(k))))
    for i, k in enumerate(build.ENDPOINT_KEYS) if not (k == "base_url" and row.get("base_url") is None)
)
assert "base_url: \\"https://api.browser.tinyfish.test\\"" in text_with, text_with
assert text_with.index("path:") < text_with.index("base_url:") < text_with.index("summary:"), text_with

row_no_base = {"method": "GET", "path": "/v1/x", "base_url": None, "summary": None, "returns": None, "docs_url": None}
e = {
    "id": "p", "name": "P", "capability": "c", "category": "llm-models",
    "provider_url": None, "docs_url": None, "access_mode": "own-account",
    "signup": "unknown", "signup_automatable": "unknown", "min_topup": None,
    "billing_unit": None, "free_tier": None, "auth_type": "none",
    "seen_in": ["monid"], "tos_notes": "n", "source_url": "https://monid.ai/tools/p",
    "checked_date": "2026-10-28", "endpoints": [row_no_base],
}
emitted = build.emit_row(e)
assert "base_url" not in emitted, emitted
print("ok-emit")
`);
    expect(result.out, result.out).toMatch(/ok-emit/);
    expect(result.code).toBe(0);
  });

  it("preserves a hand-filled base_url through merge_preserved (endpoints is never computed from raw/)", () => {
    const result = runPy(`
import build

new_row = {"id": "p", "name": "P", "capability": "fresh from raw", "category": "llm-models"}
old_row = {
    "endpoints": [
        {"method": "GET", "path": "/", "base_url": "https://api.browser.tinyfish.test"},
        {"method": "GET", "path": "/", "base_url": "https://api.search.tinyfish.test"},
    ],
}
merged = build.merge_preserved(new_row, old_row)
assert merged["endpoints"][0]["base_url"] == "https://api.browser.tinyfish.test", merged
assert merged["endpoints"][1]["base_url"] == "https://api.search.tinyfish.test", merged
print("ok-preserve")
`);
    expect(result.out, result.out).toMatch(/ok-preserve/);
    expect(result.code).toBe(0);
  });

  it("an explicit base_url: null on the old shard round-trips to the key being omitted after a rebuild", () => {
    const result = runPy(`
import build

new_row = {"id": "p", "name": "P", "capability": "fresh from raw", "category": "llm-models"}
old_row = {"endpoints": [{"method": "GET", "path": "/v1/x", "base_url": None}]}
merged = build.merge_preserved(new_row, old_row)
emitted = build.emit_row({**merged, "name": "P", "capability": "fresh from raw",
    "category": "llm-models", "provider_url": None, "docs_url": None,
    "access_mode": "own-account", "signup": "unknown", "signup_automatable": "unknown",
    "min_topup": None, "billing_unit": None, "free_tier": None, "auth_type": "none",
    "seen_in": ["monid"], "tos_notes": "n", "source_url": "https://monid.ai/tools/p",
    "checked_date": "2026-10-28"})
assert "base_url" not in emitted, emitted
print("ok-null-omit")
`);
    expect(result.out, result.out).toMatch(/ok-null-omit/);
    expect(result.code).toBe(0);
  });
});

describe("the two validators agree (base_url field order, ND-16/ND-20a merge drift check)", () => {
  it("validate.py's ENDPOINT_ROW_KEYS inserts base_url right after path, same as src/apis.ts's known-fields set", () => {
    const pySource = fs.readFileSync(VALIDATE_PY, "utf8");
    const match = /ENDPOINT_ROW_KEYS = \[([^\]]*)\]/.exec(pySource);
    expect(match).not.toBeNull();
    const pyKeys = [...(match?.[1] ?? "").matchAll(/'([^']+)'/g)].map((hit) => hit[1]);
    expect(pyKeys).toEqual([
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

    const tsSource = fs.readFileSync(path.join(REPO_ROOT, "src", "apis.ts"), "utf8");
    // Anchor on the endpoints[] known-fields set specifically (there are many
    // other `const known = new Set([...])` blocks in this file for other
    // optional sub-objects) by requiring method/path/base_url to lead it.
    const anchor = /const known = new Set\(\[\s*"method",\s*"path",\s*"base_url",([^\]]*)\]\);/.exec(tsSource);
    expect(anchor).not.toBeNull();
    const tsKeys = ["method", "path", "base_url", ...[...(anchor?.[1] ?? "").matchAll(/"([^"]+)"/g)].map(
      (hit) => hit[1],
    )];
    expect(tsKeys).toEqual(pyKeys);
  });
});

describe("real shards", () => {
  it("every shipped shard still validates with base_url added to the schema", () => {
    for (const file of fs.readdirSync(SHARD_DIR).filter((name) => name.endsWith(".yaml"))) {
      const { errors } = readShardFile(path.join(SHARD_DIR, file));
      expect(errors, file).toEqual([]);
    }
  });

  it("tinyfish's endpoints on the same host-less path ('/') carry distinct base_url hosts, if filled", () => {
    const { entries } = readShardFile(path.join(SHARD_DIR, "web-scraping.yaml"));
    const tinyfish = entries.find((e) => e.name === "tinyfish");
    expect(tinyfish).toBeDefined();
    const rootPathHosts = (tinyfish?.endpoints ?? [])
      .filter((ep) => ep.path === "/" && typeof ep.base_url === "string")
      .map((ep) => ep.base_url);
    // No duplicate host serves the same bare "/" path for this vendor.
    expect(new Set(rootPathHosts).size).toBe(rootPathHosts.length);
  });
});
