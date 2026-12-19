import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

// The browser talks to the API through this app, so cookies stay on one host.
const apiProxyTarget =
  process.env.API_PROXY_TARGET ||
  `http://127.0.0.1:${process.env.API_PORT || 3001}`;

export default function nextConfig(phase: string): NextConfig {
  return {
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? ".next-dev" : ".next",
    poweredByHeader: false,
    compress: true,
    experimental: {
      optimizePackageImports: ["lucide-react"],
    },
    async rewrites() {
      return [
        {
          source: "/api/v1/:path*",
          destination: `${apiProxyTarget}/api/v1/:path*`,
        },
      ];
    },
  };
}
