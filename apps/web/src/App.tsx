import { AppShell } from "./components/shell/AppShell";

/** Public page vs workbench (security-privacy.md): `/workbench` — which the server only serves
 * with workbench access — gets the full run library and the Model select; `/` gets the public
 * demo. */
function isWorkbenchPath(): boolean {
  const p = window.location.pathname;
  return p === "/workbench" || p.startsWith("/workbench/");
}

export interface AppProps {
  /** Defaults to whether the URL is under /workbench. */
  workbench?: boolean;
}

export function App({ workbench = isWorkbenchPath() }: AppProps = {}) {
  return <AppShell workbench={workbench} />;
}
