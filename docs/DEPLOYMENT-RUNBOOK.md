# Semay deployment runbook + beta gate

Do not invite users until every box below passes on the real server.
Semay is single-server today: no uptime/latency promise until proven.

## 1. Server prep
- [ ] Linux VPS, Docker Engine + Compose v2, ports 80/443 open; everything else closed.
- [ ] `mkdir -p /opt/semay/builds /opt/semay/data` (bind-mounted at identical paths).
- [ ] Host firewall: DOCKER-USER rules dropping forwarded traffic between tenant
      bridge networks (`br-+`) and the platform backend bridge (docs/SECURITY.md 2.2).
- [ ] DNS: `BASE_DOMAIN` and `*.BASE_DOMAIN` A records -> server IP.

## 2. Configure
- [ ] Copy `.env.example` to `.env`; set every production-required value.
      `JWT_SECRET`/`ENCRYPTION_KEY`: distinct, >=32 chars (`openssl rand -hex 32`).
      POSTGRES/REDIS/MINIO passwords: strong, URL-safe, no defaults exist.
      `WEBHOOK_SIGNING_SECRET`, SMTP or `RESEND_API_KEY`, live `CHAPA_SECRET_KEY`
      + `CHAPA_WEBHOOK_SECRET` (or full Telebirr config).
- [ ] `docker compose -f docker-compose.prod.yml pull` — confirm every pinned
      image tag exists; then pin the Chainguard MinIO digest from the pull
      output into both compose files (replace `:latest`).

## 3. Database
- [ ] `npx prisma migrate deploy --schema packages/database/prisma/schema.prisma`
      (existing DBs created by old `db push`: baseline first with
      `prisma migrate resolve --applied 20261231000000_init` after verifying
      schema parity — do not re-run init SQL on a live DB).
- [ ] API boots; `GET /api/v1/health` ok; only 80/443 reachable from outside
      (`nmap` from another network: 2019/3000/3001/5432/6379/9000 closed).

## 4. Real-server proof (each must pass, record date/result)
- [ ] Git deploy of a real repo -> container up, health check passes, HTTPS
      URL serves the app; second deploy swaps traffic; rollback works.
- [ ] Hostile deploy attempts rejected: http/credentialed repo URL, branch
      with shell metacharacters, `:latest` prebuilt image.
- [ ] Managed database provisioned; app connects; VIEWER sees masked
      credentials; backup + restore into a scratch DB succeeds.
- [ ] MinIO bucket created private by default; presigned URL works and
      expires; quota enforced; Chainguard minio-init chown works on a
      fresh volume.
- [ ] Custom domain: DNS verification, Caddy ACME cert issued, TLS served;
      platform subdomain cannot be claimed as a custom domain.
- [ ] Small LIVE Chapa payment (e.g. Starter) settles, plan upgrades;
      duplicate webhook delivery does not double-extend; tampered
      amount/currency webhook rejected; sandbox checkout returns 403 in prod.
- [ ] Birr Spend Guard: set cap below Pro price -> checkout blocked with
      SPEND_CAP_EXCEEDED; existing app keeps running; raise cap -> works.
- [ ] Cross-tenant: second account cannot read first account's project,
      logs, env vars, or database credentials (404/403).
- [ ] Crash-looping app stops restarting (on-failure cap); cancel a running
      build actually stops it; disk-space guardrail message is clear.
- [ ] Off-host backup: copy `semay-platform-backups` off the VPS, restore
      drill on a scratch host, checksum verified. Schedule the copy (cron).
- [ ] Error tracking/alerting wired (operator choice) and a test alert fires.
- [ ] Support mailbox is `atoradepuda694@gmail.com` for now (Tsedenia's Gmail, set in product + `SUPPORT_EMAIL`); send a test contact-form message and confirm it arrives. Move to a branded mailbox later.
- [ ] Native-speaker review of Amharic strings; lawyer review of Privacy/Terms.

## 5. Operate
- Rotate secrets with `ENCRYPTION_KEY_PREVIOUS` during transition.
- Watch disk (builds/data), container count per plan quotas, backup age.
- Pricing decision pending owner review: Pro 1,800 ETB vs local bar
  (EthioDeploy Pro 1,399; Deploy.et Developer 899/Pro 1,499; AletCloud app
  hosting 360/app + DB 150, checked 2026-12-31) — justify or reprice.

## 6. AI providers (Copilot + Model Router)
- Copilot (chat + Deploy Doctor) tries providers in order **Gemini ->
  Groq -> OpenRouter -> Cloudflare Workers AI -> Claude -> OpenAI**
  (free tiers first, paid last), skipping any without a key. Set any
  subset in the server `.env` only — never in chat, git, or code:
  `GEMINI_API_KEY` (or `GOOGLE_AI_API_KEY`), `GROQ_API_KEY`,
  `OPENROUTER_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`
  (Workers AI permission only; `CLOUDFLARE_API_KEY` also accepted),
  `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`. With no key, Copilot still
  answers from workspace data / rule-based diagnosis and labels it
  honestly. Until the server exists, keys live in the operator's
  password manager only.
- Models: `GEMINI_MODEL` (default `gemini-2.5-flash`), `GROQ_MODEL`
  (default `openai/gpt-oss-20b`), `OPENROUTER_MODEL` (default
  `openrouter/free`), `CLOUDFLARE_AI_MODEL` (default
  `@cf/meta/llama-3.3-70b-instruct-fp8-fast`), `ANTHROPIC_MODEL`
  (default `claude-3-5-haiku-latest`), `OPENAI_MODEL` (default
  `gpt-4o-mini`). Copilot only runs cheap/free models (Gemini flash,
  Groq free-plan models, OpenRouter `:free` models only, Cloudflare
  `@cf/` models, Claude haiku, OpenAI mini/nano); a flagship/paid model
  in env is rejected on the Copilot path and that provider is skipped,
  so Copilot can never spend OpenRouter credits or flagship rates.
- Free-tier reality: Groq/OpenRouter/Cloudflare/Gemini free limits are
  small and change often; when one is exhausted the chain falls through
  to the next provider. Free answers are logged at 0 USD (they do not
  consume the daily USD cap) but still count toward the hourly quota.
  Data terms differ: Gemini free tier may use content to improve Google
  products, OpenRouter free models run on upstream providers, Groq and
  Cloudflare process under their own terms — the Copilot page discloses
  this and labels each answer with the provider that answered.
- Model Router deliberately stays Gemini/Claude/OpenAI only: it is a
  billed gateway with a price table, and free tiers are not resold to
  user prompts. The free providers serve Copilot only.
- Reorder/disable providers with
  `COPILOT_AI_PROVIDERS=gemini,groq,openrouter,cloudflare,claude,openai`
  (unknown names are dropped; a value with no known provider disables
  Copilot AI). Kill switches: `COPILOT_ENABLED=false`,
  `MODEL_ROUTER_ENABLED=false`. Spend bounds: per-plan hourly quota
  (shared with Model Router, answered requests only) and
  `MODEL_ROUTER_DAILY_USD_CAP` (default 5).
- [ ] With real keys on the server: ask Copilot an open-ended question
      and run Deploy Doctor on a failed deployment; confirm the answer
      label names the provider that answered. Then break keys one at a
      time (Gemini, then Groq, then OpenRouter, then Cloudflare) and
      confirm each next provider answers as fallback, with usage-log
      rows showing failed attempts at 0 cost + exactly one `200 OK`
      row per answered request. Confirm free-tier answers log 0 USD.


## 7. Platform admin, abuse, email, ops

- Superadmin: set `SEMAY_ADMIN_EMAIL` + `SEMAY_ADMIN_PASSWORD` in the server
  `.env` only (never in git/chat). On boot Semay creates the SUPER_ADMIN
  account if absent and forces a password change on first login; enable 2FA
  immediately after. Existing accounts are never password-reset by seeding.
- Admin console: `/admin` → Operations, Abuse & Errors (workspace
  suspend/unsuspend, plan override, ETB credit grants, abuse queue takedown,
  error events, email deliveries). All actions audit-logged; non-admins and
  API keys get 403.
- Abuse: disposable-email signup block, deploy rate limit
  (`SEMAY_MAX_DEPLOYS_PER_ORG_HOUR`), miner-pattern deploy block,
  brand-impersonation flags, public `/report-abuse`. Heuristics flag for
  human review; they do not prove intent.
- Email: set SMTP or `RESEND_API_KEY` plus `EMAIL_FROM` on your own domain
  (SPF/DKIM at your DNS host). Deliveries are logged in admin; failures retry
  once and never silently block core flows. Production without email config
  fails closed for OTP/invite mail.
- Health/status: `GET /api/v1/health`, `/api/v1/health/ready` (DB/Redis/
  storage, 503 when down), public `/status` page with recorded check
  history. Set `SEMAY_ALERT_WEBHOOK_URL` for deduped error-spike/health
  alerts. Server errors are grouped/sanitized in admin → Errors.
- MCP: `POST /api/v1/mcp` (JSON-RPC) with a Semay API key. Scopes:
  `projects:read`, `projects:deploy`, `billing:read`. Tools: list_projects,
  deploy_status, view_logs (redacted), trigger_redeploy, billing_status.
