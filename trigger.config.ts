import { existsSync } from "node:fs";
import { defineConfig } from "@trigger.dev/sdk";

// The CLI evaluates this file before it loads any env files, so read them here.
// Same precedence as Next.js: .env.local wins over .env.
for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

// A deploy loads this file again inside the build to index tasks. Only the
// environment's own variables exist there, so the ref can't be required.
const project = process.env.TRIGGER_PROJECT_REF;
if (!project && !process.env.TRIGGER_INDEXING) {
  throw new Error("TRIGGER_PROJECT_REF is not set (Trigger.dev dashboard > Project settings)");
}

export default defineConfig({
  project: project ?? "",
  dirs: ["./src/trigger"],
  runtime: "node",
  // Per attempt. Time spent waiting on child tasks doesn't count.
  maxDuration: 600,
  retries: {
    enabledInDev: true,
    default: {
      maxAttempts: 3,
      minTimeoutInMs: 1_000,
      maxTimeoutInMs: 30_000,
      factor: 2,
      randomize: true,
    },
  },
});
