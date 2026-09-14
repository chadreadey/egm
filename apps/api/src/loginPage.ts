// The password login page server.ts serves in place of the browser's basic-auth dialog. Plain
// server-rendered HTML — it must work before the SPA bundle is allowed to load, so it cannot
// be part of apps/web. Tokens (colors, type) mirror apps/web/tailwind.config.js and
// apps/web/index.html so it reads as part of the product; keep the two in sync by hand.

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/** Renders the login page; `error` (already plain text, escaped here) is shown inline above the
 * button as an alert — e.g. after a wrong password or when the attempt limiter trips. */
export function renderLoginPage(error?: string): string {
  const alert = error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Sign in · Evidence Gap Mapper</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Serif:wght@400;500&display=swap" rel="stylesheet">
<style>
:root{--porcelain:#F6F8F6;--ink:#16262E;--teal:#0E7C7B;--amber:#B96D00;--amber-bg:#FFF7EA;--line:#DCE4E0;--muted:#5B6B72;--danger:#B42318;
  --serif:"IBM Plex Serif",Georgia,serif;--sans:"IBM Plex Sans",system-ui,sans-serif;--mono:"IBM Plex Mono",ui-monospace,monospace;color-scheme:light}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;background:var(--porcelain);color:var(--ink);font-family:var(--sans);font-size:15px;line-height:1.5;-webkit-font-smoothing:antialiased;display:grid;place-items:center;padding:24px}
.card{width:100%;max-width:440px;background:#fff;border:1px solid var(--line);border-radius:6px;padding:32px 36px 28px}
.eyebrow{font-family:var(--mono);font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0 0 10px}
h1{font-family:var(--serif);font-weight:500;font-size:28px;line-height:1.15;margin:0 0 14px}
.cells{display:grid;grid-template-columns:repeat(8,1fr);gap:4px;margin:0 0 18px}
.cells span{height:10px;border-radius:2px;background:var(--teal);opacity:.8}
.cells .gap{background:repeating-linear-gradient(135deg,var(--amber) 0 2px,var(--amber-bg) 2px 5px);border:1px solid var(--amber);opacity:1}
p{margin:0 0 12px}
form{margin-top:20px}
label{display:block;font-family:var(--mono);font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin:0 0 8px}
input[type=password]{width:100%;font:inherit;font-size:16px;padding:10px 12px;border:1px solid var(--line);border-radius:4px;background:#fff;color:var(--ink)}
input[type=password]:focus{outline:2px solid var(--teal);outline-offset:1px;border-color:var(--teal)}
button{margin-top:12px;width:100%;font:inherit;font-weight:600;font-size:15px;padding:10px 14px;border:0;border-radius:4px;background:var(--teal);color:#fff;cursor:pointer}
button:hover{filter:brightness(1.06)}
button:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.error{margin:12px 0 0;padding:9px 11px;border-left:3px solid var(--danger);background:#FEF3F2;color:#912018;font-size:13.5px;border-radius:0 4px 4px 0}
.foot{margin:22px 0 0;font-size:12px;color:var(--muted)}
</style>
</head>
<body>
<main class="card">
<p class="eyebrow">Sign in · single-user preview</p>
<h1>Evidence Gap Mapper</h1>
<div class="cells" aria-hidden="true"><span></span><span></span><span class="gap"></span><span></span><span></span><span></span><span class="gap"></span><span></span><span></span><span class="gap"></span><span></span><span></span><span></span><span class="gap"></span><span></span><span></span></div>
<p>Takes a drug, classifies the published evidence into an outcome × study-design matrix, and surfaces the empty cells — the research gaps.</p>
<form method="post" action="/login">
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" autofocus required>
${alert}
<button type="submit">Open the mapper</button>
</form>
<p class="foot">Stays signed in on this device for 30 days.</p>
</main>
</body>
</html>
`;
}
