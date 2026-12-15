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
    totalApplications: number;
    runningDeployments: number;
    databases: number;
    domains: number;
  };
  resources: {
    cpuPercent: number;
    memoryPercent: number;
    storagePercent: number;
    vcpuUsed?: number;
    vcpuLimit?: number;
    memoryUsedMb?: number;
    memoryLimitMb?: number;
    storageUsedMb?: number;
    storageLimitMb?: number;
  };
  deploymentActivity: Array<{ day: string; count: number }>;
  recentActivity: Array<{
    id: string;
    type: "deploy" | "database" | "domain";
    title: string;
    subtitle: string;
    createdAt: string;
  }>;
  domains: CustomDomainItem[];
  monitoring: {
    successRate: number;
    avgCpuPercent: number;
    avgMemoryMb: number;
    activeContainers: number;
    totalDeployments: number;
    failedDeployments: number;
  };
}
