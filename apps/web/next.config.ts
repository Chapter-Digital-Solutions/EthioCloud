import type { NextConfig } from "next";

// The browser talks to the API through this app, so cookies stay on one host.
const apiProxyTarget =
  process.env.API_PROXY_TARGET ||
  `http://127.0.0.1:${process.env.API_PORT || 3011}`;

const nextConfig: NextConfig = {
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

export default nextConfig;
