/**
 * Configuration problems, as messages naming the variable and the fix. Empty when all is well.
 * Production refuses to start with any of these, rather than failing on a customer's payment.
 */
export function configProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = [];
  for (const name of ["SHOPIFY_API_KEY", "SHOPIFY_API_SECRET", "SHOPIFY_APP_URL", "SCOPES", "DATABASE_URL"]) {
    if (!env[name]?.trim()) problems.push(`${name} is not set.`);
  }
  const appUrl = env.SHOPIFY_APP_URL?.trim();
  if (appUrl && !/^https:\/\//.test(appUrl)) problems.push("SHOPIFY_APP_URL must start with https://.");
  if (!/^[0-9a-fA-F]{64}$/.test(env.APP_ENCRYPTION_KEY?.trim() ?? "")) {
    problems.push("APP_ENCRYPTION_KEY must be 64 hex characters (32 random bytes): openssl rand -hex 32");
  }
  const cron = env.CRON_SECRET?.trim() ?? "";
  if (cron && cron.length < 16) problems.push("CRON_SECRET must be at least 16 characters (or left unset).");

  return problems;
}
