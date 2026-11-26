import { configProblems } from "./lib/config.server";

// Loads .env into process.env during development (Vite only exposes VITE_* variables, and only
// to client code). Values already set (by the Shopify CLI or the host) are never overridden.
// In production, set real environment variables instead.
if (process.env.NODE_ENV !== "production") {
  try {
    process.loadEnvFile();
  } catch {
    // No .env file: fine.
  }
}

if (process.env.NODE_ENV === "production") {
  const problems = configProblems();
  if (problems.length > 0) {
    throw new Error(`[mulla] Can't start, fix the configuration:\n- ${problems.join("\n- ")}`);
  }
}
