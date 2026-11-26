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

export {};
