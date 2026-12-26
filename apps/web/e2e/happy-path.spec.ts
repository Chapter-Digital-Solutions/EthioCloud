import { test, expect } from '@playwright/test';

test.describe('Semay Happy Path E2E', () => {
  test('renders landing page, navigates to register/login, and protects console routes', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('body')).toContainText('Semay');

    // Navigate to login page
    await page.goto('/login');
    await expect(page.locator('input[type="email"]')).toBeVisible();
    await expect(page.locator('input[type="password"]')).toBeVisible();

    // Verify unauthenticated access to /new redirects to /login
    await page.goto('/new');
    await page.waitForURL(/\/login/);
    await expect(page).toHaveURL(/\/login/);
  });

  test('authenticated user can view starter templates on /new and billing plans on /billing', async ({ page }) => {
    // Seed non-sensitive display user profile and mock API responses for isolated E2E verification
    await page.addInitScript(() => {
      localStorage.setItem(
        'user',
        JSON.stringify({
          id: 'e2e-user-1',
          firstName: 'Abebe',
          lastName: 'Kebede',
          email: 'abebe@semay.et',
          role: 'USER',
        }),
      );
    });

    await page.route('**/api/v1/organizations', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'org-1', name: "Abebe's Workspace", role: 'OWNER' }]),
      });
    });

    await page.route('**/api/v1/github/repositories', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ connected: false, repositories: [] }),
      });
    });

    await page.route('**/api/v1/billing/plans', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'free',
            name: 'Free',
            priceEtb: 0,
            maxProjects: 2,
            maxMemoryMb: 512,
            maxCpu: 0.5,
            maxStorageMb: 1024,
            maxDatabases: 1,
          },
          {
            id: 'starter',
            name: 'Starter',
            priceEtb: 450,
            maxProjects: 10,
            maxMemoryMb: 2048,
            maxCpu: 1.0,
            maxStorageMb: 20480,
            maxDatabases: 5,
          },
        ]),
      });
    });

    await page.route('**/api/v1/billing/subscription', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          subscription: { id: 'sub-1', planId: 'free', status: 'ACTIVE', provider: 'FREE', currentPeriodEnd: null },
          plan: { id: 'free', name: 'Free', priceEtb: 0, maxProjects: 2, maxMemoryMb: 512, maxCpu: 0.5, maxStorageMb: 1024, maxDatabases: 1 },
          usage: { projectsCount: 0, databasesCount: 0, allocatedStorageMb: 0, usedStorageMb: 0 },
          payments: [],
        }),
      });
    });

    await page.goto('/new');
    await expect(page.getByText(/Starter templates/i)).toBeVisible();
    await expect(page.getByText('Next.js Fullstack')).toBeVisible();
    await expect(page.getByText('Node.js REST API')).toBeVisible();
    await expect(page.getByText('Static Landing Site')).toBeVisible();
    await expect(page.getByRole('button', { name: /ZIP Upload/i })).toBeVisible();
    await expect(page.locator('option[value="laravel"]')).toBeAttached();
    await expect(page.locator('option[value="springboot"]')).toBeAttached();
    await expect(page.locator('option[value="go"]')).toBeAttached();
    await expect(page.locator('option[value="dotnet"]')).toBeAttached();

    await page.goto('/projects');
    await expect(page.getByRole('button', { name: 'Active Projects' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Archived Projects' })).toBeVisible();

    await page.goto('/billing');
    await expect(page.getByRole('heading', { name: 'Billing' })).toBeVisible();
    await expect(page.getByText('450')).toBeVisible();
  });

  test('loads /templates and all ConsoleShell sidebar routes with zero 404s', async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => {
      localStorage.setItem(
        'user',
        JSON.stringify({
          id: 'e2e-admin-1',
          firstName: 'Abebe',
          lastName: 'Kebede',
          email: 'abebe@semay.et',
          role: 'SUPER_ADMIN',
        }),
      );
    });

    await page.route('**/api/v1/**', async (route) => {
      const url = route.request().url();
      if (url.includes('/organizations') && url.endsWith('/members')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ members: [], invitations: [] }) });
      }
      if (url.includes('/organizations')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 'org-1', name: "Abebe's Workspace", role: 'OWNER' }]) });
      }
      if (url.includes('/projects/metrics/summary')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ range: '24h', activeContainers: 0, storageUsedMb: 0, storageQuotaMb: 1024, projects: [], series: [], deploymentActivity: [] }) });
      }
      if (url.includes('/projects/metrics/overview')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ counts: { totalApplications: 0, runningDeployments: 0, databases: 0, domains: 0 }, resources: { cpuPercent: 0, memoryPercent: 0, storagePercent: 0 }, deploymentActivity: [], recentActivity: [], domains: [], monitoring: { successRate: 100, avgCpuPercent: 0, avgMemoryMb: 0, activeContainers: 0, totalDeployments: 0, failedDeployments: 0 } }) });
      }
      if (url.includes('/admin/overview')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: { total: 1, active: 1, suspended: 0 }, projects: { total: 0, active: 0 }, deployments: { total: 0, ready: 0, failed: 0 }, databases: 0, buckets: 0, revenueEtb: 0 }) });
      }
      if (url.includes('/billing/subscription')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ subscription: { id: 'sub-1', planId: 'free', status: 'ACTIVE', provider: 'FREE', currentPeriodEnd: null }, plan: { id: 'free', name: 'Free', priceEtb: 0, maxProjects: 2, maxMemoryMb: 512, maxCpu: 0.5, maxStorageMb: 1024, maxDatabases: 1 }, usage: { projectsCount: 0, databasesCount: 0, allocatedStorageMb: 0, usedStorageMb: 0 }, payments: [] }) });
      }
      if (url.includes('/auth/profile')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { id: 'e2e-admin-1', firstName: 'Abebe', lastName: 'Kebede', email: 'abebe@semay.et', role: 'SUPER_ADMIN', emailVerified: true, hasPassword: true, linkedProviders: [] } }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    });

    const routes = [
      '/dashboard',
      '/projects',
      '/new',
      '/templates',
      '/databases',
      '/storage',
      '/domains',
      '/monitoring',
      '/teams',
      '/audit-logs',
      '/api-keys',
      '/notifications',
      '/billing',
      '/settings',
      '/admin',
    ];

    for (const r of routes) {
      const res = await page.goto(r);
      expect(res?.status()).toBeLessThan(400);
      await expect(page.getByRole('link', { name: 'Overview' }).first()).toBeVisible();
    }

    await page.goto('/templates');
    await expect(page.getByRole('heading', { name: 'Templates' })).toBeVisible();
    await expect(page.getByText('Next.js 15 Full-Stack App')).toBeVisible();
    await page.getByRole('link', { name: /Deploy Template/i }).first().click();
    await page.waitForURL(/\/new\?template=nextjs/);
    await expect(page.locator('input[value="semay-nextjs-app"]')).toBeVisible();
  });

  test('non-mocked API integration: verifies live /health and rejects invalid /login credentials', async ({ page, request }) => {
    const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1';
    const health = await request.get(`${apiBase}/health`);
    test.skip(!health.ok(), 'Live Semay API is not running on port 3001');

    const body = await health.json();
    expect(body.status).toBe('ok');

    await page.goto('/login');
    await page.fill('input[type="email"]', 'nonexistent-e2e@semay.et');
    await page.fill('input[type="password"]', 'WrongPassword123!');
    await page.click('button[type="submit"]');
    await expect(page.getByText(/invalid|credentials|not found/i)).toBeVisible({
      timeout: 10_000,
    });
  });
});
