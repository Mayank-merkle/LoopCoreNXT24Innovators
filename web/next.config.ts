import type { NextConfig } from "next";

// This workshop environment exposes a locally-running app at
// $WORKSHOP_URL/app/<port>/ via a CloudFront proxy that only forwards that
// exact path prefix — Next's default root-relative /_next/* asset URLs 404
// through it (confirmed: 403 at the CloudFront root). Setting basePath to
// match makes Next emit every asset/link under the same prefix the proxy
// actually forwards. Only set when running under that proxy (NEXT_BASE_PATH
// env var) so local-only dev at the bare port still works normally.
const basePath = process.env.NEXT_BASE_PATH || "";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  ...(basePath ? { basePath, assetPrefix: basePath } : {}),
  // Without this, Next's dev server blocks HMR/dev-resource requests whose
  // Origin header isn't localhost — confirmed live via "Blocked cross-origin
  // request to Next.js dev resource /app/8510/_next/hmr" in the dev log,
  // which silently breaks client hydration (blank page) when loaded through
  // the CloudFront proxy instead of localhost directly.
  allowedDevOrigins: ["d1ebv3ikkzpgf7.cloudfront.net"],
};

export default nextConfig;
