/**
 * Tiny self-contained HTML pages for customers (served through the app proxy, outside the
 * embedded admin, so no Polaris here). No external assets, no scripts beyond the redirect.
 */

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const STYLE = `
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; background: Canvas; color: CanvasText; }
  main { max-width: 26rem; padding: 2rem 1.5rem; text-align: center; }
  h1 { font-size: 1.35rem; margin: 0 0 .5rem; }
  p { margin: 0 0 1.5rem; opacity: .8; }
  a.button { display: inline-block; padding: .75rem 1.25rem; border-radius: .5rem; background: #111; color: #fff; text-decoration: none; font-weight: 600; }
  @media (prefers-color-scheme: dark) { a.button { background: #fff; color: #111; } }
`;

function page(title: string, inner: string, status: number, head = ""): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
${head}
<style>${STYLE}</style>
</head>
<body><main>${inner}</main></body>
</html>`;

  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    },
  });
}

export interface PageAction {
  label: string;
  href: string;
}

export function messagePage(options: {
  title: string;
  body: string;
  action?: PageAction | null;
  status: number;
  /** Reloads the page after this many seconds (used while a payment is being confirmed). */
  refreshSeconds?: number;
}): Response {
  const button = options.action
    ? `<a class="button" href="${escapeHtml(options.action.href)}">${escapeHtml(options.action.label)}</a>`
    : "";
  const head = options.refreshSeconds ? `<meta http-equiv="refresh" content="${Math.round(options.refreshSeconds)}">` : "";

  return page(
    options.title,
    `<h1>${escapeHtml(options.title)}</h1><p>${escapeHtml(options.body)}</p>${button}`,
    options.status,
    head,
  );
}

/** Sends the browser to Mulla's hosted checkout (only https URLs are accepted). */
export function handoffPage(checkoutUrl: string): Response {
  const url = new URL(checkoutUrl);
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("Refusing to redirect to a non-https checkout URL.");
  }
  const safe = escapeHtml(url.toString());
  const js = JSON.stringify(url.toString()).replace(/</g, "\\u003c");

  return page(
    "Redirecting to Mulla",
    `<h1>Taking you to Mulla…</h1><p>If nothing happens, tap the button.</p><a class="button" href="${safe}">Pay with Mulla</a><script>location.replace(${js});</script>`,
    200,
    `<meta http-equiv="refresh" content="0;url=${safe}">`,
  );
}
