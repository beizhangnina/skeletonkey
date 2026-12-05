# SkeletonKey — the master key for your agents

**Just-in-time API access, so your agents stop hitting walls.** An agent that
needs a paid API shouldn't stall waiting for you to go sign up, make a key, and
paste it somewhere. It asks SkeletonKey, gets access at the moment it needs it,
and calls the API through a proxy that attaches the credential on the way out.

A local-only vault for your own API keys, plus a loopback proxy that injects
them for you and an MCP server your agent can talk to. Your agents and scripts
call the proxy; the proxy holds the keys. Nothing is uploaded anywhere, there is
no account, and there is no server component.

Status: **v0.3 — zero-knowledge foundation.** TypeScript, Node 22+, MIT licensed. Repo:
[`beizhangnina/skeletonkey`](https://github.com/beizhangnina/skeletonkey) (public, MIT).

The public website at [skeletonkey.run](https://skeletonkey.run) lives in [`site/`](site/).

v0.3 adds the pieces that keep a secret away from the model entirely: a
**trusted runner** process that holds the secrets, **async approvals** the human
decides outside the agent's context, a **spend policy** that starts at $0, a
**Secure Input Popup** on localhost for the values that must never pass through
an AI, and a **kill switch** that stops the proxy and the runner at once. See
[What v0.3 adds](#what-v03-adds).

## Why

**You should not have to sign up for a key-aggregator service to let your agent
use a paid API.**

The current shape of that problem: you want your agent to scrape a site, or
embed a corpus, or read some social data. The agent needs a key. So you either
go and sign up yourself, create the key, and paste it into an `.env` file — or
you hand the whole problem to an aggregator that holds a credential on your
behalf and bills you for the privilege.

The alternative this repo is built around: **your own agent plus your own
key broker is enough.**

1. The agent **finds** the right API — `find_api("web scraping")` against a
   local index.
2. It gets **access just-in-time** — `request_access(...)` either hands back a
   proxy URL for a key you already have, or a signup plan the agent walks with
   its *own* browser and its *own* email connector. **A human confirms the final
   step**: payment and terms acceptance, always.
3. It **calls the API through the proxy** and never holds the key.

The key stays in your vault. The billing relationship stays yours. There is no
SkeletonKey account, no SkeletonKey server, and no network traffic other than the
upstream call your agent asked for.

The full statement of intent, with three worked end-to-end scenarios and an
honest per-step split of what v0.1 automates versus what a human still does, is
in [docs/v0.1-acceptance.md](docs/v0.1-acceptance.md).

## The problem it solves today

Once you start wiring personal automation to paid APIs, keys end up everywhere:

- pasted into `.env` files that get copied between projects and sometimes committed,
- exported in shell profiles, where every process you run can read them,
- handed to an agent or script that then has your raw credential for as long as it runs,
- forgotten: a key for a service you stopped using six months ago is still live and still billable.

The separate annoyance is bookkeeping. You cannot easily answer "which key did
that call use", "how many calls did this key make this week", or "which keys have
I not used at all".

SkeletonKey addresses both with four pieces:

1. **A vault** holding the secrets — Bitwarden, 1Password, your OS keychain, or an encrypted file.
2. **`keys.yaml`**, a metadata index with **no secret values** — alias, platform, domain, which header to inject, when it was created, when it was last used, whether it is disabled.
3. **A local proxy** that injects the right header by destination domain and writes one SQLite ledger row per call.
4. **An MCP server** so an agent can find APIs, request access, and read spend — with no tool that can return a key.

Your code never sees the key. It sends a request to `127.0.0.1` without any
credential, and the proxy attaches the credential on the way out.

## What v0.3 adds

The agent-facing surface is unchanged in spirit — it still cannot see a key —
but everything that *does* touch a secret now lives in a second process.

| Piece | What it is | Where |
| --- | --- | --- |
| **Trusted runner** | A separate process (`skeletonkey runner`, or the `skeletonkey-runner` binary) that holds the `bw` session, anything the ladder resolves, and anything typed into the Secure Input Popup. The MCP server talks to it over loopback with a token from `runner.json` and gets back opaque ids and statuses. Its API has **no verb that returns a secret value**. | `src/runner/` |
| **Async approvals** | `request_access` no longer waits on anything in the chat: the runner raises an OS notification (`notify-send` / `osascript`, best effort) plus a page at `http://127.0.0.1:8788/approve/<id>`. The agent gets `{request_id, status: "pending_approval"}` and polls `access_status`. | `src/requests.ts` |
| **Secret resolution ladder** | Bitwarden → bound inbox → Secure Input Popup, stopping at the first rung that answers, behind one interface per rung. `bw` is driven through `child_process` and is faked in the tests. | `src/secrets/` |
| **Bitwarden account lookup** | `init` and the first secret use detect whether `bw` is installed, logged in and unlocked, and whether it is logged in **as the bound email** — then print the exact commands the *human* runs (`bw login <bound email>`, `export BW_SESSION="$(bw unlock --raw)"`). Vendor accounts you made yourself are found by **bound email + vendor domain**. SkeletonKey never asks for, reads, or passes on your master password. | `src/vault/bw-account.ts` |
| **Secure Input Popup** | A localhost-only page for a card number, a CVV, a password, or an OTP. It shows the vendor domain and the **verified origin**, masks the field, and sends the value to the runner only — never to the agent, a log, or the page's own response. | `src/secrets/popup.ts` |
| **Domain allowlist** | Built from the API index plus the keys already in the vault. A secret is filled only on an allowlisted origin, over https; a lookalike domain is refused before any rung of the ladder is asked, and the human is told. | `src/allowlist.ts` |
| **Spend policy** | `policy.yaml`: one global monthly cap plus per-vendor caps, **both $0 by default with no preset numbers**. The first paid action raises an approval asking the human to set them. Caps move only from the approval page or `skeletonkey policy set`. | `src/policy.ts` |
| **Payment submit gate** | A `payment` approval carries an exact amount, and the caps are checked **twice**: once when the approval is raised, and again in the runner immediately before the submit, against a freshly read `policy.yaml` and a freshly read ledger. If a cap was lowered or the ledger grew in between, the submit is blocked, the stale approval is **voided**, and a new approval is raised for the human. v0.3 still submits nothing itself — the default submitter is a human handoff — but every future submit path has to come through this gate. | `src/payments.ts` |
| **`cancel_request`** | An agent may disable a key and cancel its own request. It may never enable a key or raise a cap — there is no tool, and no runner verb, that can. | `src/mcp.ts` |
| **Log redaction** | One utility applied to every log line, the ledger's text columns, the request store, and **every MCP response**. Two layers: values this process has loaded, plus secret *shapes* (card numbers by Luhn, `sk-`-style keys, bearer tokens, `password=` assignments). | `src/redact.ts` |
| **Kill switch** | `skeletonkey disable --all` disables every key, writes the flag both processes read, voids every pending approval, and closes any open Secure Input Popup. The proxy then answers `403 {"error":"kill_switch"}` locally. Only a human clears it, with `skeletonkey resume`. | `src/killswitch.ts` |
| **`init` auto-registration** | `skeletonkey init` registers the MCP server and installs the skill for **Claude Code and Codex only**, after showing the diff. Idempotent, and it never rewrites a config it cannot parse or an entry you wrote yourself. | `src/agents/register.ts` |

Deliberately **not** in v0.3:

- **No automated vendor signup.** `src/signup/types.ts` ships the interfaces and
  the honest default (every vendor is a human handoff). Playbooks for Apify,
  TikHub, Apollo and DropLeads land in v0.5.
- **No crypto rails.** Fiat only (D6). There is no stablecoin or wallet code
  anywhere here, and nothing pays for anything over a crypto rail. The index
  records no crypto-payment field, and the router has no crypto route to
  report — not even as an observation about a vendor. The route set is exactly
  `direct`, `aggregator:<name>` and `unknown`.
- **No virtual cards.** One card in Bitwarden, plus SkeletonKey's own caps and
  approvals.
- **No inbox reader yet.** The bound-inbox rung exists with its filter rules
  (vendor sender domain, time window) and reports "nothing is bound" until v0.5.
  It never asks the agent to read the mailbox in its place.
- **An interactive `init`.** `skeletonkey init` at a terminal is a six-step
  wizard — bound email, Bitwarden, inbox (coming soon), spend caps, card,
  agent registration — ticking each step off as it completes. **Only the email
  is required**; everything else can be deferred, and the closing summary
  prints the exact command that finishes each deferred item. `--yes` or a
  non-TTY stdin keeps the old flags-only path for CI. See
  [the init wizard](#the-init-wizard).
- **Published to npm** as `@dormy/skeletonkey`, so `npx -y
  @dormy/skeletonkey init` is the whole install (D9).

### Try v0.3 locally

Three terminals, no vendor account, no card:

```bash
npm i -g @dormy/skeletonkey
# or prefix every command below with `npx -y @dormy/skeletonkey`

# 1. set up, and register with Claude Code / Codex (shows a diff first).
#    `skeletonkey init` on its own runs the six-step wizard; the flags here
#    answer every step, so the demo is reproducible.
skeletonkey init --email apis@example.com --backend encrypted-file --yes

# 2. the trusted runner: approvals, caps, secure input, secrets
skeletonkey runner
#   approvals:    http://127.0.0.1:8788/
#   agent API:    http://127.0.0.1:8788/v1/...  (token in ~/.skeletonkey/runner.json)

# 3. the proxy, as before
skeletonkey proxy
```

Then, as the agent would:

```bash
# No key for this vendor, so the runner raises an approval and hands back an id.
#   (through the MCP server in a real agent; this is the same code path)
skeletonkey requests        # what is waiting for you
skeletonkey policy show     # every cap is $0 until you say otherwise
```

Open `http://127.0.0.1:8788/` in a browser: the approval page shows the vendor,
the terms link, what is shared (the bound email), whether payment is expected,
and two cap fields with **no numbers filled in**. Approve it and the agent's
`access_status` turns into `needs_human` with the reason `no_playbook` — which is
the honest state of v0.3, and exactly what a captcha will look like in v0.5.

To see the kill switch:

```bash
skeletonkey disable --all   # every key off, approvals voided, proxy refuses
curl -s http://127.0.0.1:8787/api.openai.com/v1/models   # 403 kill_switch
skeletonkey resume          # human-only
```

## Install

Published as **[`@dormy/skeletonkey`](https://www.npmjs.com/package/@dormy/skeletonkey)**
— scoped, because npm blocks the unscoped `skeletonkey` as too similar to the
existing `skeleton-key` package. The one-liner needs no global install and no
clone:

```bash
npx -y @dormy/skeletonkey init
```

That runs the [init wizard](#the-init-wizard) and registers the MCP server with
Claude Code and Codex. Or install it globally, which puts `skeletonkey`, `skk`
(the same CLI, shorter to type) and `skeletonkey-runner` on your `PATH`:

```bash
npm i -g @dormy/skeletonkey
skeletonkey init
```

Use a writable npm global prefix rather than `sudo`: `npm config set prefix
~/.npm-global`, then put `~/.npm-global/bin` on `PATH`.

### Quick start: five steps (v0.4)

No SkeletonKey account and no SkeletonKey server: everything below runs on
your machine, and no key is ever shown to an agent.

1. **Install and set up.** Sets a local passphrase-protected vault and
   registers the MCP server and skill with Claude Code and Codex.

   ```bash
   npx -y @dormy/skeletonkey init
   ```

2. **Find an API.** Browse [skeletonkey.run](https://skeletonkey.run), ask your
   agent (it calls the `find_api` MCP tool), or search the bundled index:

   ```bash
   skeletonkey apis show "web scraping"
   ```

3. **Get a vendor account and bind its key.** `signup start` opens the
   vendor's own signup page and lists the steps only you can do (captcha,
   terms, payment); `signup complete` reads the key from a hidden prompt and
   stores it in the vault. Already have a key? Use `account add --store-key`.

   ```bash
   skeletonkey signup start apify
   # ... finish signup and create the key in your browser ...
   skeletonkey signup complete apify
   # or, for a key you already have:
   skeletonkey account add apify-main --vendor apify --store-key --domain api.apify.com
   ```

4. **Use it without the agent ever seeing it.** Either call through the local
   proxy, which injects the key per request, or run a command with the key in
   its environment and its output redacted:

   ```bash
   skeletonkey proxy --port 8787
   curl http://127.0.0.1:8787/api.apify.com/v2/users/me
   # or
   skeletonkey run --env APIFY_TOKEN=vault://apify-main -- <your command>
   ```

5. **Check weekly.** Compares each account's official usage API with the local
   ledger and flags invalid keys; alerts are a local OS notification plus a
   redacted report on this machine (no email). SkeletonKey never installs a
   schedule; `monitor install-help` prints cron/launchd/systemd snippets.

   ```bash
   skeletonkey monitor run
   skeletonkey monitor report --latest
   ```

See [Signup (ND-2)](#signup-nd-2), [Accounts (ND-1)](#accounts-nd-1) and
[Weekly monitor (ND-5)](#weekly-monitor-nd-5) for every flag and exit code.

### Register the MCP server by hand

`skeletonkey init` and `skeletonkey register` write both of these for you, after
showing a diff. If you would rather do it yourself:

**Claude Code** — `mcp` is the stdio MCP server subcommand:

```bash
claude mcp add skeletonkey -- npx -y @dormy/skeletonkey mcp
# user scope, so every project sees it:
claude mcp add skeletonkey -s user -- npx -y @dormy/skeletonkey mcp
```

**Codex** — add to `~/.codex/config.toml`:

```toml
[mcp_servers.skeletonkey]
command = "npx"
args = ["-y", "@dormy/skeletonkey", "mcp"]
```

Then drop the skill in so the agent knows the workflow and not just the tool
list — see [Use with Codex / Claude Code](#use-with-codex--claude-code).

### From a source checkout

```bash
git clone https://github.com/beizhangnina/skeletonkey.git
cd skeletonkey
npm install
npm run build
npm link            # optional: puts `skeletonkey`, `skk` and `skeletonkey-runner` on your PATH
```

To install exactly what would be published, without publishing anything:

```bash
npm pack && npm install -g ./dormy-skeletonkey-0.4.0.tgz
```

`npm pack` rebuilds `dist/` first. The tarball carries compiled JavaScript and
declarations, the API catalogs, the skill, the docs, the README and the LICENSE;
raw catalog downloads, catalog build scripts, sources, source maps and tests are
excluded. `npm run test:pack` asserts exactly that, then installs the tarball in
a temp prefix and runs `--help` for all three bins.

If anything goes wrong, the [install troubleshooting table](#install-troubleshooting)
covers the usual causes (Node too old, `EACCES` on a global install, `bw` not
installed/not logged in/locked, port 8787 busy, MCP server not showing up).

### The init wizard

At a terminal, `skeletonkey init` is a six-step wizard that ticks each step off
as it completes. **Step 1 is the only required one** — there is nothing to file
vendor accounts under without an email — and every other step can be deferred
without ending the run:

| Step | Required? | What it does |
| --- | --- | --- |
| **1. Email** | **yes** | Picks the **bound email** — the address every vendor account, password reset and billing notice is filed under, and the one vendor lookups match on. A brand-new address used only for API signups is recommended out loud; `+aliases` (`apis+tikhub@…`) then tell you who leaked it. A malformed answer is re-asked, not accepted. |
| **2. Bitwarden** | no, recommended | Detects the `bw` CLI. Missing? It prints the install commands. No Bitwarden account? It opens <https://vault.bitwarden.com/#/register> (best effort, and always prints the URL) and you sign up yourself. Then it hands you `bw login <bound email>` and `export BW_SESSION="$(bw unlock --raw)"` to run **in your own terminal**, re-checks `bw status` when you press Enter, and ticks. Not ready? Three ways on: **set it up now** (Enter re-checks), **use the `encrypted-file` vault instead** (AES-256-GCM under `SKELETONKEY_HOME`, nothing to install), or **skip for now**. The last two finish `init`. |
| **3. Inbox connect** | not available | Says "coming soon" (v0.5) and skips. Until then the runner asks you for an OTP in its Secure Input Popup; no agent is asked to read your mail. |
| **4. Spend caps** | no | Asks for a global monthly cap and any per-vendor caps. Blank keeps the **$0** default, `skip` skips the step — and skipped means **every cap stays at $0**, so nothing can be spent. Written through the same human-only writer `skeletonkey policy set` uses, recorded as `cli`. |
| **5. Card** | no | Explains how to create a card item named exactly `skeletonkey: card` **in Bitwarden's own app**, then checks only that an item with that name exists. The number, CVV and expiry are never read, printed or logged. v0.3 pays for nothing, so skipping costs nothing. |
| **6. Agents** | no | Registers the MCP server and the skill with Claude Code and Codex, after showing a diff. `--no-register`, or declining the diff, defers it. |

It ends with a summary split into **Set up** and **Deferred**, where each
deferred line is followed by the exact command that finishes it:

```
  Deferred -- not required now; under each line is the command that finishes it
    ! bitwarden   the `bw` CLI is logged in but locked
        skeletonkey bitwarden status
    — spend caps  every cap is still $0, so nothing can be spent
        skeletonkey policy set --global <usd>
    — card        not checked -- create "skeletonkey: card" in Bitwarden when you want payments
        skeletonkey init --force
```

The only path that still **refuses** to finish when `bw` is unusable is the
explicit non-interactive one (`--backend bitwarden` with no TTY, where there is
no human to ask): it exits non-zero, writes nothing, and prints both ways past
itself. Full detail, including every skip path and that boundary:
[docs/init-wizard.md](docs/init-wizard.md). Inbox connect is listed separately as coming soon;
every deferred setup item has an existing follow-up command. Declining agent
registration defers it with `skeletonkey register`.

**SkeletonKey never asks for your Bitwarden master password**, and there is no
step at which it could: `bw login` and `bw unlock` are commands *you* run, and
the only thing that crosses back is the `BW_SESSION` you export. A test asserts
that the wizard refuses to put any question containing "password", "passphrase",
"CVV", "card number", "API key" or "secret" to a human.

Every flag still works, and anything you pass is treated as already answered:

```bash
skeletonkey init --email apis@example.com --backend bitwarden   # steps 1-2 answered
skeletonkey init --no-register                                  # skip step 6
skeletonkey init --email apis@example.com --backend encrypted-file --yes
```

`--yes`, or any run where **stdin is not a terminal** (CI, a pipe, a script),
takes the old straight-line path instead: no wizard, no questions, `--email` and
`--backend` required. That path is unchanged in 0.3.

## Install troubleshooting

`npx -y @dormy/skeletonkey init` is the install — see [Install](#install).
These are the things that actually go wrong:

| Symptom | Cause | Fix |
| --- | --- | --- |
| `SyntaxError: Unexpected token` on startup, or `node:sqlite` not found | **Node too old.** SkeletonKey needs **Node 22.5+** for the built-in `node:sqlite`. | `node --version`, then install Node 22.5 or newer (`nvm install 22`). The `engines` field refuses older versions on install. |
| `EACCES: permission denied, mkdir '/usr/local/lib/node_modules'` | A **global npm install** without permission to write the global prefix. | Do not install globally: run `npx -y @dormy/skeletonkey init`, which needs no global prefix. If you want a global install, set a user prefix: `npm config set prefix ~/.npm-global` and add `~/.npm-global/bin` to `PATH`. Never `sudo npm install -g`. |
| `Bitwarden is not ready: the `bw` CLI was not found on PATH` | The **Bitwarden CLI is not installed**. | Follow the install lines SkeletonKey prints (`npm install -g @bitwarden/cli`, `brew install bitwarden-cli`, `snap install bw`, or <https://bitwarden.com/help/cli/>), or run `skeletonkey init --backend encrypted-file`, which needs nothing. |
| `Bitwarden is not ready: ... not logged in` | `bw` is installed but **not logged in**. | `bw login <your bound email>` in your own terminal. SkeletonKey never logs in for you and never sees your master password. |
| `Bitwarden is not ready: ... logged in but locked` | Logged in but **locked**; the session is a human action. | `export BW_SESSION="$(bw unlock --raw)"` in the shell you run SkeletonKey from, then retry. The runner holds that session in memory only. |
| `` `bw` is logged in as ..., not the bound email ... `` | The vault is unlocked, but as a **different account** than `email:` in `config.yaml`. Vendor accounts are looked up by the bound email, so lookups would miss. | Either `bw logout` and `bw login <bound email>`, or change `email:` in `config.yaml` to the account you actually use. `skeletonkey bitwarden status` shows both sides. |
| `EADDRINUSE: address already in use 127.0.0.1:8787` | **Port 8787 is busy** (often an older `skeletonkey proxy`). | `lsof -nP -iTCP:8787 -sTCP:LISTEN` (or `ss -ltnp | grep 8787`) and stop it, or pick another port: `skeletonkey proxy --port 8799` and set `proxy.port` in `config.yaml`. The runner's own port is `8788`: `skeletonkey runner --port 8799`. |
| The ladder falls straight through to the popup | Expected when `bw` is **locked, missing, or has no card item**. The runner says which in its log. | Unlock `bw`, or store a card item named `skeletonkey: card`. The popup is the designed fallback, not a failure. |
| **MCP server not showing in Claude Code or Codex** | The config was written before the agent started, the agent was not restarted, or you registered into a different home. | Re-run **`skeletonkey register`** (or `skeletonkey init`), then restart the agent. `skeletonkey register --dry-run` prints exactly which files it would touch. Check `~/.claude.json` has `mcpServers.skeletonkey` and `~/.codex/config.toml` has `[mcp_servers.skeletonkey]`. Claude Code and Codex are the only supported agents. |
| `register` says "already defines [mcp_servers.skeletonkey]" and changes nothing | You (or `codex mcp add`) wrote that entry by hand. **Yours wins.** | Nothing to do, unless the command inside it is wrong — edit it yourself, or delete it and re-run `skeletonkey register`. |
| Approval page says "This page is served to localhost only" | Reached over a hostname that is not loopback (a tunnel, a reverse proxy). | Open it as `http://127.0.0.1:8788/...` on the same machine. The approval and secure-input pages are loopback-only by design. |
| Agent says `runner_unavailable` | The **runner is not running**; it is the only thing that can hold a secret or raise an approval. | `skeletonkey runner` (or `skeletonkey-runner`). The MCP server finds it through `~/.skeletonkey/runner.json`. |
| Every call returns `403 {"error":"kill_switch"}` | The **kill switch is engaged**. | `skeletonkey resume`, then `skeletonkey enable <alias>` for each key you want back. Two separate switches, on purpose. |

## Prerequisites

### Required

| | What | Notes |
| --- | --- | --- |
| **Node** | Node.js **22.5 or newer** | Uses the built-in `node:sqlite`, so there is no native module to compile. |
| **One vault backend** | **Bitwarden** (recommended) | Free tier covers **unlimited devices**, syncs across them, clients and server are **open source**, and you can **self-host with [Vaultwarden](https://github.com/dani-garcia/vaultwarden)** if you would rather not use their service at all. Install the [`bw` CLI](https://bitwarden.com/help/cli/) and `bw login`. This is the default in `skeletonkey init`. |
| | 1Password (optional) | If you already pay for it. Needs the [`op` CLI](https://developer.1password.com/docs/cli/), signed in. |
| | OS keychain (optional) | macOS login keychain via `security`, or a libsecret keyring on Linux via `secret-tool` (`apt install libsecret-tools` plus a running `gnome-keyring`). No account, but no sync either. |
| | Encrypted file (optional) | **Zero install.** An AES-256-GCM file under `SKELETONKEY_HOME`, unlocked by a passphrase. Pick this to try the tool in one command. |

That is the whole hard requirement list: a Node runtime and somewhere to put
secrets.

### Recommended, not required

- **A dedicated email with `+aliases`.** Something like `apis@yourdomain.com`,
  used only for API signups, so vendor mail, password resets, and billing
  notices stay out of your main inbox. `skeletonkey init` records it, and the
  assisted-signup flow uses a per-vendor alias
  (`apis+apify@yourdomain.com`) so you can tell at a glance who leaked your
  address and filter per vendor. Gmail, Fastmail, and most providers support
  `+aliases` out of the box. Works fine without one — you just lose the
  per-vendor sorting.

### Not needed in v0.3

- **A credit card.** v0.3 stores and injects keys, raises approvals, and holds
  caps; it still pays for nothing. When payments land (v1.0) it is **one card in
  your Bitwarden vault** plus SkeletonKey's own caps and per-action approvals —
  no virtual-card integration (D12), fiat only (D6). The card number is read by
  the runner and typed into the vendor's own checkout; it is never stored outside
  your vault and never passes through the agent. Today, if a provider wants
  money, you enter your own card on their site, by hand. The submit-time cap
  re-check that any future card flow has to pass is already in place
  (`src/payments.ts`).
- **Tailscale or any private network.** Only needed if you want **gateway
  mode** — one always-on host holding the keys for your laptop, phone, and
  anything else. A single-machine setup needs no network at all beyond the
  upstream API call.

## Local-only security model

What this tool does:

- **Everything stays on one machine** (or one tailnet, if you turn on gateway mode). No telemetry, no sync, no remote service. The only network traffic is the upstream API call you asked for.
- **Secrets live in a vault, never in metadata.** `keys.yaml`, the ledger, and all log output contain metadata only. A test asserts that no file under `SKELETONKEY_HOME` except the test-only plaintext vault ever contains the secret.
- **Secrets are not passed in argv.** `skeletonkey add` reads the secret from stdin or a non-echoing prompt. Vault helpers (`bw`, `op`, `security`, `secret-tool`) receive secrets on stdin or via a `0600` temp file, so secrets do not appear in `ps` output or shell history.
- **The proxy binds to `127.0.0.1` by default,** and refuses to bind `0.0.0.0` or `::` unless you pass `--allow-all-interfaces`. Any non-loopback bind prints a warning first. Treat the port exactly like a credential: anything that can reach it can spend through your keys.
- **Gateway mode requires a shared token.** `skeletonkey proxy --gateway` will not start without `gateway.token` / `SKELETONKEY_GATEWAY_TOKEN` / `--token` (or an explicit `--insecure-no-token`), and then requires it as `X-SkeletonKey-Token` on every request.
- **The published package is compiled output only.** `files` in `package.json` is a whitelist: compiled JavaScript and declarations, the API catalogs, the skill, the docs, the README and the LICENSE. Raw catalog downloads (`data/apis/raw/`), the catalog build scripts (`data/apis/scripts/`), the sources, the tests and their fixtures, and anything secret-shaped are excluded, and `npm run test:pack` fails the build if any of them ever appear in the tarball. `prepublishOnly` runs a fresh build and the whole suite before anything is pushed to the registry.
- **Secrets live in the runner, not in the MCP process.** The trusted runner holds the `bw` session and every resolved value in memory; the MCP server reaches it over loopback with a token and can only ask for approvals and statuses. There is no "read secret" verb to call, which is also what a prompt injection would have to find.
- **Values that must never pass through an AI** — API keys, passwords, card numbers, CVVs — are collected by the runner's Secure Input Popup on localhost, or read straight from Bitwarden. An OTP is the one class §5a of the PRD allows an agent to see, and even then the runner reads it first when an inbox is bound.
- **Secrets are only filled on allowlisted origins.** The allowlist is built from the API index and the keys already in the vault; a lookalike domain is refused before any rung of the ladder is asked, and the human is notified.
- **Everything written is redacted.** One utility covers logs, the ledger's text columns, the request store, and every MCP response — known values plus secret shapes. A canary test pushes a fake key, password, card number and CVV through the real code paths and then greps every tool response, every page, every file under `SKELETONKEY_HOME`, and all CLI output for them.
- **Caps start at $0 and only a human moves them.** `policy.yaml` is written only by the approval page or `skeletonkey policy set`; an agent can disable a key and cancel a request, and nothing more.
- **An approval is not a blank cheque.** The caps are re-checked immediately before any payment is submitted, against a freshly read policy and a freshly read ledger — so an approval that was fine when the human clicked it is still blocked if a cap has since been lowered or the month's spend has since grown. The stale approval is voided and a new one is raised; an agent cannot spend past a cap by holding on to an old yes.
- **Client-supplied auth headers are stripped.** `authorization`, `proxy-authorization`, `x-api-key`, `api-key`, `x-auth-token`, `x-access-token`, `x-skeletonkey-token`, and the key's own header are removed from every request before the vault header is injected. A caller cannot smuggle its own credential through, cannot override yours, and the gateway token never reaches the upstream.
- **The MCP server cannot reveal a key.** There is no such tool, and a test calls every handler with a stored secret and asserts no response contains it. The only tool that touches a secret, `register_key`, does so by prompting the human on `/dev/tty` — out of band from the agent entirely.
- **Nothing is logged that could leak a key.** Log lines carry method, domain, path, status, byte count, and alias. As a backstop, the proxy redacts any secret it has loaded from any line it is about to print.
- **Files are tight by default.** `SKELETONKEY_HOME` is `0700`; `config.yaml`, `keys.yaml`, `vault.enc.json`, `dev-vault.json`, `ledger.db`, and v0.3's `policy.yaml`, `requests.json`, `runner.json` (which holds the runner's loopback token), `killswitch.json` and `runner.log` are all `0600`.
- **`CONNECT` is refused with 405.** A `CONNECT` tunnel is end-to-end TLS, so the proxy cannot inject into it. Rather than pass traffic through with no credential and look broken, it says no. This is why `HTTPS_PROXY` is not supported — see [Calling APIs through the proxy](#calling-apis-through-the-proxy).

What this tool does *not* do:

- It is **not** a secret manager for a team, and has no sharing, rotation, or audit story beyond your own ledger.
- It does **not** protect against malicious code already running as your user. Such code can just call the proxy. The vault backends raise the bar (Bitwarden locks, Keychain and 1Password can require your approval); nothing stops a process that can reach `127.0.0.1:8787`.
- It does **not** encrypt the ledger. The ledger holds domains, timestamps, statuses, and byte counts — no payloads, no secrets — but it is still a record of what you call.
- The `file` backend is **plaintext and test-only**. It is hidden from `skeletonkey init` and refused unless `SKELETONKEY_ALLOW_TEST_BACKEND=1` is set. The test suite and `scripts/demo.sh` are the only things that should ever use it.

### Backends

| Backend | Where secrets go | Needs | Notes |
| --- | --- | --- | --- |
| `bitwarden` **(default)** | Bitwarden login items named `skeletonkey: <alias>`, with the bound email as the item username | `bw` CLI, logged in and unlocked | Free tier, unlimited devices, syncs, open source, self-hostable via Vaultwarden. Export `BW_SESSION="$(bw unlock --raw)"` first; `skeletonkey bitwarden status` says what is missing. |
| `1password` | 1Password API Credential items titled `skeletonkey: <alias>` | `op` CLI, signed in | Optional; for people who already use it. |
| `keychain` | macOS login keychain (`security`), or libsecret (`secret-tool`) on Linux | OS keystore | No account, no sync. On Linux needs `libsecret-tools` and a running Secret Service. |
| `encrypted-file` | `$SKELETONKEY_HOME/vault.enc.json` — AES-256-GCM, key from scrypt over your passphrase | nothing | Zero install. Passphrase from `SKELETONKEY_PASSPHRASE` or a hidden prompt. Lose the passphrase, lose the keys. |
| `file` | `$SKELETONKEY_HOME/dev-vault.json`, mode `0600`, **plaintext** | nothing | **Test-only.** Hidden from `init`, refused without `SKELETONKEY_ALLOW_TEST_BACKEND=1`. |

The `bw`, `op`, `security`, and `secret-tool` backends depend on CLIs that are
not present on the Linux CI used to develop this MVP, so they are exercised by
hand rather than by the automated suite. `encrypted-file` and `file` are fully
covered by tests, including an assertion that the encrypted vault on disk does
not contain the plaintext secret.

## Quickstart

Every command below can be typed as `skk` instead of `skeletonkey` — the two
binaries are the same CLI.

Set up SkeletonKey. Use a **dedicated email** for API signups so that vendor
mail, password resets, and billing notices stay out of your main inbox:

```bash
skeletonkey init                                                   # the six-step wizard (only the email is required)
skeletonkey init --email apis@example.com --backend bitwarden      # the default
skeletonkey init --email apis@example.com --backend encrypted-file # zero-install option
skeletonkey init --email apis@example.com --backend bitwarden --yes # no questions (CI)
```

See [the init wizard](#the-init-wizard) for what each step does.

Add a key. The secret is read from stdin when piped, and from a hidden prompt otherwise:

```bash
skeletonkey add openai-personal --platform OpenAI --domain api.openai.com
# Secret (not echoed): ...

# or, piped:
printf '%s' "$MY_KEY" | skeletonkey add some-api \
  --platform SomeCo \
  --domain api.someco.example \
  --header Authorization \
  --format 'Bearer {key}'

# a header that is not a bearer token:
printf '%s' "$OTHER_KEY" | skeletonkey add other-api \
  --platform OtherCo --domain api.otherco.example \
  --header X-Api-Key --format '{key}'

# a vendor you really do reach over plain HTTP (a box on your own LAN):
printf '%s' "$LAB_KEY" | skeletonkey add lab-box \
  --platform LabBox --domain box.lab.internal --scheme http
```

Run the proxy and call through it:

```bash
skeletonkey proxy --port 8787
curl http://127.0.0.1:8787/api.openai.com/v1/models
```

Then look at what happened:

```bash
skeletonkey list              # metadata, never secrets
skeletonkey ledger            # recent calls: alias, domain, time, status, bytes, cost
skeletonkey idle --days 30    # keys you have not used in a month
skeletonkey disable old-api   # stop injecting: the proxy now answers 403 key_disabled itself
skeletonkey stale-check        # re-read every verified price page and flag what moved
```

### See it work without any real key

```bash
./scripts/demo.sh
```

The demo creates a throwaway `SKELETONKEY_HOME`, stores the fake key
`sk-demo-FAKE-123`, starts a local echo server and the proxy, curls through it
with a deliberately wrong client `Authorization` header, then shows that the
upstream received the injected header instead, that `keys.yaml` holds no secret,
and that the ledger got its row. It cleans up after itself.

## Calling APIs through the proxy

There are two ways to route a call, and only one of them works for HTTPS.

### Reverse / base-URL mode — recommended

Put the destination domain in the path, or point a client's base URL at the
proxy plus the domain:

```bash
curl http://127.0.0.1:8787/api.openai.com/v1/models
```

```bash
# Anything that takes an OpenAI-style base URL:
export OPENAI_BASE_URL=http://127.0.0.1:8787/api.openai.com/v1
export OPENAI_API_KEY=unused     # the proxy strips this and injects the real one
```

```python
# Python, any SDK that takes a base_url
client = OpenAI(base_url="http://127.0.0.1:8787/api.openai.com/v1", api_key="unused")
```

Leave the client's API-key field blank or set it to a dummy value. The proxy
strips client-supplied auth headers before injecting the real one, so a dummy
cannot leak through and cannot override your key.

### Which scheme the proxy uses upstream

Reverse mode has to decide whether `/<domain>/<path>` means `https://<domain>`
or `http://<domain>`. It is decided per host, most specific rule first:

1. **The key's own scheme**, recorded with `skeletonkey add <alias> --scheme http`
   (or `register_key(..., scheme: "http")`). Use it only for a vendor that really
   is plain HTTP — your key goes into that request.
2. **The global `--upstream-scheme http|https`** flag, when you pass one. It
   forces the scheme for every host, and exists so older setups keep working.
3. **`http` for a loopback host** — `localhost`, `127.0.0.0/8`, `::1`. Nothing
   leaves the machine, and a local test server speaking HTTPS is the rare case.
4. **`https` otherwise.**

So a local echo server on `127.0.0.1:9000` works with no flags at all, while
`api.vendor.com` is still reached over TLS. `skeletonkey list` shows the scheme
per key, with a `*` when it was decided per host rather than recorded on the key.

### Disabled keys are refused locally

`skeletonkey disable <alias>` (or the `disable` MCP tool) does not merely stop
injection. The proxy answers calls to that key's domain itself:

```json
HTTP/1.1 403 Forbidden
{
  "error": "key_disabled",
  "alias": "voyage-personal",
  "domain": "api.voyageai.com",
  "hint": "The key voyage-personal for api.voyageai.com is disabled, so SkeletonKey did not inject it and did not forward this request. A human can re-enable it with `skeletonkey enable voyage-personal`."
}
```

Nothing is sent upstream, so nothing can be charged and the caller's own
credential cannot leak to the vendor in place of yours. The refusal is recorded
in the ledger with status `403`, and the agent is told to ask a human for
`skeletonkey enable <alias>` rather than work around it.

### Forward-proxy mode — plain HTTP upstreams only

```bash
HTTP_PROXY=http://127.0.0.1:8787 curl http://api.internal.example/v1/ping
```

### Why `HTTPS_PROXY` does not work — stated plainly

**An HTTPS request through a forward proxy cannot have a header injected into
it, and this tool will not pretend otherwise.**

When a client is configured with `HTTPS_PROXY`, it sends `CONNECT
api.example.com:443` and then negotiates TLS **end to end with the upstream**.
The proxy only shuttles encrypted bytes; it cannot see or modify the HTTP
headers inside, because that is the entire point of TLS. The only way around it
is a MITM proxy: generate a CA, install it in every client's trust store, and
decrypt and re-encrypt all traffic. That is a large, sharp-edged thing to ask of
a personal tool, so this MVP does not do it.

So `skeletonkey proxy` answers `CONNECT` with `405 Method Not Allowed` rather than
tunnelling traffic through with no credential and looking broken.

**Use reverse / base-URL mode for HTTPS APIs.** `HTTP_PROXY` is supported and
works, but only for upstreams you reach over plain HTTP.

### For Codex and Claude Code specifically

Both agents call APIs through whatever your task code or MCP tools use, so the
rule is the same: **set a base URL, not a proxy env var.**

- **If your task code uses an SDK** (OpenAI, Anthropic, Voyage, …), set its
  `base_url` / `OPENAI_BASE_URL`-style option to
  `http://127.0.0.1:8787/<api-domain>/<prefix>` and give it a dummy key.
- **If your task code uses `curl` or `fetch`**, rewrite the URL:
  `https://api.example.com/v1/x` → `http://127.0.0.1:8787/api.example.com/v1/x`.
- **Do not** set `HTTPS_PROXY` in the agent's environment expecting injection to
  happen. It will not, for the reason above. Setting `HTTP_PROXY` is harmless but
  only affects plain-HTTP calls.
- The agent itself should ask SkeletonKey first — see
  [Use with Codex / Claude Code](#use-with-codex--claude-code). The
  `request_access` tool hands back the exact URL to use, so the agent does not
  have to guess.

## Use with Codex / Claude Code

`skeletonkey mcp` is a stdio MCP server. None of its tools can return a secret value
— there is deliberately no such tool — so it is safe to give an agent. Claude Code
and Codex are the **only** supported agents (D8).

### Let `init` do it (recommended)

```bash
npx -y @dormy/skeletonkey init    # or, later: skeletonkey register
```

Step 6 of the [init wizard](#the-init-wizard). `init` detects nothing and guesses
nothing: it writes four things, after printing a diff and asking (pass `--yes` to
skip the question, `--no-register` to skip the step entirely):

| File | What goes in it |
| --- | --- |
| `~/.claude.json` | `mcpServers.skeletonkey` — the same entry `claude mcp add -s user` writes. Your other settings and servers are left untouched. |
| `~/.claude/skills/skeletonkey/SKILL.md` | The skill, so the agent knows the workflow and not just the tool list. |
| `~/.codex/config.toml` | `[mcp_servers.skeletonkey]`, inside a `# skeletonkey:begin/end` block so a re-run replaces exactly what SkeletonKey wrote. An entry you wrote yourself always wins. |
| `~/.codex/AGENTS.md` + `~/.codex/skills/skeletonkey/SKILL.md` | The same rules for Codex, behind a managed marker block. |

Re-running is safe and reports `unchanged`. `skeletonkey register --dry-run`
shows what it would do without writing. **Restart the agent afterwards** — and if
the server still does not appear, that is the first row of the
[troubleshooting table](#install-troubleshooting).

### Claude Code, by hand

```bash
claude mcp add skeletonkey -- npx -y @dormy/skeletonkey mcp
# user scope, so every project sees it:
claude mcp add skeletonkey -s user -- npx -y @dormy/skeletonkey mcp
# or, with a global install: claude mcp add skeletonkey -- skeletonkey mcp
```

`mcp` is the subcommand that starts the stdio MCP server; everything after `--`
is the command Claude Code spawns.

Then drop the skill in so the agent knows the workflow, not just the tools:

```bash
mkdir -p ~/.claude/skills/skeletonkey
cp "$(npm root -g)/@dormy/skeletonkey/skills/skeletonkey/SKILL.md" \
  ~/.claude/skills/skeletonkey/SKILL.md
# from a source checkout: cp skills/skeletonkey/SKILL.md ~/.claude/skills/skeletonkey/SKILL.md
# or per-project:          cp -r skills/skeletonkey .claude/skills/skeletonkey
```

### Codex, by hand

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.skeletonkey]
command = "npx"
args = ["-y", "@dormy/skeletonkey", "mcp"]
```

This is exactly what `skeletonkey register` writes, inside a
`# skeletonkey:begin/end` block. With a global install, or from a source
checkout, either of these works instead:

```toml
[mcp_servers.skeletonkey]
command = "skeletonkey"
args = ["mcp"]

# or the absolute path to a built CLI:
# command = "node"
# args = ["/absolute/path/to/skeletonkey/dist/cli.js", "mcp"]
```

`skills/skeletonkey/SKILL.md` doubles as an `AGENTS.md` snippet for Codex — paste
its body into your `AGENTS.md`, or point to it from there.

### The tools

| Tool | Returns |
| --- | --- |
| `find_api(capability, limit?, max_age_days?)` | Matching index entries from `apis.yaml`, your local discovered rows, **and** the generated provider shards in `data/apis/*.yaml`, **best match first**: what the vendor offers (`offering`: summary, categories, size, free tier, how to connect, its own catalog URL, up to 15 highlighted models/endpoints), the verified `billing` model, which aggregators resell it and at what per-call price, a `{route, reason}` recommendation, how it authenticates, a `freshness` block, and whether you already hold a key. Unknown prices are `null`. Also reports `search_terms` / `ignored_terms`, so a query that matched nothing shows *why*. |
| `list_keys()` | Every key's alias, platform, domain, injected header name, header *template*, created/last-used, disabled state. |
| `signup_status(vendor?)` | ND-2 signup sessions (id, vendor, account, state, reason, timestamps — never a secret), and, for one vendor, its official URLs and remaining human steps. Read-only: there is no tool that can submit a key or complete a signup. |
| `key_status(alias)` | The above for one key, plus call count, bytes, and recorded spend from the ledger. |
| `access_status(request_id)` | The status of one request: `pending_approval`, `approved`, `ready`, `needs_human` (with a reason such as `no_playbook` or `captcha`), `denied`, `cancelled`, `voided`. After an approved aggregator route it also carries `routed_via`, `routed_cost_usd`, `routed_http_status` and `routed_result` (the aggregator's answer). Opaque ids, statuses and that answer only — no key, no card, no OTP, no screenshot, no page text. |
| `cancel_request(request_id, reason?)` | Cancels a request the agent raised, and closes any Secure Input Popup waiting on it. Agents may cancel; only a human approves. |
| `spend_policy()` | The global monthly cap, the per-vendor caps, and an explicit statement of what an agent may not do (enable a key, raise a cap). Read-only. |
| `request_access(platform, reason, est_budget, max_age_days?)` | Either `has_key: true` with the proxy URL to use, or an `access_request: {request_id, status}` the human decides out of band, plus the signup plan whose final step is **human confirms** — plus the `routing` decision, the billing facts behind it, and a `staleness_warning` when the row it answered from has aged out. If the key exists but is **disabled**, it says so and points at `skeletonkey enable <alias>`. |
| `discover_api(capability)` | The research recipe for a vendor the index has never heard of: which sources to read in which order (vendor docs → pricing page → OpenAPI spec → APIs.guru → signup pages → aggregator catalogs), which field each one fills, and the rules. Reaches no network itself. |
| `propose_entry(...)` | Writes a discovered vendor into the **local** user index with `status: unverified`, or `docs-verified` when the caller says the vendor's own docs showed it the endpoint and its auth (`verified` is downgraded). Takes the `offering` block, `access_modes`, `auth_required` and `auth_headers` (including `secret: false` for a required non-credential header) too. Rejects a row with no source URL, a price with no `price_verified_url`, a collision with a reviewed `apis.yaml` row, or any field that looks like a credential. |
| `register_key(alias, platform, domain, header?, format?, scheme?)` | Asks the human for the key **out of band** (a hidden prompt on `/dev/tty`), or returns the exact `skeletonkey add` command for them to run. The agent never sees the secret. `scheme` records a per-key upstream scheme; the header and format default to what the index records for that domain. |
| `ledger(alias?)` | Recent calls and a spend summary. `cost_usd: null` means unknown, not zero. |
| `disable(alias)` | Stops injection **and** makes the proxy refuse calls to that domain locally with `403 {"error": "key_disabled"}`. The secret stays in the vault; only a human can re-enable it. |

The skill file tells the agent the surrounding rules: check SkeletonKey before
hitting any API; if there is no key, use **its own** computer-use/browser tool
and **its own** email connector to sign up and read verification codes; stop for
the human at payment and the final terms confirmation; then call `register_key`;
never paste keys into chat or files.

## Multi-device setup with Tailscale (gateway mode)

> Also known as: multi-device setup over a private network. Gateway mode is the
> only reason to bind anything other than loopback.

One always-on machine holds the keys and runs the proxy. Your laptop, desktop,
and phone call that machine instead of each holding a copy of every key. Revoke
once, and every device loses access.

**What Tailscale is, in two lines:** it builds a private WireGuard network (a
"tailnet") between just your own devices, each with a stable address, so they
can reach each other directly without opening a port to the internet. Traffic is
encrypted device-to-device and nothing is exposed publicly.

### 1. Install Tailscale on the host and on each device

```bash
# macOS/Linux host
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
tailscale ip -4          # the address SkeletonKey will bind to
```

### 2. Run the gateway on the always-on host

```bash
# Generate a shared token once and keep it in the config file.
openssl rand -hex 32     # paste the result as gateway.token
```

`~/.skeletonkey/config.yaml`:

```yaml
email: apis@example.com
backend: bitwarden
proxy:
  bind: 127.0.0.1
  port: 8787
gateway:
  bind: tailscale          # resolved at startup via `tailscale ip -4`
  port: 8787
  token: <the hex string you just generated>
  # fallback_bind: 100.x.y.z   # used if tailscaled is not up
```

```bash
skeletonkey proxy --gateway
# skeletonkey proxy listening on http://100.101.102.103:8787 (gateway mode)
#   bind:           100.101.102.103 (resolved from `tailscale ip -4`)
#   auth:           X-SkeletonKey-Token required on every request (except /__skeletonkey/health)
```

Flags override the config file: `skeletonkey proxy --gateway --bind tailscale --port 8787`,
or `--bind 100.101.102.103` to skip the lookup, or `--token <value>` /
`SKELETONKEY_GATEWAY_TOKEN` to supply the token out of the file.

### 3. Point other devices at it

Use the tailnet hostname (MagicDNS) or the `100.x` address:

```bash
curl -H "X-SkeletonKey-Token: $SKELETONKEY_GATEWAY_TOKEN" \
  http://my-always-on-host.my-tailnet.ts.net:8787/api.openai.com/v1/models
```

```bash
# For an SDK base URL, the token has to go in the client's default headers.
export OPENAI_BASE_URL=http://my-always-on-host.my-tailnet.ts.net:8787/api.openai.com/v1
```

`GET /__skeletonkey/health` stays unauthenticated so a device can wait for the
gateway to come up; it returns nothing but `{"ok":true,...}`.

### Bind safety rules

These are enforced in code, by a pure function with its own unit tests
(`src/bind.ts`, `test/bind.test.ts`):

| Requested bind | Result |
| --- | --- |
| nothing | `127.0.0.1` |
| `tailscale` | this host's `tailscale ip -4` address; falls back to `gateway.fallback_bind` with a warning; **errors** if neither resolves |
| a specific address (`100.x.y.z`, `192.168.x.y`) | allowed, with a warning that it is not loopback |
| `0.0.0.0`, `::`, `*` | **refused** unless `--allow-all-interfaces` is passed; then allowed with a loud warning |
| `--gateway` with no token | **refused** unless `--insecure-no-token` is passed |

The reason `0.0.0.0` is refused rather than warned about: the proxy spends real
money, and `0.0.0.0` on a laptop means "every coffee-shop network you ever join".

### Optional: restrict the tailnet with an ACL

Tailscale ACLs are deny-by-default once you write them. This snippet lets only
your own user and your own tagged devices reach the gateway port, and nothing
else on the tailnet:

```jsonc
// Tailscale admin console -> Access Controls
{
  "tagOwners": {
    "tag:skeletonkey-gateway": ["autogroup:admin"],
    "tag:skeletonkey-client":  ["autogroup:admin"]
  },
  "acls": [
    {
      // Your own devices (user-based): reach the gateway port only.
      "action": "accept",
      "src":    ["your-login@example.com"],
      "dst":    ["tag:skeletonkey-gateway:8787"]
    },
    {
      // Tagged client devices (e.g. a headless box), same single port.
      "action": "accept",
      "src":    ["tag:skeletonkey-client"],
      "dst":    ["tag:skeletonkey-gateway:8787"]
    }
  ],
  "ssh": []
}
```

Tag the host with `tag:skeletonkey-gateway` (`sudo tailscale up --advertise-tags=tag:skeletonkey-gateway`)
and any headless clients with `tag:skeletonkey-client`. Replace
`your-login@example.com` with your tailnet login. With no other `accept` rules,
nothing else on the tailnet can reach the port — and nothing outside the tailnet
can reach it at all.

**Gateway mode is still a credential.** The token is a bearer secret in a
header, over plain HTTP inside the tailnet (Tailscale encrypts the transport).
Anyone holding the token can spend through every key on the host. Rotate it by
editing the config and restarting.

## Commands

| Command | What it does |
| --- | --- |
| `skeletonkey init` | At a terminal, the **[six-step wizard](#the-init-wizard)**: bound email (the only required step), Bitwarden, inbox (coming soon), spend caps, card, agent registration, then a summary of what is set up and what is deferred with the command for each. With `--yes`, or when stdin is not a TTY, the flags-only path instead: creates `SKELETONKEY_HOME`, records the dedicated email and vault backend, then registers the MCP server + skill with Claude Code and Codex (shows a diff first). `--email`, `--backend`, `--op-vault`, `--bw-folder`, `--force`, `--no-register`, `--yes`, `--user-home <dir>`, `--agent-command <cmd>`. Defaults to `bitwarden`. |
| `skeletonkey register` | Registers (or re-registers) the MCP server and skill for Claude Code and Codex. `--dry-run`, `--agent claude-code\|codex`, `--user-home`, `--agent-command`. **This is the fix when the server does not show up in an agent.** |
| `skeletonkey bitwarden status` (alias `skeletonkey bw status`) | Is `bw` installed, logged in and unlocked — and as the bound email? Prints the commands to run when the answer is no, and exits non-zero. `--json`. |
| `skeletonkey bitwarden find <domain>` | Vault items for the **bound email** that match a vendor domain: names, ids, which field matched, whether there is a password or an API key. **Never prints a value.** `--json`. |
| `skeletonkey runner` | Runs the trusted runner: approvals, spend policy, Secure Input Popup, and every secret. `--port` (default 8788, loopback only), `--no-notify`. Also installed as the `skeletonkey-runner` binary. |
| `skeletonkey policy show` / `policy set` | Reads or sets the spend caps. `set --global <usd>`, `--vendor <name> --vendor-cap <usd>`. Human-only: no agent path reaches it. |
| `skeletonkey requests` | Lists the approval requests agents have raised, and where to decide the pending ones. `--json`. |
| `skeletonkey resume` | Clears the kill switch. Human-only; keys disabled by `--all` stay disabled until you `enable` them. |
| `skeletonkey add <alias>` | Stores a secret in the vault and its metadata in `keys.yaml`. `--platform`, `--domain` (required), `--header`, `--format`, `--scheme http\|https` (per-key upstream scheme), `--stdin`. |
| `skeletonkey list` | Shows all keys, their domains, upstream scheme, state, and last use. `--json`. |
| `skeletonkey idle --days N` | Keys with no recorded use in N days (never-used keys always appear). `--json`. |
| `skeletonkey disable <alias>` / `enable <alias>` | Toggles injection. The secret stays in the vault. |
| `skeletonkey account add <name> --vendor <id>` | Registers a vendor account (metadata in `accounts.yaml`, never a secret). `--registered`, `--email-stdin` (masked hint only; plaintext `--email <value>` is refused), `--key-alias`, `--store-key --domain <d> [...]`, `--store-login [--url <u>]`, `--stdin`, `--yes`. See [Accounts (ND-1)](#accounts-nd-1). |
| `skeletonkey account list` / `show <name>` / `disable <name>` / `enable <name>` | Lists, shows, or toggles one account and the vault entries it points at. `list`: `--json`, `--active`. `show`: `--json`. |
| `skeletonkey signup list` / `start <vendor>` / `status [<vendor>]` / `complete <vendor>` / `abandon <vendor>` | On-demand signup for the six first-wave vendors: a guided human handoff, then bind the key via the ND-1 account path. See [Signup (ND-2)](#signup-nd-2). |
| `skeletonkey disable --all` | **Kill switch.** Disables every key, voids pending approvals, closes any Secure Input Popup, and makes the proxy answer `403 {"error":"kill_switch"}` locally. Cleared by `skeletonkey resume`. |
| `skeletonkey proxy` | Runs the injecting proxy. `--port`, `--bind` (or `--host`), `--gateway`, `--token`, `--allow-all-interfaces`, `--insecure-no-token`, `--upstream-scheme http\|https` (forces the scheme for every host; by default it is decided per host). |
| `skeletonkey mcp` | Runs the stdio MCP server for agents. No tool can return a secret, and every response is passed through the redactor. |
| `skeletonkey ledger` | Prints recent calls. `--limit`, `--json`. |
| `skeletonkey apis validate [file]` | Validates `apis.yaml` (or any index file, including `discovered.yaml`) against the documented schema. |
| `skeletonkey apis show [query]` | Prints index entries with what each vendor offers: summary, categories, approximate size, free tier and its limits, how to connect, the vendor's own catalog URL, and the highlighted models/endpoints. `--limit <n>` (default 10), `--json`. Searches `apis.yaml`, your discovered rows and the generated shards; with no query it prints the first rows of the index. |
| `skeletonkey stale-check` | Re-fetches every `billing.verified_url` / `offering.verified_url` / `price_verified_url` in the index, fingerprints each page's visible text, and flags **changed**, **unreachable**, and verified-too-long-ago rows. `--max-age-days` (default 90), `--only <name>`, `--no-fetch` (dates only), `--json`. Exits non-zero when a page moved or stopped answering. |

Environment:

| Variable | Effect |
| --- | --- |
| `SKELETONKEY_HOME` | Relocates all state — config, metadata, vaults, ledger. Default `~/.skeletonkey`. The tests and the demo use it to work in temp directories. |
| `KEYRING_HOME` | Deprecated fallback for `SKELETONKEY_HOME`, from before the tool was called SkeletonKey. Used only when `SKELETONKEY_HOME` is unset. |
| `SKELETONKEY_PASSPHRASE` | Passphrase for the `encrypted-file` backend. Prompts if unset and a terminal is available. |
| `SKELETONKEY_GATEWAY_TOKEN` | Shared gateway token, instead of putting it in `config.yaml`. |
| `SKELETONKEY_APIS` | Path to an `apis.yaml` to use instead of the packaged one (a copy in `SKELETONKEY_HOME` is also picked up automatically). |
| `SKELETONKEY_API_SHARDS` | Directories of generated provider shards to merge into the index, separated by the platform path separator. `none` searches `apis.yaml` only. Default: `$SKELETONKEY_HOME/apis.d` if present, then the packaged `data/apis`. |
| `SKELETONKEY_DISCOVERED` | Path to the local user index that `propose_entry` writes and `find_api` reads. Default `$SKELETONKEY_HOME/discovered.yaml`. |
| `SKELETONKEY_STALE_DAYS` | How old a verified fact may be before `find_api`, `request_access` and `stale-check` warn about it. Default `90`. A `max_age_days` argument on the tool, or `--max-age-days` on `stale-check`, wins over it. |
| `SKELETONKEY_USER_HOME` | Home directory agent registration writes under (`~/.claude.json`, `~/.codex/`). Defaults to your real home; the test suite points it at a temp directory so it can never touch yours. |
| `SKELETONKEY_ALLOW_TEST_BACKEND` | Permits the plaintext `file` backend. Only the test suite and `scripts/demo.sh` should set this. |
| `BW_SESSION` | Bitwarden session, from `bw unlock --raw`. Required by the `bitwarden` backend. |

### The ledger

One SQLite row per proxied call, in `$SKELETONKEY_HOME/ledger.db`:

| Column | Meaning |
| --- | --- |
| `alias` | Key used, or `NULL` when no key matched the destination |
| `domain` | Destination hostname |
| `timestamp` | ISO 8601, UTC |
| `status` | Upstream HTTP status, or `NULL` if the call never completed |
| `bytes` | Response body bytes |
| `cost` | `NULL` unless the upstream reported a price in `x-skeletonkey-cost-usd`, `x-cost-usd`, or `x-request-cost-usd` |

v0.3 also writes one row when the runner hands a signup back to a human (§5.4 of
the PRD asks for the event to be logged): the vendor's domain, `status` and
`cost` both `NULL`, `bytes` 0. It is a record that a handoff happened, not a
call that was made — the reason lives in the runner log and in the request's
history.

`cost` is deliberately `NULL` by default. Almost no API reports per-call cost in
a response header, and a made-up number is worse than no number. The MCP
`ledger` and `key_status` tools say "unknown", never "zero". Mapping usage to
money is a roadmap item, not something this MVP guesses at.

`last_used` is the newer of the `keys.yaml` field and the ledger's newest row
for that alias, so `skeletonkey idle` keeps working even if one of the two is reset.

## `apis.yaml`

A hand-maintained index of APIs and how they are paid for: `name`, `url`,
`access_mode` (`intermediary` | `own-account` | `byok` | `keyless` |
`wallet-x402`), `min_topup`, `billing_unit`, `signup_automatable`, `tos_notes`,
`source`, `checked_date`, plus optional `capabilities` (the tags `find_api`
matches), `domain`, the auth fields below, the `billing` / `aggregators` blocks
that drive routing, and the `offering` block that says what the vendor actually
sells. The full schema is documented in comments at the top of the file and
enforced by `skeletonkey apis validate`.

`keyless` and `wallet-x402` were added because the first three modes forced a
lie: a public endpoint that needs no credential is not an `own-account` vendor,
and neither is one whose only documented way to pay is a crypto wallet (x402 /
MPP). SkeletonKey pays in fiat only, so `wallet-x402` is recorded as a fact
about the vendor and is never routed to.

Some vendors document **more than one** way in — glim.sh sells an API key after
a top-up *and* answers a keyless x402 challenge; AStock's reads need no key
while its integrator endpoints do. Those rows carry an optional
`access_modes:` list, and `access_mode` stays the primary:

```yaml
access_mode: own-account        # the one SkeletonKey actually uses
access_modes:
  - own-account                 # element 0 must equal access_mode
  - wallet-x402                 # recorded as a fact; never routed to
```

Element 0 is pinned to `access_mode` for the same reason `auth_headers[0]` is
pinned to `auth_header`: every reader (CLI, MCP, routing) reads the single
field, so a list that disagreed with it would be a second, silent answer to the
same question. `null`/absent means `access_mode` is the whole story, so every
row written before the list existed is unchanged. `skeletonkey apis show`
prints it as `own-account (also wallet-x402)`.

### What a vendor offers: `offering`

Two layers, both optional, every field null-when-unknown — so adding the block
to an existing row cannot invalidate it, and 162 shard rows that predate it
still validate untouched.

**Layer 1**, for every vendor worth indexing: a one-line `summary`, `categories`
from a closed list of 30 service categories, approximate `endpoint_count` /
`model_count` **as the vendor states them**, a `free_tier` block (available
yes/no/unknown, *what* is free, the `limits` the vendor states, and whether a
key or an account is needed), a `connect` block (`base_url`, `auth`,
`auth_header`, `auth_format`), and `catalog_url` — a link to the **vendor's own**
catalog, never an aggregator's.

**Layer 2**, optional: `highlights`, at most **15** rows of
`{id, kind: model|endpoint, free, note, url}`. A sample — the free models, the
popular ones, the ones users ask for — and deliberately never a full catalog: a
copied catalog is stale within a week, so an agent that needs the whole list
fetches `catalog_url` live. The cap is what enforces that, in both validators.

```yaml
offering:
  summary: "Third-party intermediary catalog/gateway: one token resells metered, per-call access to 4,000+ third-party tool endpoints it does not own."
  categories: [search, web-scraping, seo, social, data-enrichment, ecommerce, advertising, analytics, image, video, audio, finance]
  endpoint_count: 4064                   # approximate, and only ever the vendor's own number
  count_note: 'treg.to/catalog stated "4,064 endpoints across 113 platforms and 119 providers" on 2026-10-28'
  free_tier:
    available: true
    what: 'treg.to/skill.md: "A new verified account gets $1.00 of credit once, on its first eligible team."'
    limits: "$1.00 once per verified account, not per team; treg states no rate limit on these pages, so any throughput limit is unknown."
    requires_key: true
    requires_account: true
  connect:
    base_url: https://treg.to
    auth: api_key                        # api_key | bearer | basic | oauth | query_param | none | unknown
    auth_header: X-Treg-Token
    auth_format: "{key}"
  catalog_url: https://treg.to/catalog
  verified_url: https://treg.to/llms.txt
  verified_date: "2026-10-28"
  highlights:                            # at most 15; a sample, not the catalog
    - id: treg.web.search
      kind: endpoint
      free: null
      note: "Called as GET https://treg.to/call/<id>?key=value. Priced per call."
```

The rules the validators enforce are the same ones `billing` lives by: a free
tier that claims to exist must say **what** is free; `verified_url` and
`verified_date` are required together; `connect.auth: none` may not sit beside
an `auth_header` (`none` is a fact, `null` is "nobody checked"); a `summary` is
one line; `categories` come from the closed list; and `highlights` may not be an
empty list — `null` is how a row says "none recorded".

Read them with `skeletonkey apis show [query]`, or off any `find_api` match.

### Auth facts for a keyless or multi-header vendor

Two fields sit alongside `auth_header` / `auth_format`:

- **`auth_required`** — `false` when the vendor documents **no** credential at
  all, `true` when one is needed, `null` when nobody checked. Before it,
  `auth_header: null` had to mean both "needs no key" and "we never looked".
  A row may not claim `false` while naming a header.
- **`auth_headers`** — a list of `{header, format, note, secret}` for the
  vendors whose docs require more than one header: at most 5, names unique, and
  element 0 must match `auth_header` / `auth_format` when those are set,
  because that is the one the proxy injects.

`secret` defaults to `true` — a credential, whose `format` must contain
`{key}`. Pass `secret: false` for a header that is **required but is not a
credential**; its `format` is then the literal value the vendor documents, or
`null` when the vendor documents none, and the caller sends it. askRoger's
reference demands three headers, only two of which are secrets:

```yaml
auth_required: true
auth_header: api-key            # the one the proxy injects
auth_format: "{key}"
auth_headers:
  - header: api-key
    format: "{key}"
  - header: Authorization
    format: "Bearer {key}"      # a second credential, held by the caller
  - header: source
    format: null                # docs enumerate no accepted value
    secret: false               # required, but not a secret
    note: "The caller sends it."
```

Because `secret: false` headers are not credentials, they do **not** contradict
`auth_required: false` — a keyless API may still require an API-version header.
A `secret: false` element 0 is refused: the proxy injects element 0, so it has
to be the credential.

### How `find_api` matches a capability

Matching is **whole-word**, scored, and ranked — never substring. A substring
matcher is worse than useless here: `"zzz-vendor-not-in-any-index"` used to
return 41 providers, because `any` is inside `comp**any**`, and `"CVE lookup"`
returned car auctions and phone-number tools, because the word `lookup` turns up
in half the descriptions in the index.

What happens to a query:

1. **It is split into words and lightly stemmed**, on both sides, so `scrape`
   finds `scraping` and `tweets` finds `tweet`.
2. **Generic words are dropped** — `api`, `data`, `search`, `lookup`, `platform`,
   `free`, `the`, `for`, `any`, … The response lists them as `ignored_terms`. A
   query made of nothing *but* generic words (`"any data api"`) returns **no
   matches** and says why, rather than returning a third of the index.
3. **What is left is scored by where it matched**: the vendor's name or API
   domain is strong evidence (3), a short capability tag is good evidence (2), a
   word inside a prose description is weak evidence (1), and matching the whole
   query as an exact tag adds a bonus.
4. **A row is returned** only if it matched at least half the query's words, or
   matched the vendor's own name or domain. Results come back **best score
   first**; ties keep index order, so the hand-written `apis.yaml` row still
   arrives ahead of the generated shard row for the same vendor.

Each match carries its own `match_score` and `matched_terms`. A genuine miss
returns `match_count: 0` — which is the signal to call `discover_api`, not to
invent a vendor.

The merged index (`apis.yaml` + every shard + your discovered rows) is **parsed
once and cached**, keyed by the file list plus each file's mtime and size, so
repeated tool calls in one agent turn do not re-parse ~180 rows of YAML. Editing
any of those files — including `propose_entry` writing a new row — is picked up
on the very next call.

### Auth fields

Each row can also record **how the vendor authenticates**, so an agent never has
to guess: `auth_header` (`Authorization`, `x-api-key`, …), `auth_format` (a
template containing `{key}`, e.g. `Bearer {key}` or `{key}`), `base_url`,
`signup_url` (where signup starts — usually not the docs root in `url`),
`key_page_url`, and the signup gates `email_only_signup`, `requires_card`,
`requires_phone`, `requires_work_email`, plus `human_steps` for anything only a
person can do.

`request_access` returns these, together with ready-made `register_key`
arguments and an explicit `human_gates` list, and `register_key` defaults its
header and format to what the index records for that domain instead of always
`Authorization: Bearer {key}`. That default was wrong for every vendor that uses
`x-api-key`, and a wrong header fails as a vendor `401` indistinguishable from a
bad key. A `null` auth field means **nobody checked** — it never means "none
needed", and the tools say so in their output.

### Billing and routing

Each row can record **how the vendor charges**, and who resells it:

```yaml
billing:
  model: free_tier+payg          # payg | subscription | free_tier+payg
                                 # | free_tier+subscription | free | null
  free_tier_note: >-             # what the free tier IS, in the vendor's numbers
    the first 200 million tokens ... are free for every account
  free_tier_covers_api: true     # true | false | null -- does it cover the API?
  verified_url: https://docs.voyageai.com/docs/pricing
  verified_date: "2026-10-24"
aggregators:
  - name: glasser                # monid | glasser | flatkey
    carries: true
    per_call_price: 0.001        # lowest flat per-call price, USD, or null
    price_verified_url: https://api.glasser.ai/public/catalog
    price_note: >-
      26 endpoints priced per run from $0.001; 57 priced per result ...
```

The validator refuses the shapes that let an unverified claim pass for a
verified one: a `verified_date` without a `verified_url` (or the reverse), a
free-tier model that does not say what the free tier is, a `per_call_price`
with no `price_verified_url`, and a price on a catalog whose `carries` is
`false`. `model: null` means nobody checked — it never means free, and
`per_call_price: null` means that catalog publishes no comparable per-call
price, not that the call is free.

`find_api` and `request_access` turn the two blocks into a **`{route, reason}`**:

| `route` | When |
| --- | --- |
| `direct` | The vendor is pay-as-you-go, is free outright, or its free tier verifiably covers the API (`free_tier_covers_api: true`). Also whenever a key is already in the vault. |
| `aggregator:<name>` | Direct access needs a **monthly subscription**, and this catalog resells the vendor per call at a verified price. Cheapest verified price wins; a tie breaks by catalog order and the reason says so. |
| `unknown` | No billing model is recorded. |

The reason always carries the evidence (which page, read on which date), and
contains the literal words **`price unverified`** whenever no verified price
backs the route. Every route the router did not pick is listed in
`alternatives`, so the subscription it skipped and any dearer carrier it passed
over stay visible. The route is a recommendation about money only: it never overrides a
human gate, and an `aggregator:` route still means somebody has to hold an
account with that aggregator.

#### Taking the aggregator route: the second approval

A route is a recommendation until a human says yes twice. The first approval is
about signing up with the vendor directly; when that ends in a handoff (v0.3
ships no signup playbooks), the runner raises a **second** approval naming the
cheapest carrier and its verified per-call price. Nothing is routed without it.

On that second yes the runner actually makes the call:

- it re-reads the vendor's index row and takes the **cheapest aggregator that
  publishes a verified per-call price and that you hold a key for**. An
  aggregator with no comparable price is not routable — the caps cannot be
  checked against a number nobody has;
- the **caps are re-checked immediately before the call**, against a freshly
  read `policy.yaml` and ledger, exactly as a payment submit is. Over a cap,
  nothing is called;
- the aggregator's key is resolved **exactly like any other key**: found in
  `keys.yaml` by domain, read out of your vault by the runner, injected into the
  aggregator's documented header. No MCP verb returns it, no log line carries
  it, and the agent never sees it;
- the call's cost lands in the ledger (what the aggregator reported, else the
  verified per-call price), and the agent gets `routed_via`, `routed_cost_usd`,
  `routed_http_status` and `routed_result` — the answer, never the credential.

**No aggregator key, no route.** The request ends `needs_human` with the
aggregator's own signup URL and the one `skeletonkey add` command that puts the
key in the vault — fiat, your own card, no crypto rail. Nothing is called, and
no credential is ever guessed. The endpoints themselves are a fixed catalog in
code (`src/aggregators.ts`): an agent names no host on this path. Routes require
current carriage and verified pricing in the API index; approval metadata alone
cannot supply either. Redirects are refused, and responses are redacted before
truncation. The HTTP adapters, authentication, and billing behavior have been
tested against local fakes only; compatibility with live aggregator services
has not been verified.

Carriage for a row that does not state its own is **inherited** from the
generated shards: the shards record `seen_in: [glasser, monid]` per provider, so
a hand-written row that displaced a shard row keeps what the catalogs knew
(carriage only — the shards publish no prices, so `per_call_price` stays `null`).

`seen_in` also accepts **`vendor-direct`**, for a shard row read off the
vendor's own pages with no aggregator in the loop. Such a row gets
`aggregators: null` rather than three `carries: false` entries: no catalog was
searched for it, so `false` would be a negative nobody established. See
`data/apis/README.md` for how to add one.

### Keeping verified prices honest: `stale-check`

A `verified_url` is a promise that somebody read a number off that page on a
date. Pages change silently, which is how an index starts lying.

```bash
skeletonkey stale-check                 # re-fetch everything, compare, exit 1 if anything moved
skeletonkey stale-check --no-fetch      # dates only, no network
skeletonkey stale-check --only apollo --json
```

Each URL is fetched **once** however many rows cite it, and fingerprinted over
its *visible text* — scripts, styles, tags and machine-generated timestamps
stripped — so a rotated token or a rebuilt page does not cry wolf while a price
change still does. Findings are `ok`, `new` (first fingerprint), `changed`,
`unreachable`, `old` (verified outside `--max-age-days`), or `undated`.
`changed` and `unreachable` exit non-zero; `old` is a warning, because the facts
may still be right. Fingerprints live in `$SKELETONKEY_HOME/stale-check.json`.
The fetcher identifies itself with a descriptive `User-Agent` — some vendors
(`nvd.nist.gov`, `www.abuseipdb.com`) answer `403` to an anonymous client.

### Staleness warnings in the tools

`stale-check` is the thing you run; the warning is what an agent sees without
running anything. Every `find_api` match carries a `freshness` block, and
`request_access` adds a `staleness_warning` for the row it is about to
recommend:

```json
"freshness": {
  "checked_date": "2025-02-01",
  "checked_age_days": 631,
  "billing_verified_date": "2025-02-01",
  "billing_age_days": 631,
  "max_age_days": 90,
  "stale": true,
  "warnings": [
    "checked_date is 2025-02-01, 631 days ago -- older than the 90-day window. Re-verify the row (`skeletonkey stale-check`) before trusting its facts.",
    "billing.verified_date is 2025-02-01, 631 days ago -- older than the 90-day window. ..."
  ]
}
```

A row is flagged when `checked_date` or `billing.verified_date` is older than
the window (default **90** days; set `SKELETONKEY_STALE_DAYS`, or pass
`max_age_days` to either tool), **or** when the date is missing altogether on a
row that presents itself as real. Rows that are honest about what they are do
not nag: an `example: true` placeholder and a discovered row still marked
`status: unverified` or `status: docs-verified` are exempt, because they already
say so in their own field.

### Discover-on-miss

When `find_api` misses, an agent must not invent a vendor, a header, or a price.
`discover_api(capability)` returns the research recipe instead — vendor docs for
the exact auth header, the vendor's pricing page for the billing model, an
OpenAPI/Swagger spec if one exists, [APIs.guru](https://api.apis.guru/v2/list.json),
the signup and key pages, and the aggregator catalogs for carriage — with the
field each source fills and the rules that apply. The agent does the research
with its own tools, then calls `propose_entry`.

Proposed rows go to a **local user index** (`$SKELETONKEY_HOME/discovered.yaml`,
or `SKELETONKEY_DISCOVERED`), never into the packaged `apis.yaml`. There are
three statuses, and an agent may write only the first two:

| `status` | What it claims |
| --- | --- |
| `unverified` | Nothing is confirmed. The facts came off the pages in `source_urls` and nothing has been called. |
| `docs-verified` | The **vendor's own** docs show the endpoint and how it authenticates (and its price, where the vendor lists one). Still no working call — a doc can be wrong or stale. |
| `verified` | A call to the row's domain through the proxy returned `2xx`, and `promoted_by` names the ledger row that proved it. |

`verified` passed in by a caller is downgraded to `unverified`: **an agent
cannot verify its own research.** `docs-verified` is the one claim it may make
for itself, because it claims only what `source_urls` already backs. Both
unproven statuses are promoted the same way — the first `2xx` for that domain,
picked up by the next `find_api` or `request_access`:

```yaml
status: verified
promoted_date: 2026-10-25
promoted_by: "ledger: 200 from services.nvd.nist.gov at 2026-10-25T00:32:38.284Z"
```

`propose_entry` also refuses a row with no `source_urls`, a price with no URL
behind it, a name or domain already covered by a reviewed `apis.yaml` row, and
any field that looks like a credential — record the header *name* and the
template (`Bearer {key}`), never a value.

[`data/discovered.example.yaml`](data/discovered.example.yaml) holds two real
discoveries made this way (the NVD CVE API and AbuseIPDB); copy it to
`$SKELETONKEY_HOME/discovered.yaml` to start from them. Both ship `unverified`:
the proof belongs to the home that made the call.

### The generated shards

`find_api` and `request_access` search `apis.yaml` **merged with** the generated
provider index in [`data/apis/*.yaml`](data/apis/README.md) (150 providers across
26 category shards, machine-built from three aggregator catalogs). `apis.yaml`
wins: a shard row is dropped when a row in `apis.yaml` has the same name or the
same registrable domain, so the hand-written row — the one that knows the auth
header — is what an agent sees. Shard rows carry no auth facts and no API domain,
because the shards record `auth_type: api_key` (which does not say *which*
header) and the vendor's homepage (which is not the API host); each row is tagged
`index_origin: shard` so the difference is visible. Point
`SKELETONKEY_API_SHARDS` somewhere else, or set it to `none`, to change that.

Two rules, enforced by tests:

- **Unknown prices are `null`.** Never a guess, never "about $5". A row with `checked_date: null` has been checked by nobody, so it may not claim a `min_topup` at all.
- **A verified row ships its evidence.** A `checked_date` means a human (or a generated catalog read) looked at the source on that day, so the row must name that `source` URL — and any `min_topup` it does claim must come with the `billing_unit` that makes the number mean something. Verified rows *are* allowed here; what is not allowed is a number with nothing behind it.

Both rules are enforced across the whole merged index, not just `apis.yaml`.

Two kinds of row ship in this repo, and nothing in between.

Seven are marked `example: true`, including the three that back the scenarios in
[docs/v0.1-acceptance.md](docs/v0.1-acceptance.md) (`example-x-twitter-api`,
`example-apify-scraping`, `example-voyage-embeddings`). They exist to show the
shape of the file and to give `find_api` something to match. **They are not real
offers and contain no verified prices.**

The other fourteen are **vendor-direct** rows, read off each vendor's own pages
with no sign-up and no API call: `treg` and `glasser`, plus the twelve
vendors the treg `rea-growth` skill calls (`tinyfish`, `predictleads`,
`dataforseo`, `akta`, `cloro`, `scrapecreators`, `serpapi`, `adyntel`,
`anyapi`, `tikhub`, `crawl4ai`, `harvestapi`). Each names its `source` and the
`checked_date` it was read, and the twelve also carry
`status: docs-verified` — the vendor's own docs showed the endpoint *and* how it
authenticates, and no call has been made. Nine of the twelve also appear in the
generated shards; the hand-written row wins the merge and inherits what the
catalogs knew about carriage.

## Accounts (ND-1)

An **account** is one record for a vendor account you registered: who it is
with, when you registered it, and which vault entries (if any) hold its
secrets. It is metadata, strictly separate from the secrets it points at — the
account layer never stores an email, a password, or a key, only masked hints
and `vault://` references. The secret is injected into a process only at the
moment you ask for it, with
`skeletonkey run --env NAME=vault://<entry>[.<field>] -- <command>`
(`skeletonkey vault --help` and `skeletonkey run --help` document the entry
model and the run command this builds on) — nothing here reads a value and
nothing here hands one to an agent.

### `skeletonkey account add <name>`

```
skeletonkey account add <name> --vendor <id>
  [--registered YYYY-MM-DD] [--email-stdin]
  [--key-alias <alias>]
  [--store-key --domain <d> [--platform <p>] [--header <h>] [--format "Bearer {key}"]]
  [--store-login [--url <https://...>]]
  [--stdin] [--yes]
```

- `--vendor <id>` — the vendor's index id (e.g. `apify`), matching
  `^[a-z0-9][a-z0-9._-]{0,63}$`. If the id is not in the bundled index
  (`apis.yaml` plus the generated `data/apis/*.yaml` shards), the command
  prints a one-line warning on stderr and still records the account.
- `--registered <date>` — defaults to today's local date; must be a real
  calendar date.
- The account email never goes on the command line — anything there lands in
  shell history and the process list. A plaintext `--email <value>` (with or
  without a value) is refused with a usage error (exit 64) and writes
  nothing. Instead:
  - On a terminal: a hidden prompt, not echoed —
    `Account email (not echoed, Enter to skip): `. Empty input means no email.
  - Off a terminal, pass `--email-stdin` and put the email on stdin as a
    single line. If you also need to send a secret on stdin (`--store-key` or
    `--store-login` with `--stdin`), stdin carries **two** lines instead: the
    email on the first, the secret on the second — stdin only has room for one
    value otherwise, so this is the one way to supply both without either
    ever appearing in argv.
  - Off a terminal without `--email-stdin`, there is no email (as before).
  - Only a **masked hint** (`b**********@gmail.com`) is ever written to
    `accounts.yaml`. With `--store-login`, the same address becomes the
    login's username, stored as a secret in the vault — never in metadata.
- `--key-alias <alias>` — on its own, links an *existing* `api_key` vault
  entry (it must already exist, or the command fails). With `--store-key`, it
  names the *new* entry instead (default: the account name).
- `--store-key` — stores a fresh API key (hidden prompt on a terminal, or
  `--stdin`) the same way `skeletonkey vault add --type api_key` does, and
  links it as `key_alias`.
- `--store-login` — stores a fresh login (hidden, confirmed password prompt,
  or `--stdin`) the same way `skeletonkey vault add --type login` does, named
  `<name>-login`, and links it as `login_entry`. Needs an email, from the
  prompt or `--email-stdin`.
- `--store-key` and `--store-login` together with plain `--stdin` (no
  `--email-stdin`) is refused: stdin carries exactly one secret, so run two
  commands (or use a terminal) instead.
- A name already in `accounts.yaml` is refused unless `--yes` is passed. A
  failure partway through an `add` — after a secret was already written —
  rolls that secret back on a best-effort basis; nothing is left half-stored,
  and no value is ever echoed in an error message.

Output never contains a value, only the references an agent may be given:

```
Registered account "apify-main" (vendor: apify).
Metadata recorded in ~/.skeletonkey/accounts.yaml (never contains secret values).
Give an agent only these references: vault://apify-main (api key)
Use them with: skeletonkey run --env NAME=<ref> -- <your command>
```

### `skeletonkey account list` / `show` / `disable` / `enable`

- `account list [--json] [--active]` — `NAME | VENDOR | REGISTERED | EMAIL |
  KEY ALIAS | STATE`. `--active` hides disabled accounts. `--json` is the same
  metadata plus `refs` — guaranteed free of any value.
- `account show <name> [--json]` — one account's metadata, its `refs`, and an
  example `skeletonkey run` command. Missing name → exit 66.
- `account disable <name>` / `account enable <name>` — flips `disabled` on the
  account **and** on whatever it points at (the `api_key` in `keys.yaml`, the
  `login` in `entries.yaml`), so `skeletonkey run` refuses them
  (`entry_disabled`, exit 71) and the proxy stops injecting the key.
  Idempotent, and a missing name is exit 66.

### `accounts.yaml`

Mode `0600`, like `keys.yaml` and `entries.yaml`:

```yaml
# SkeletonKey account metadata -- NO SECRET VALUES ARE STORED HERE.
version: 1
accounts:
  - name: apify-main
    vendor: apify
    registered: "2026-01-15"
    email_hint: b**********@gmail.com
    key_alias: apify-main
    login_entry: null
    created: 2026-01-15T12:00:00.000Z
    disabled: false
    disabled_at: null
```

Unknown fields are ignored and a malformed row is skipped rather than failing
the whole file, the same tolerant style as `entries.yaml` and `keys.yaml`. A
missing `accounts.yaml` means zero accounts, not an error.

### Backends and exit codes

Accounts work with any vault backend. v1 is tested end to end against
`encrypted-file`, and against `keychain` via a fixture `secret-tool` on a box
with no real OS keyring (`test/accounts-keychain.test.ts` — explicitly **not**
a real OS keyring). `account *` reuses the `vault */run` exit-code table in
full (`src/exit-codes.ts`): `usage` (64) for a bad flag or vendor id,
`entry_not_found` (66) for a missing account or a missing `--key-alias`
target, `name_taken` (75) for a duplicate add without `--yes`,
`backend_refused` (77) for the plaintext `file` backend without
`SKELETONKEY_ALLOW_TEST_BACKEND=1`, and `entry_disabled` (71) when `run` is
pointed at something an `account disable` turned off. `vault_locked` (68)
when the vault cannot be decrypted (wrong `SKELETONKEY_PASSPHRASE` or a
modified file), and `card_number_rejected` (76) when the secret read for
`--store-key` / `signup complete` is a 13-19 digit Luhn-valid number (spaces
and dashes allowed): nothing is stored, `signup complete` leaves the session
`needs_human`, and no digit of the value is printed.

### MCP: `list_accounts`

The MCP server exposes a read-only `list_accounts` tool: the same metadata as
`account list --json`, plus `refs`. There is no tool that returns an email, a
password, or a key — an agent gets a `vault://` reference and runs
`skeletonkey run --env NAME=<ref> -- <command>` itself, or hands that exact
command to a human.

## Signup (ND-2)

`skeletonkey signup` lets a human start registering one of six first-wave
vendors — `apify`, `serpapi`, `firecrawl`, `exa`, `github`, `apollo` — and
binds the resulting key into the account vault above once they have it. None
of the six has a bundled browser driver, so it is always a guided human
handoff today; see [docs/signup.md](docs/signup.md) for the full vendor
table, the driver seam trusted host code can use later,
and why `serpapi`'s key (a query parameter, not a header) is stored with
`injection: "env-only"`.

```bash
skeletonkey signup list                     # the six vendors and their official URLs
skeletonkey signup start apify              # opens the signup page, records a session,
                                             #   and prints the steps -- status: needs_human
# ... sign up and create the key in the browser yourself ...
skeletonkey signup complete apify           # hidden prompt for the key; binds it into the vault
#   vault://apify-main
#   skeletonkey run --env APIFY_TOKEN=vault://apify-main -- <your command>
skeletonkey signup status                   # every session and its state
```

`start` never claims success — its status line always says `status:
needs_human` when (as today) no driver automated anything, and `--json`
reports `{"status":"needs_human","reason":"no_driver",...}`. `complete` is the
only command that ever touches the key, through the same hidden-prompt /
`--stdin` / `--email-stdin` contract `account add` uses, and it prints only a
`vault://` reference and the exact `skeletonkey run --env <ENV>=<ref> --
<cmd>` example — never the key. The read-only MCP tool `signup_status` mirrors
`signup status` plus one vendor's handoff info; there is no tool that can
submit a key or complete a signup.

## Weekly monitor (ND-5)

`skeletonkey monitor run` checks every active [account](#accounts-nd-1)
against its vendor's **own** usage API (Apify, SerpApi, Firecrawl, Apollo,
Exa, and GitHub ship first), flags a usage anomaly against the local ledger
or a sudden 401, and writes a redacted weekly Markdown report. Full detail —
thresholds, file formats, exit codes, and what it deliberately does not
check (login/billing anomalies, since no first-wave vendor's official API
exposes them) — lives in [`docs/monitor.md`](docs/monitor.md).

```
skeletonkey monitor run [--account <name>] [--json] [--no-notify]
  [--report-dir <dir>] [--since <YYYY-MM-DD>] [--offline]
skeletonkey monitor report [--latest] [--json]
skeletonkey monitor install-help
```

- Writes `~/.skeletonkey/monitor/state.json` (mode `0600`, no secrets) and
  `~/.skeletonkey/monitor/reports/weekly-YYYY-MM-DD.md` (mode `0600`), and
  sends **one** OS notification (via the same `Notifier` the runner uses)
  when anything needs a human — `--no-notify` skips it.
- A key is sent only to the one official host its checker hardcodes, read
  from the vault inside this process and never printed, logged, or put in
  the report, the notification, or an error message. A vendor whose usage
  API is unverified, or verified but uncovered by a checker, is reported as
  `cannot auto-compare usage: ...` rather than guessed at.
- `monitor run` exits `78` (`monitor_alert`, see `src/exit-codes.ts`) when
  any account comes back `invalid_key`, `usage_anomaly`, `parse_error`, or
  `error`; `0` otherwise.
- **SkeletonKey never installs a schedule.** `monitor install-help` prints
  crontab / systemd-timer / launchd snippets to copy in yourself.
- MCP: a read-only `monitor_status` tool reports the last-known status from
  `state.json` without ever running a new check.

## Roadmap

Phases, following the PRD:

- **v0.4 (this release) — accounts, guided signup, weekly monitor.** The local account vault (`account`), guided human-handoff signup for six first-wave vendors (`signup`), the weekly usage check (`monitor`), `usage_api` facts in the index, and the five-step quick start above. See [CHANGELOG.md](CHANGELOG.md).
- **v0.3 — zero-knowledge foundation.** Trusted runner, async approvals, the secret resolution ladder with the Secure Input Popup, the domain allowlist, `policy.yaml`, the kill switch across proxy and runner, redaction everywhere, `init` auto-registration for Claude Code and Codex, guided Bitwarden account detection with vendor lookup by the bound email, the interactive [`init` wizard](#the-init-wizard), and the first npm release as `@dormy/skeletonkey`. See [What v0.3 adds](#what-v03-adds).
- **v0.5 — automated signup.** Bind an inbox and extract OTPs; a Playwright runner with playbooks for Apify, TikHub, Apollo and DropLeads, preferring OAuth or a passkey over a password; key capture straight into `bw`; a computer-use guided handoff for captcha and phone checks, logged, with the aggregator fallback offered only on approval.
- **v1.0 — payments and the budget wallet.** Card autofill from Bitwarden, pre-approval and top-up rules, receipt parsing into the ledger (the per-vendor cap re-check before submit already landed in v0.3), and a `automation: allowed|human|unknown` ToS matrix in `apis.yaml`. Fiat only; one card, no virtual cards.
- **Hosted (post-v1, gated).** Not scheduled, and nothing decided: a hosted MCP, an optional cloud runner, and anything resembling a prepaid balance all wait on legal review.

Smaller things, unscheduled:

- **Assisted signup, further along.** Filling in `signup_automatable` from verified terms, and a dry-run mode that shows exactly what is about to be agreed to and paid. A human presses the last button. Always.
- **Weekly discovery scan.** `skeletonkey stale-check` already re-reads every verified price page and flags what moved, and `discover_api`/`propose_entry` already add vendors the index was missing. Next: running both on a schedule, and filling in `source` and `checked_date` from a human review step. Still `null` for anything it cannot verify.
- **Rotation and expiry.** `skeletonkey rotate <alias>` against providers with a key-management API, plus warnings on keys older than a chosen age.
- **Per-key budgets.** Decline at the proxy when an alias passes a spend or call-count ceiling, instead of finding out from a bill.
- **Per-call cost attribution.** Real numbers in the ledger's mostly-`NULL` `cost` column, from receipts and usage endpoints rather than a guess.
- **Smaller things.** `skeletonkey remove <alias>` (vault plus metadata), ledger export to CSV, request-scoped tokens so one agent run cannot reuse the proxy later, and a native Secure Input window instead of a localhost page (D10).

## Development

```bash
npm install
npm run build        # tsc -> dist/
npm test             # builds, then runs vitest (including the tarball smoke test)
npm run test:pack    # dry-run, pack, install in a temp prefix, check every bin
./scripts/demo.sh    # end-to-end, localhost only
```

The suite runs against the `encrypted-file` and `file` backends in temp
directories and covers:

- `keys.yaml` never contains a secret, and file modes are `0600`;
- the encrypted vault round-trips, uses a fresh salt and nonce per write, rejects a wrong passphrase, detects tampering, and **leaves no plaintext secret on disk**;
- the plaintext `file` backend is refused without the opt-in env var;
- the proxy injects the configured header in both modes, strips client-supplied auth headers, skips disabled and non-matching keys, writes no secret to any log, and records one ledger row per call;
- gateway mode rejects a missing or wrong `X-SkeletonKey-Token` (including a prefix of the right one) and never forwards the token upstream;
- the bind-safety rules — loopback default, Tailscale resolution and fallback, refusal of `0.0.0.0`/`::`, token required in gateway mode;
- **every MCP tool handler, called in-process with a stored fake secret, asserting that no response contains it**;
- the `apis.yaml` validator accepts the shipped file and rejects malformed entries including guessed prices, and the capability matcher finds the right entries without matching junk.

v0.3 adds:

- **the canary sweep** (`test/canary.test.ts`): a fake API key, password, card number and CVV are pushed through the real paths — the vault, the `bw` rung of the ladder, the Secure Input Popup — and then *every* tool response (including with hostile arguments), every runner page and API response, the runner log, every file under `SKELETONKEY_HOME` read as raw bytes, and all CLI output are swept for them; plus a second test proving no tool, argument, or runner route lets an agent enable a key or raise a cap;
- **the Bitwarden account lookup** (`test/bw-account.test.ts`, `test/bw-cli.test.ts`): every state of `bw` (missing, logged out, locked, unlocked, logged in as the wrong account) through both a fake runner and a **fake `bw` script on PATH** — asserting that the guidance names the install steps, `bw login <bound email>` and `BW_SESSION`, that nothing ever asks for or passes a master password, that explicit non-interactive Bitwarden setup refuses while `bw` is unusable and offers the encrypted-file or interactive skip paths, and that a vendor item belonging to a *different* mailbox never answers for that vendor;
- **the ladder** with fakes for every rung: it stops at Bitwarden, falls through a locked or missing `bw` without trying to unlock it, refuses a lookalike or plain-HTTP origin before asking any rung, redacts a rung that throws, and never logs a value;
- **the runner**: token-authed agent API with no secret-returning verb, the approval page (approve, deny, stale form token, caps written with the human's authority recorded), cancellation, the aggregator-fallback approval after a failed signup and the
  execution of that route against a **fake aggregator HTTP server** (cheapest
  *configured* carrier wins, the key comes out of the vault and appears in no
  response, log or file, `needs_human` with a signup URL when no key is
  configured, and the caps re-checked immediately before the call) (D14), the kill switch voiding pending approvals, loopback-only human pages, and a masked Secure Input Popup whose response never echoes the value;
- **the spend policy**: $0 defaults, the first-paid-action prompt, unknown cost never auto-approved, and cap writes refused without a human authority;
- **the redactor**: cards by Luhn, prefixed keys, labelled secrets, and `null` left alone because "nobody checked" is load-bearing here;
- **agent registration**: both agents, idempotent, preserving your own settings, refusing a `~/.claude.json` it cannot parse and a Codex entry you wrote yourself — all into a temp home, so the suite never touches your real one;
- **the `init` wizard** (`test/init-wizard.test.ts`): every step driven through injected fakes — a scripted prompt, a fake `bw`, a fake browser opener, a temp home — covering each step, each skip path, the `--yes`/non-TTY path (asserted to produce *no* wizard output), and the two invariants that matter: **no question containing "password", "passphrase", "CVV", "card number", "API key" or "secret" is ever put to a human**, and the card item is matched **by name only** so a stored card number is never read, printed or returned. One check allocates a real pty with `script(1)` to prove the TTY branch is the wizard;
- **the kill switch end to end**: through the built CLI and a live proxy, including that `resume` does not re-enable keys.

Node 22's `node:sqlite` is used for the ledger, so there is no native
dependency to compile. It is still flagged experimental in Node 22, and the CLI
suppresses that one warning.

## License

MIT — see [LICENSE](LICENSE).
