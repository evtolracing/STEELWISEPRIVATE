import path from 'path';
import { fileURLToPath } from 'url';

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // The website lives in its own folder inside the SteelWise repository; trace files from here only.
  outputFileTracingRoot: path.dirname(fileURLToPath(import.meta.url)),
  experimental: { serverActions: { bodySizeLimit: '2mb' } },
};
export default nextConfig;
