export function formatRelativeTime(dateInput: string | Date | null | undefined): string {
  if (!dateInput) return "Never";
  const ts = new Date(dateInput).getTime();
  if (Number.isNaN(ts)) return "Never";

  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} minute${diffMin === 1 ? "" : "s"} ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hour${diffHr === 1 ? "" : "s"} ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays} day${diffDays === 1 ? "" : "s"} ago`;
  return new Date(ts).toLocaleDateString();
}

export function formatFullDate(dateInput: string | Date | null | undefined): string {
  if (!dateInput) return "";
  const d = new Date(dateInput);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString();
}

export function formatFrameworkLabel(framework?: string | null, appType?: string | null): string {
  const fw = (framework || "").toLowerCase();
  const fwMap: Record<string, string> = {
    nextjs: "Next.js",
    nestjs: "NestJS",
    express: "Express",
    nodejs: "Node.js",
    fastapi: "FastAPI",
    django: "Django",
    python: "Python",
    php: "PHP",
    laravel: "Laravel",
    java: "Java",
    springboot: "Spring Boot",
    go: "Go",
    dotnet: ".NET / ASP.NET Core",
    react: "React",
    vue: "Vue",
    angular: "Angular",
    static: "Static",
    docker: "Docker",
  };
  if (fwMap[fw]) return fwMap[fw];

  const typeMap: Record<string, string> = {
    FULLSTACK_SSR: "Full-stack",
    BACKEND: "Backend API",
    FRONTEND_STATIC: "Static site",
    DOCKER: "Docker",
  };
  if (appType && typeMap[appType]) return typeMap[appType];
  return framework || "Service";
}

export function formatAppTypeLabel(appType?: string | null): string {
  const map: Record<string, string> = {
    FULLSTACK_SSR: "Full-stack",
    BACKEND: "Backend API",
    FRONTEND_STATIC: "Static site",
    DOCKER: "Docker",
  };
  return (appType && map[appType]) || appType || "Service";
}

export function formatStatusLabel(status?: string | null): string {
  const s = (status || "").toUpperCase();
  if (s === "READY" || s === "ACTIVE") return "Live";
  if (s === "BUILDING") return "Building";
  if (s === "QUEUED") return "Queued";
  if (s === "ERROR" || s === "FAILED") return "Error";
  if (s === "CANCELLED") return "Cancelled";
  if (s === "STOPPED") return "Stopped";
  return status || "Unknown";
}
