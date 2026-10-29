import type { NextConfig } from "next";

// The API runs inside Next.js: pages/api/[...path].ts answers every /api/* request (see
// server/next-adapter.ts), so one deployment (Vercel) serves the whole of FIKA. To send /api/* to a
// separately hosted API instead (server/index.ts), set EXTERNAL_API_URL when building.
const externalApi = process.env.EXTERNAL_API_URL?.replace(/\/$/, "");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  reactCompiler: true,
  output: "standalone",
  poweredByHeader: false,
  outputFileTracingRoot: process.cwd(),
  turbopack: { root: process.cwd() },
  // Server-only packages of the API, loaded by Node.js as they are rather than bundled.
  serverExternalPackages: ["pg", "express", "nodemailer", "socket.io"],
  async rewrites() {
    return externalApi ? [{ source: "/api/:path*", destination: `${externalApi}/api/:path*` }] : [];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The desk's service worker is checked for a new version on every visit.
      { source: "/station-sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },
};

export default nextConfig;
