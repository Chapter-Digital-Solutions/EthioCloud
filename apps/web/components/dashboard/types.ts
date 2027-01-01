export interface DashboardDeployment {
  id: string;
  status: string;
  url: string | null;
  failureReason?: string | null;
  branch?: string | null;
  commitHash?: string | null;
  createdAt?: string;
}

export interface DashboardProject {
  id: string;
  name: string;
  framework: string;
  status: string;
  repositoryUrl?: string | null;
  sourceType?: string | null;
  tags?: string[];
  archivedAt?: string | null;
  replicas?: number;
  createdAt: string;
  deployments: DashboardDeployment[];
  branch?: string;
}

export interface CustomDomainItem {
  id: string;
  domain: string;
  target: string;
  status: "ACTIVE" | "PENDING_DNS";
  sslStatus: "SECURED" | "LOCAL_INTERNAL" | "PROVISIONING" | "PENDING" | string;
  redirectTo?: string | null;
  redirectStatusCode?: number | null;
}

export interface OverviewMetrics {
  counts: {
    totalApplications: number | null;
    runningDeployments: number | null;
    databases: number | null;
    domains: number | null;
  };
  /** Sections the API could not load; their counts are null, not zero. */
  unavailable?: string[];
  resources: {
    cpuPercent: number | null;
    memoryPercent: number | null;
    storagePercent: number | null;
    vcpuUsed?: number | null;
    vcpuLimit?: number | null;
    memoryUsedMb?: number | null;
    memoryLimitMb?: number | null;
    storageUsedMb?: number | null;
    storageLimitMb?: number | null;
  };
  deploymentActivity: Array<{ day: string; count: number | null }>;
  recentActivity: Array<{
    id: string;
    type: "deploy" | "database" | "domain";
    title: string;
    subtitle: string;
    createdAt: string;
  }>;
  domains: CustomDomainItem[];
  monitoring: {
    successRate: number | null;
    avgCpuPercent: number | null;
    avgMemoryMb: number | null;
    activeContainers: number | null;
    totalDeployments: number | null;
    failedDeployments: number | null;
  };
}
