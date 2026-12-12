import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // `next dev` writes an AGENTS.md into the project by default; keep it out of this repo
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
