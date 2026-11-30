# Semay Container Containment & Malicious-App Test Report

**Date:** 2026-11-30  
**Runtime:** Docker Engine `29.9.2` (`node:20-alpine`)  
**Hardening Flags Applied (matching `AppRunnerService`):**
- Dedicated isolated bridge network (`--network semay-net-malicious-test`)
- Non-root execution (`--user 1000:1000`)
- All Linux capabilities dropped (`--cap-drop=ALL`, `--security-opt=no-new-privileges:true`)
- Resource & PID limits (`--memory=128m`, `--cpus=0.5`, `--pids-limit`)

## Test Results

| Attack Vector | Command / Behavior | Observed Result | Status |
|---|---|---|---|
| **Memory Hog** | `while(true){a.push(Buffer.alloc(16*1024*1024, 1));}` | Container terminated with exit code **`137`** (cgroup OOM killer); host unaffected | **CONTAINED** |
| **Fork Bomb** | Spawning 20 background `sleep 2` child processes (`--pids-limit=16`) | Exit code **`2`**: `sh: can't fork: Resource temporarily unavailable` | **CONTAINED** |
| **Internal Port Scan** | TCP probe against `ethiocloud-postgres` ports `5432, 5433, 6379, 6381, 9000` | `["5432:TIMEOUT","5433:TIMEOUT","6379:TIMEOUT","6381:TIMEOUT","9000:TIMEOUT"]` | **ISOLATED** |
