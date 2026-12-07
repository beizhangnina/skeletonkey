/**
 * ND-26: TinyFish hybrid layout -- B's endpoint catalog table (grouped by
 * product, anchor filter tags, no search box) + C's copy-paste prompt and
 * free/paid line + A's sticky Connect card. Scoped to /apis/tinyfish/ only;
 * every other generated page must be byte-for-byte unaffected by this.
 *
 * Round 2 (visual-review fixes): single <table> with full-width group rows
 * (not one table per product), a compact prompt card whose <pre> wraps
 * instead of clipping, compact method/host/path display cells whose
 * `data-copy` carries the full copyable text, and a Connect card with
 * stacked label/value rows instead of a cramped two-column grid.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { REPO_ROOT } from "./helpers/env.js";

let outDir: string;
let tinyfishHtml: string;
let apisCss: string;

beforeAll(() => {
  outDir = fs.mkdtempSync(path.join(os.tmpdir(), "skeletonkey-nd26-out-"));
  execFileSync("python3", ["scripts/build_apis.py", "--out", outDir], {
    cwd: path.join(REPO_ROOT, "site"),
    encoding: "utf8",
  });
  tinyfishHtml = fs.readFileSync(path.join(outDir, "apis", "tinyfish", "index.html"), "utf8");
  apisCss = fs.readFileSync(path.join(REPO_ROOT, "site", "scripts", "apis.css"), "utf8");
}, 60_000);

describe("page structure: breadcrumb, title, FREE badge, updated date, one-line intro", () => {
  it("carries the ap-nd26 body class", () => {
    expect(tinyfishHtml).toMatch(/<body class="apis-page ap-nd26">/);
  });

  it("has the breadcrumb, h1, a FREE cost pill and an updated date ahead of the one-line intro", () => {
    const crumbAt = tinyfishHtml.indexOf('class="ap-crumb"');
    const h1At = tinyfishHtml.indexOf('<h1 class="ap-title">TinyFish</h1>');
    const metaAt = tinyfishHtml.indexOf('class="ap-meta"');
    const ledeAt = tinyfishHtml.indexOf('class="ap-lede"');
    expect(crumbAt).toBeGreaterThan(-1);
    expect(h1At).toBeGreaterThan(crumbAt);
    expect(metaAt).toBeGreaterThan(h1At);
    expect(ledeAt).toBeGreaterThan(metaAt);
    const metaLine = tinyfishHtml.slice(metaAt, ledeAt);
    expect(metaLine).toContain("ap-cost-green");
    expect(metaLine).toContain("FREE");
    expect(metaLine).toMatch(/Updated \d{4}-\d{2}-\d{2}/);
  });
});

describe("no search box; filter tags are plain in-page anchors", () => {
  it("has no <input> anywhere on the page", () => {
    expect(tinyfishHtml).not.toContain("<input");
  });

  it("has one anchor per product group, each pointing at a real id on the page", () => {
    const nav = tinyfishHtml.slice(
      tinyfishHtml.indexOf('class="ap-nd26-filters"'),
      tinyfishHtml.indexOf("</nav>", tinyfishHtml.indexOf('class="ap-nd26-filters"')),
    );
    for (const group of ["search", "fetch", "agent", "browser", "monitor", "account"]) {
      expect(nav, group).toContain(`href="#group-${group}"`);
      expect(tinyfishHtml, group).toContain(`id="group-${group}"`);
    }
  });
});

describe("endpoint catalog: one table, not one per group (Round 2 fix 3)", () => {
  it("has exactly one <table class=\"...ap-nd26-eptable...\"> for the whole catalog", () => {
    expect(tinyfishHtml.split('<table class="ap-table ap-nd26-eptable">').length - 1).toBe(1);
    // the old per-group wrapper is gone
    expect(tinyfishHtml).not.toContain('class="ap-nd26-group"');
  });

  it("has a single <thead> with the five expected column headers", () => {
    expect(tinyfishHtml.split("<thead>").length - 1).toBeGreaterThanOrEqual(1);
    const theadAt = tinyfishHtml.indexOf("<thead>", tinyfishHtml.indexOf("ap-nd26-eptable"));
    const theadEnd = tinyfishHtml.indexOf("</thead>", theadAt);
    const thead = tinyfishHtml.slice(theadAt, theadEnd);
    for (const col of ["Function", "Method &amp; host/path", "Price", "Limit", "Docs"]) {
      expect(thead, col).toContain(`<th scope="col">${col}</th>`);
    }
  });

  it("has a <colgroup> fixing column widths, and six full-width group rows each carrying its anchor id", () => {
    expect(tinyfishHtml).toContain("<colgroup>");
    const groupRows = tinyfishHtml.split('class="ap-nd26-grouprow"').length - 1;
    expect(groupRows).toBe(6);
    for (const group of ["search", "fetch", "agent", "browser", "monitor", "account"]) {
      expect(tinyfishHtml, group).toContain(`<th colspan="5" scope="colgroup" id="group-${group}">`);
    }
  });

  it("every call cell shows a compact protocol-stripped host/path, but data-copy carries the full method+URL", () => {
    expect(tinyfishHtml).toContain('<span class="ap-nd26-url">api.search.tinyfish.ai/</span>');
    expect(tinyfishHtml).toContain('data-copy="GET https://api.search.tinyfish.ai/"');
    expect(tinyfishHtml).toContain('data-copy="POST https://agent.tinyfish.ai/v1/automation/run-sse"');
    // the display text never contains the protocol
    const urls = [...tinyfishHtml.matchAll(/<span class="ap-nd26-url">([^<]*)<\/span>/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) expect(u, u).not.toMatch(/^https?:\/\//);
  });

  it("the copied text (data-copy) carries no query string (the data has no parameter names)", () => {
    const copies = [...tinyfishHtml.matchAll(/data-copy="((?:GET|POST|DELETE) https:\/\/[^"]*)"/g)].map((m) => m[1]);
    expect(copies.length).toBeGreaterThan(0);
    for (const c of copies) expect(c, c).not.toContain("?");
  });

  it("one copy button per call cell", () => {
    const callCells = tinyfishHtml.split('class="ap-nd26-callcell"').length - 1;
    const copyButtonsInCells = tinyfishHtml.split('class="copy ap-nd26-copybtn"').length - 1;
    expect(callCells).toBeGreaterThan(0);
    expect(copyButtonsInCells).toBe(callCells);
  });
});

describe("copy-paste prompt: compact, wraps instead of clipping (Round 2 fix 1+2)", () => {
  it("has a prompt section with a copyable <pre> and the site's own .copy button", () => {
    const section = tinyfishHtml.slice(
      tinyfishHtml.indexOf('class="ap-card ap-nd26-prompt"'),
      tinyfishHtml.indexOf("</section>", tinyfishHtml.indexOf('class="ap-card ap-nd26-prompt"')),
    );
    expect(section).toContain("Copy-paste prompt for your agent");
    expect(section).toContain("<pre>");
    expect(section).toMatch(/<button class="copy" type="button" data-copy/);
  });

  it("the full prompt sentence is present, uncut, in the markup", () => {
    expect(tinyfishHtml).toContain(
      "Use SkeletonKey to call TinyFish for me: register it locally if it is not set up yet, " +
        "then search the web, fetch a URL, or run a browser agent, whichever fits what I asked.",
    );
  });

  it("apis.css makes the prompt's <pre> wrap instead of clipping, and floats the copy button in the corner", () => {
    expect(apisCss).toMatch(/\.ap-nd26-prompt \.code pre \{[^}]*white-space:\s*pre-wrap/);
    expect(apisCss).toMatch(/\.ap-nd26-prompt \.code pre \{[^}]*overflow-wrap:\s*anywhere/);
    expect(apisCss).toMatch(/\.ap-nd26-prompt \.code \.copy \{[^}]*position:\s*absolute/);
  });

  it("states Search/Fetch are free and Agent/Browser/Monitor's real per-unit prices, with no invented figures", () => {
    const note = tinyfishHtml.slice(
      tinyfishHtml.indexOf('class="ap-nd26-pricenote"'),
      tinyfishHtml.indexOf("</p>", tinyfishHtml.indexOf('class="ap-nd26-pricenote"')),
    );
    expect(note).toMatch(/free/i);
    expect(note).toContain("$0.016 per step");
    expect(note).toContain("$0.002 per minute");
    expect(note).toContain("$0.005 per check");
  });
});

describe("other routes: name and link only, no price", () => {
  it("the routes section lists Direct and Monid with no Price column and no dollar figure", () => {
    const section = tinyfishHtml.slice(
      tinyfishHtml.indexOf('<section class="ap-card" id="routes">'),
      tinyfishHtml.indexOf("</section>", tinyfishHtml.indexOf('<section class="ap-card" id="routes">')),
    );
    expect(section).toContain("Direct");
    expect(section).toContain("Monid");
    expect(section).not.toContain('data-label="Price"');
    expect(section).not.toMatch(/\$[\d.]/);
  });
});

describe("Connect card: sidebar, sticky on wide screens, falls under the header on narrow ones", () => {
  it("the Connect card sits inside the ap-nd26-side aside, which is the layout's first child", () => {
    const layoutAt = tinyfishHtml.indexOf('class="ap-nd26-layout"');
    const asideAt = tinyfishHtml.indexOf("<aside", layoutAt);
    const mainAt = tinyfishHtml.indexOf('class="ap-nd26-main"', layoutAt);
    expect(asideAt).toBeGreaterThan(layoutAt);
    expect(asideAt).toBeLessThan(mainAt);
    const aside = tinyfishHtml.slice(asideAt, mainAt);
    expect(aside).toContain('id="connect"');
    expect(aside).toContain("Hosts");
    expect(aside).toContain("Auth");
    expect(aside).toContain("Requirements");
    expect(aside).toMatch(/Card:\s*No/);
    expect(aside).toMatch(/Phone:\s*No/);
    expect(aside).toMatch(/Official docs/);
    expect(aside).toMatch(/Sign up/);
  });

  it("each host is its own compact, protocol-stripped line (Round 2 fix 5)", () => {
    expect(tinyfishHtml).toContain('<span class="ap-nd26-hostname">Search</span><code>api.search.tinyfish.ai</code>');
    expect(tinyfishHtml).not.toMatch(/ap-nd26-hostname">Search<\/span><code>https:\/\//);
  });

  it("apis.css stacks the sidebar's dt above its dd instead of the generic two-column grid", () => {
    expect(apisCss).toMatch(/\.ap-nd26-side \.ap-dl \{[^}]*grid-template-columns:\s*1fr/);
  });

  it("the sidebar column is widened to 22-24rem", () => {
    const m = apisCss.match(/ap-nd26-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*(\d+(?:\.\d+)?)rem/);
    expect(m, "grid-template-columns rem value").toBeTruthy();
    const rem = Number(m![1]);
    expect(rem).toBeGreaterThanOrEqual(22);
    expect(rem).toBeLessThanOrEqual(24);
  });
});

describe("375px: table scrolls horizontally in its own container, chosen over stacking (Round 2 fix 6)", () => {
  it("apis.css keeps .ap-nd26-eptable a real table below 639px, overriding the generic .ap-table stacking", () => {
    const mobileBlock = apisCss.slice(apisCss.indexOf("max-width: 639px) {\n  .ap-nd26 .ap-scroll"));
    expect(mobileBlock).toMatch(/\.ap-nd26-eptable \{\s*display:\s*table/);
    expect(mobileBlock).toMatch(/overflow-x:\s*auto/);
  });

  // Round 3 fix (Bug 2): `tbody { display: table }` spawns an anonymous
  // nested table that ignores the outer <colgroup> and lays out its rows
  // with auto (content-based) column widths -- this is what squeezed
  // Function/Limit toward 0 while nowrap columns ballooned, producing
  // one-char-per-line text. `table-row-group` is the only value that keeps
  // the tbody inside the outer table's own table-layout: fixed sizing.
  it("sets the eptable's tbody to table-row-group below 639px, never display: table", () => {
    const mobileBlock = apisCss.slice(apisCss.indexOf("max-width: 639px) {\n  .ap-nd26 .ap-scroll"));
    const tbodyRuleAt = mobileBlock.indexOf(".ap-nd26-eptable tbody");
    expect(tbodyRuleAt).toBeGreaterThan(-1);
    const tbodyRule = mobileBlock.slice(tbodyRuleAt, mobileBlock.indexOf("}", tbodyRuleAt) + 1);
    expect(tbodyRule).toMatch(/display:\s*table-row-group/);
    expect(tbodyRule).not.toMatch(/display:\s*table\s*;/);
  });
});

describe("endpoint table columns stay fixed-width under real content (Round 3 fixes for Bug 1 + Bug 2)", () => {
  it("the eptable and every cell clip overflow instead of painting into the next column (Bug 1)", () => {
    expect(apisCss).toMatch(/\.ap-nd26-eptable td, \.ap-nd26 \.ap-nd26-eptable th \{ overflow: hidden; \}/);
  });

  it("the call cell wraps instead of forcing a single nowrap line that can overflow its column", () => {
    expect(apisCss).toMatch(/\.ap-nd26-callcell \{[^}]*flex-wrap:\s*wrap/);
    expect(apisCss).toMatch(/\.ap-nd26-callcell code \{[^}]*white-space:\s*normal/);
  });

  it("Function/Limit text can break words, so a too-narrow column wraps instead of overflowing", () => {
    expect(apisCss).toMatch(/\.ap-nd26-fn-name \{[^}]*overflow-wrap:\s*break-word/);
    expect(apisCss).toMatch(/\.ap-nd26-fn-line \{[^}]*overflow-wrap:\s*break-word/);
  });
});

describe("endpoint table: desktop fits the main column with no scroll, mobile keeps the wide scrollable table (Round 4 fix)", () => {
  function mediaBlock(css: string, query: string): string {
    const at = css.indexOf(query);
    expect(at, query).toBeGreaterThan(-1);
    const braceAt = css.indexOf("{", at);
    let depth = 0;
    for (let i = braceAt; i < css.length; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}") {
        depth--;
        if (depth === 0) return css.slice(braceAt + 1, i);
      }
    }
    throw new Error(`unterminated media block for ${query}`);
  }

  it("has no unconditional (or desktop-only) min-width on .ap-nd26-eptable -- the old 60.5rem forced a scrollbar on every desktop width", () => {
    const unconditional = apisCss.slice(0, apisCss.indexOf("@media (max-width: 899px)"));
    expect(unconditional).toMatch(/\.ap-nd26-eptable \{[^}]*\}/);
    expect(unconditional).not.toMatch(/\.ap-nd26-eptable \{[^}]*min-width/);
  });

  it("at >=900px (the two-column breakpoint), the eptable drops its min-width and sizes columns by percentage summing to 100%", () => {
    const block = mediaBlock(apisCss, "@media (min-width: 900px)");
    const eptableRule = block.match(/\.ap-nd26-eptable \{[^}]*\}/);
    if (block.includes("ap-nd26-eptable")) {
      expect(eptableRule, "eptable rule inside min-width: 900px").toBeTruthy();
      expect(eptableRule![0]).toMatch(/min-width:\s*0/);
    }
    let total = 0;
    for (const col of ["fn", "call", "price", "limit", "docs"]) {
      const m = block.match(new RegExp(`\\.ap-nd26-col-${col} \\{ width: ([\\d.]+)%; \\}`));
      expect(m, col).toBeTruthy();
      total += Number(m![1]);
    }
    expect(total).toBe(100);
  });

  it("below 900px, the eptable keeps the old 60.5rem min-width and absolute (rem/px) column widths so it scrolls instead of squeezing", () => {
    const block = mediaBlock(apisCss, "@media (max-width: 899px)");
    expect(block).toMatch(/\.ap-nd26-eptable \{ min-width: 60\.5rem; \}/);
    for (const col of ["fn", "call", "price", "limit", "docs"]) {
      const m = block.match(new RegExp(`\\.ap-nd26-col-${col} \\{ width: ([^;]+); \\}`));
      expect(m, col).toBeTruthy();
      expect(m![1], col).toMatch(/^[\d.]+(rem|px)$/);
    }
  });

  it("Price can wrap onto a second line instead of being clipped (no more nowrap on the Price column)", () => {
    const priceRule = apisCss.match(/\.ap-nd26-eptable td:nth-child\(3\) \{[^}]*\}/);
    expect(priceRule).toBeTruthy();
    expect(priceRule![0]).not.toMatch(/white-space:\s*nowrap/);
  });

  it("Limit uses the micro font size and can break words", () => {
    const limitRule = apisCss.match(/\.ap-nd26-eptable td:nth-child\(4\) \{[^}]*\}/);
    expect(limitRule).toBeTruthy();
    expect(limitRule![0]).toMatch(/font-size:\s*var\(--f--2\)/);
    expect(limitRule![0]).toMatch(/overflow-wrap:\s*break-word/);
  });
});

describe("dead CSS cleanup (spec step 7): ND-22/ND-20c classes no longer emitted are gone from apis.css", () => {
  it("ap-nd20c-docs survives (still emitted by ep_docs_cell); everything else from ND-22/ND-20c is gone", () => {
    expect(apisCss).toContain(".ap-nd20c-docs");
    for (const dead of [".ap-nd22-group", ".ap-nd22-row", ".ap-nd20c-eptable", ".ap-nd20c-does", ".ap-nd20c-limit", ".ap-nd20b-purpose strong"]) {
      expect(apisCss, dead).not.toContain(dead);
    }
    const buildSrc = fs.readFileSync(path.join(REPO_ROOT, "site", "scripts", "build_apis.py"), "utf8");
    for (const dead of ["ap-nd22", "ap-nd20c-eptable", "ap-nd20b-purpose"]) {
      expect(buildSrc, dead).not.toContain(dead);
    }
  });
});

describe("apis.css: new rules are scoped under body.ap-nd26, no existing selector rewritten", () => {
  it("every ap-nd26- rule is scoped under .ap-nd26", () => {
    for (const line of apisCss.split("\n")) {
      if (line.includes(".ap-nd26-") && line.includes("{")) {
        expect(line, line).toMatch(/\.ap-nd26(\s|\.)/);
      }
    }
  });
});

describe("isolation: every other vendor/aggregator page is untouched", () => {
  const OTHER_SLUGS = ["exa", "kroger", "agentline"];

  it("no other vendor page carries the ap-nd26 class or any ap-nd26- element", () => {
    for (const slug of OTHER_SLUGS) {
      const html = fs.readFileSync(path.join(outDir, "apis", slug, "index.html"), "utf8");
      expect(html, slug).toMatch(/<body class="apis-page">/);
      expect(html, slug).not.toContain("ap-nd26");
    }
  });

  it("the Glasser aggregator page carries no ap-nd26 class either", () => {
    const html = fs.readFileSync(path.join(outDir, "apis", "aggregators", "glasser", "index.html"), "utf8");
    expect(html).not.toContain("ap-nd26");
  });

  it("rebuilding a second time produces byte-identical apis/ output (deterministic, no drift)", () => {
    const outDir2 = fs.mkdtempSync(path.join(os.tmpdir(), "skeletonkey-nd26-out2-"));
    execFileSync("python3", ["scripts/build_apis.py", "--out", outDir2], {
      cwd: path.join(REPO_ROOT, "site"),
      encoding: "utf8",
    });
    const tinyfishHtml2 = fs.readFileSync(path.join(outDir2, "apis", "tinyfish", "index.html"), "utf8");
    expect(tinyfishHtml2).toBe(tinyfishHtml);
    for (const slug of OTHER_SLUGS) {
      expect(fs.readFileSync(path.join(outDir2, "apis", slug, "index.html"), "utf8")).toBe(
        fs.readFileSync(path.join(outDir, "apis", slug, "index.html"), "utf8"),
      );
    }
    fs.rmSync(outDir2, { recursive: true, force: true });
  });
});
