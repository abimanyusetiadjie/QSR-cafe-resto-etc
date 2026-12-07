import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  images: {
    formats: ["image/webp"],
    unoptimized: true,
  },
};

export default nextConfig;
