import type { NextConfig } from "next";

/** `NEXT_OUTPUT=export npm run build` writes a static site to ./out (Cloudflare Pages, any file host). */
const config: NextConfig = {
  reactStrictMode: true,
  ...(process.env.NEXT_OUTPUT === "export" ? { output: "export" as const, trailingSlash: true } : {}),
};

export default config;
