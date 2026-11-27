import { networkInterfaces } from "node:os";
import { resolve } from "node:path";
import type { NextConfig } from "next";

/** Where the Next.js server reaches the API. The browser only ever calls same-origin /api/v1. */
const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? "http://localhost:4100";

/** Allow opening the dev server via this machine's LAN IPs (plus any extra hosts in ALLOWED_DEV_ORIGINS). */
const lanHosts = Object.values(networkInterfaces())
  .flat()
  .filter((n) => n && n.family === "IPv4" && !n.internal)
  .map((n) => n!.address);
const extraHosts = (process.env.ALLOWED_DEV_ORIGINS ?? "").split(",").map((h) => h.trim()).filter(Boolean);

const nextConfig: NextConfig = {
  transpilePackages: ["@bss/core"],
  // self-contained server for the Docker image (monorepo root so workspace packages are traced)
  ...(process.env.DOCKER_BUILD ? { output: "standalone" as const, outputFileTracingRoot: resolve(process.cwd(), "../..") } : {}),
  allowedDevOrigins: [...lanHosts, ...extraHosts],
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${API_INTERNAL_URL}/api/v1/:path*` }];
  },
};

export default nextConfig;
