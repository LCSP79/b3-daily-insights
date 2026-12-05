import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // The admin page's server actions read the seed CSV from disk.
  outputFileTracingIncludes: {
    "/admin": ["./data/seed/**/*"],
  },
};

export default nextConfig;
