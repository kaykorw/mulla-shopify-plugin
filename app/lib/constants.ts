/** Values shared by server code and admin pages (safe to ship to the browser). */

/** Scopes the app's Mulla key needs, as named in the Mulla dashboard. */
export const REQUIRED_KEY_SCOPES = ["CHARGES", "WEBHOOKS"] as const;
