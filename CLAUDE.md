# LoopCoreNXT24Innovator

## Git clone/push workflow

This repo's own remote (`origin`, `github.com/Mayank-merkle/LoopCoreNXT24Innovators`) has no git credential helper configured — `git push`/private `git clone` fail with "could not read Username" unless auth is supplied per-command. The same is true for the demo repo the deployed pipeline's shared workspace clones (`LOOPCORE_REPO_URL` in `agentcore/.env.local`, currently `github.com/Mayank-merkle/nxt-poc`).

Both use the same classic PAT, stored in `agentcore/.env.local` (gitignored) as `GITHUB_TOKEN` / `GITHUB_USERNAME`. **Always use `scripts/git-auth.sh` for this — don't inline the header-construction incantation in a one-off command.** Repeating it inline is error-prone to retype and, more importantly, can read as credential obfuscation to an automated reviewer even when it isn't; a single reviewable script that never echoes the token is clearer for both a human and a sandboxed agent to reason about.

```bash
source scripts/git-auth.sh   # must be sourced, not executed, from the project root
git push origin main
git clone "$LOOPCORE_REPO_URL" /some/dir
```

The script also self-checks the token against `api.github.com/user` before setting anything up, and fails fast with a clear message if it's dead:

```
git-auth.sh: GITHUB_TOKEN is rejected by GitHub (HTTP 401) — it's expired or revoked. Get a fresh PAT and update agentcore/.env.local.
```

**If you see that:** this has happened before — the PAT this project uses gets revoked/rotated periodically, and git's own error for it ("could not read Username for 'https://github.com': No such device or address") looks like a config problem but isn't one. Don't re-debug the header-construction mechanism (it's already confirmed correct) — ask the user for a fresh PAT, update `GITHUB_TOKEN` in `agentcore/.env.local`, and redeploy (see below) so the running agent picks up the new token too — CDK forwards `.env.local` into the deployed runtime's env vars at deploy time, so the old dead token stays live there until you do.

Only push when the user has actually asked for it. A `git commit` does not imply push, and `cdk deploy` (see below) never needs it — CDK packages the local working directory directly, it does not read from GitHub.

## Deploying

```bash
cd agentcore/cdk && ./node_modules/.bin/tsc -p . && ./node_modules/.bin/cdk deploy --require-approval never
```

This is the real deploy path — the `agentcore` CLI's `deploy`/`status`/`invoke` subcommands are broken in this environment (Node v18 incompatibility with the bundled CLI's JS). Use `aws bedrock-agentcore-control` / `boto3.client("bedrock-agentcore")` directly instead for any status checks or live invocation.

**Always run `tsc -p .` (not `--noEmit`) before `cdk deploy`.** Invoking the `cdk` binary directly skips the `npm run build` step `package.json`'s own `cdk` script would normally do — CDK then synthesizes from a stale `dist/`, deploys "successfully," and silently ships none of your edits. Hit this twice live (readEnvLocal's path fix, then the invoke-proxy Lambda) before catching it.

## Running the RelayCode UI (`web/`)

RelayCode (the Next.js approval-portal frontend in `web/`) needs Node ≥20; this environment's default `node` is v18.20.8, so use the Node 22 already installed via `nvm`. To view it through the workshop's public CloudFront proxy (so it's reachable outside this sandbox, e.g. for the user to check in their own browser):

```bash
cd web
source ~/.nvm/nvm.sh && nvm use 22
NEXT_BASE_PATH=/app/8510 nohup npm run dev -- --port 8510 > /tmp/nextdev.log 2>&1 &
disown
```

Then open `$WORKSHOP_URL/app/8510/`. Port 8510 (not 8501/8502) is deliberate — those two require Code Editor login even externally, which blocks a plain browser visit.

This already works end-to-end — three real, non-obvious fixes are in place for it, don't re-debug these if the page loads blank or 404s again for an unrelated reason:
1. **`next.config.ts`** sets `basePath`/`assetPrefix` from `NEXT_BASE_PATH` — without it, Next emits root-relative `/_next/*` asset links that bypass the `/app/8510/` proxy prefix entirely (404/403).
2. **`next.config.ts`** sets `allowedDevOrigins: ["<the CloudFront domain>"]` — without it, Next's dev server silently blocks cross-origin HMR/dev-resource requests from the proxy's domain, which breaks client hydration (the page loads but renders blank with just the background color, no errors shown).
3. **`/etc/nginx/conf.d/code-editor.conf`** has a custom `location ^~ /app/8510 { proxy_pass http://127.0.0.1:8510; }` block (added ahead of the generic `^/app/([1-9]\d*)/(.*)` rule). The generic rule *strips* the `/app/<port>/` prefix before forwarding — fine for apps that don't know they're behind a proxy, but wrong for RelayCode since its `basePath` is set to expect that exact prefix. If you change the port RelayCode runs on, this block (and `NEXT_BASE_PATH`) both need updating to match, and run `sudo nginx -t && sudo systemctl reload nginx` after editing. After any nginx change, also invalidate the CloudFront cache for that path (`aws cloudfront create-invalidation --distribution-id <id> --paths "/app/8510*"`) — stale redirect responses get cached and will look like the fix didn't work.

RelayCode reads two env vars from `web/.env.local` (gitignored) to talk to the real pipeline: `NEXT_PUBLIC_AGENT_API_URL` (the invoke-proxy Lambda's Function URL — see its `CfnOutput` after `cdk deploy`) and `NEXT_PUBLIC_FEATURE_ID` (which feature's state to load, currently `pagination-demo`). Only Scope/Stories/Criteria are wired to real data today — see `web-vs-backend-mapping.html` for exactly what's real vs. mocked.
