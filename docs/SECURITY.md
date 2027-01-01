# Semay Security & Isolation Architecture

## 1. User Container Hardening (`AppRunnerService`)
Every user application container is launched with:
- **Memory limit:** `--memory=<mb>m` (e.g., `512m` = `536870912` bytes) and `--memory-swap=<mb>m`
- **CPU limit:** `--cpus=<n>` (e.g., `0.5` = `500000000` NanoCpus)
- **PID limit:** `--pids-limit=128` (prevents fork bombs)
- **Non-root user:** `USER 1000:1000` (`--user 1000:1000`)
- **Dropped capabilities:** `--cap-drop=ALL --security-opt=no-new-privileges:true`
- **Per-project network:** `semay-net-<projectId>`

## 2. Known Risks & Production Mitigations

### 2.1 Docker Socket Access (`docker.sock`)
- **Risk:** `apps/api` (the control plane + BullMQ build worker) mounts `/var/run/docker.sock` in `docker-compose.prod.yml` to build and run user containers. User containers **never** mount `docker.sock`.
- **Future Fix:** Place `tecnativa/docker-socket-proxy` between `api` and `/var/run/docker.sock` with only `CONTAINERS`, `IMAGES`, `NETWORKS`, and `EXEC` enabled, or run builds inside rootless BuildKit / DinD workers.

### 2.2 Inter-Bridge & Host-Gateway Network Isolation
- **Finding:** By default, Docker's Linux bridge allows packets between different bridge subnets (`172.25.0.0/16` -> `172.26.0.0/16`) and to host ports bound on `0.0.0.0`.
- **Mitigations:**
  1. In `docker-compose.prod.yml`, `postgres`, `redis`, and `minio` do **not** publish ports to the host.
  2. In `docker-compose.yml` (local dev), `postgres` and `redis` bind to `127.0.0.1` (`127.0.0.1:5433:5432`, `127.0.0.1:6381:6379`) instead of `0.0.0.0`.
  3. On the production Linux VPS, apply `DOCKER-USER` iptables rules dropping forwarded traffic between `br-+` user networks and the platform backend bridge.

### 2.3 Off-Server Backups
- `PlatformBackupService` runs daily `pg_dump` snapshots into MinIO (`semay-platform-backups`).
- **Recommendation:** Configure a weekly `rclone sync` or S3 replication cron job to copy `semay-platform-backups` off the VPS to external object storage (e.g., Cloudflare R2 / Backblaze B2) so a host disk failure does not destroy backups.

## 3. Product-level hardening (2026-12-31 sprint)

- **Execution:** argv-only process spawning in deploy/platform paths (no
  `shell:true` with user input); branch/repo-URL/image allowlists; https-only
  repos, no embedded credentials; archive zip-slip/symlink/size guards;
  escaping-symlink scan of cloned workspaces.
- **Tenant isolation:** ownership checks on every endpoint and log stream;
  cross-tenant IDs return 404; VIEWER cannot read secrets, DB credentials,
  logs, audit logs, or API keys; member removal revokes their API keys.
- **Auth:** 2FA enforced at password/OAuth/OTP login, TOTP step replay
  protection, hashed single-use backup codes, hashed OTP/reset/invite
  tokens, refresh rotation/revocation, no account enumeration, production
  boot fails on weak/missing JWT/encryption secrets or email provider.
- **Billing:** sandbox/test keys can never unlock paid plans in production;
  webhooks verify signature + amount + currency + provider and are
  idempotent; Birr Spend Guard hard cap (see README).
- **Containers:** per-project networks, build network + CPU/mem/ulimit caps,
  non-root, cap-drop, read-only rootfs where feasible, tenant ports bound to
  the project-network gateway (not 0.0.0.0), crash-loop cap, log rotation.
  Pods: official-image allowlist, no outbound network by default.
- **Prod compose:** only 80/443 public; required secrets (no defaults);
  pinned images; Chainguard MinIO digest must be pinned after first pull.
- **Backups:** sha256-verified platform DB backups, pre-restore safety
  snapshot, single-transaction restore. Still copy backups off-host.
- Residual risks: docker.sock in API container (see 2.1), bridge-to-bridge
  traffic needs host firewall rules (2.2), DNS-rebinding TOCTOU mitigated
  but not IP-pinned, volume size is a declared quota not a hard disk cap.
