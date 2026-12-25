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
