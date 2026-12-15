import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The site lives inside the scriptcam package, whose own lockfile would otherwise be taken as the root.
  turbopack: { root: import.meta.dirname },
};

export default nextConfig;
