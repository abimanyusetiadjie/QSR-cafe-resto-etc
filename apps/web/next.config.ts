import type { NextConfig } from "next";

const apiOrigin = (
  process.env.INTERNAL_API_BASE_URL ||
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  "http://localhost:8080/api/v1"
).replace(/\/api\/v1\/?$/, "");

const nextConfig: NextConfig = {
  // Vercel handles Next.js bundling natively; Docker all-in-one uses standalone output.
  output: process.env.VERCEL ? undefined : "standalone",
  reactStrictMode: true,
  images: {
    formats: ["image/webp"],
    unoptimized: true,
  },
  async rewrites() {
    return [
      {
        source: "/uploads/:path*",
        destination: `${apiOrigin}/uploads/:path*`,
      },
    ];
  },
};

export default nextConfig;
