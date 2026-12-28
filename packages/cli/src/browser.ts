import { spawn } from "node:child_process";
import type { Io } from "./io.js";
import { errorMessage, trimmed } from "./strings.js";

/** True when BROWSER=none asks that nothing be opened. */
export function browserSuppressed(env: NodeJS.ProcessEnv): boolean {
  return trimmed(env.BROWSER) === "none";
}

export function browserCommand(
  url: string,
  env: NodeJS.ProcessEnv,
): { command: string; args: string[] } | null {
  const configured = trimmed(env.BROWSER);
  if (configured === "none") {
    return null;
  }
  if (configured !== null) {
    return { command: configured, args: [url] };
  }
  if (process.platform === "darwin") {
    return { command: "open", args: [url] };
  }
  return { command: "xdg-open", args: [url] };
}

export function openBrowser(url: string, env: NodeJS.ProcessEnv, io: Io): void {
  const opener = browserCommand(url, env);
  if (opener === null) {
    return;
  }
  // Pass the URL as one argument without a shell; the detached opener may outlive ub.
  const child = spawn(opener.command, opener.args, {
    stdio: "ignore",
    detached: true,
  });
  child.on("error", (error) => {
    io.err(`ub: warning: could not open a browser (${errorMessage(error)})\n`);
  });
  child.unref();
}
