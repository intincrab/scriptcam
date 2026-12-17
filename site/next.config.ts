import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The site lives inside the scriptcam package, whose own lockfile would otherwise be taken as the root.
  turbopack: { root: import.meta.dirname },
  // STATIC_EXPORT=1 writes plain files to out/ for static hosts such as Cloudflare Pages; Vercel builds as usual.
  output: process.env.STATIC_EXPORT ? 'export' : undefined,
};

export default nextConfig;
