import * as fs from 'fs';
import * as path from 'path';

/**
 * Observe & Security integration wiring: the cross-module pieces slices
 * A–D depend on must stay connected — EdgeCacheService shared as one
 * instance into ProjectsModule, and the public beacon controllers'
 * routes matching the credential-free CORS exemptions in main.ts.
 * Source-level checks because importing the Nest modules pulls ESM-only
 * queue packages into Jest.
 */
describe('Observe integration wiring', () => {
  const read = (rel: string) =>
    fs.readFileSync(path.join(__dirname, rel), 'utf8');

  it('PlatformModule provides and exports the shared EdgeCacheService', () => {
    const mod = read('./platform.module.ts');
    expect(mod).toMatch(/providers:\s*\[[^\]]*EdgeCacheService/);
    expect(mod).toMatch(/exports:\s*\[EdgeCacheService\]/);
  });

  it('ProjectsModule imports PlatformModule (per-project cache purge)', () => {
    const mod = read('../projects/projects.module.ts');
    expect(mod).toMatch(/imports:\s*\[[^\]]*PlatformModule/);
  });

  it('public beacon routes match the CORS exemptions in main.ts', () => {
    const toggles = read('./public-toggles.controller.ts');
    const telemetry = read('../projects/telemetry.controller.ts');
    const main = read('../main.ts');

    const togglePath = toggles.match(/@Controller\('([^']+)'\)/)?.[1];
    const telemetryPath = telemetry.match(/@Controller\('([^']+)'\)/)?.[1];
    expect(togglePath).toBe('public/toggles');
    expect(telemetryPath).toBe('telemetry');

    // Global prefix + controller path must equal the exempted prefixes,
    // and the exemption must never allow credentials.
    expect(main).toContain("setGlobalPrefix('api/v1')");
    expect(main).toContain(`'/api/v1/${telemetryPath}/'`);
    expect(main).toContain(`'/api/v1/${togglePath}'`);
    const exemption = main.slice(
      main.indexOf('Public beacons'),
      main.indexOf('app.enableCors'),
    );
    expect(exemption).toContain("'Access-Control-Allow-Origin', '*'");
    expect(exemption).not.toContain('Allow-Credentials');
  });

  it('support tickets controller is registered in UsersModule', () => {
    const mod = read('../users/users.module.ts');
    expect(mod).toContain('SupportTicketsController');
    expect(mod).toContain('SupportTicketsService');
  });
});
