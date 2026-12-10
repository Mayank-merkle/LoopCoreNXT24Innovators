# LoopCoreNXT24Innovator

## Pushing to GitHub

This repo's own remote (`origin`, `github.com/Mayank-merkle/LoopCoreNXT24Innovators`) has no git credential helper configured — `git push` fails with "could not read Username" unless auth is supplied per-command. The same is true for the demo repo the deployed pipeline's shared workspace clones (`LOOPCORE_REPO_URL` in `agentcore/.env.local`, currently `github.com/Mayank-merkle/nxt-poc`).

Both use the same classic PAT, stored in `agentcore/.env.local` (gitignored) as `GITHUB_TOKEN` / `GITHUB_USERNAME`. To push either repo, pass it as an HTTP Basic auth header scoped to that one `git push` invocation — never set it globally or write it into any tracked git config:

```bash
set -a; source agentcore/.env.local; set +a
GIT_CONFIG_COUNT=1 \
GIT_CONFIG_KEY_0=http.extraHeader \
GIT_CONFIG_VALUE_0="Authorization: Basic $(printf '%s:%s' "${GITHUB_USERNAME:-oauth2}" "$GITHUB_TOKEN" | base64 -w0)" \
git push origin main
```

Run this from the repo whose remote you're pushing to. Don't `cat`/`echo` the token or `.env.local` itself — only use it inline inside the auth header as shown.

Only push when the user has actually asked for it. A `git commit` does not imply push, and `cdk deploy` (see below) never needs it — CDK packages the local working directory directly, it does not read from GitHub.

## Deploying

```bash
cd agentcore/cdk && ./node_modules/.bin/cdk deploy --require-approval never
```

This is the real deploy path — the `agentcore` CLI's `deploy`/`status`/`invoke` subcommands are broken in this environment (Node v18 incompatibility with the bundled CLI's JS). Use `aws bedrock-agentcore-control` / `boto3.client("bedrock-agentcore")` directly instead for any status checks or live invocation.
