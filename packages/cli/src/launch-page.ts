import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveStorage } from "@uberblick/mcp-server/storage";
import { browserSuppressed, openBrowser } from "./browser.js";
import type { Io } from "./io.js";
import { LAUNCH_LIFETIME_MS, type LaunchSecret, ownerOnlyDirectory } from "./open-session.js";
import { errorMessage } from "./strings.js";

const PAGE = /^launch-[0-9a-f]{32}\.html$/;

export interface LaunchPage {
  /** The file URL handed to the browser opener; it names a file only its owner can read. */
  readonly url: string;
  remove(): void;
}

function attribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function launchHtml(address: string): string {
  const href = attribute(address);
  return "<!doctype html>\n<html><head><meta charset=\"utf-8\">\n" +
    "<meta name=\"referrer\" content=\"no-referrer\">\n" +
    `<meta http-equiv="refresh" content="0;url=${href}">\n` +
    "<title>Opening Uberblick</title></head>\n" +
    `<body><p>Opening Uberblick. If nothing happens, <a href="${href}">continue</a>.</p></body></html>\n`;
}

function sweep(directory: string, now: number): void {
  let names: string[];
  try { names = readdirSync(directory); }
  catch { return; }
  for (const name of names) {
    if (!PAGE.test(name)) continue;
    const path = join(directory, name);
    try {
      const stat = lstatSync(path);
      if (stat.isFile() && now - stat.mtimeMs > LAUNCH_LIFETIME_MS) unlinkSync(path);
    } catch { /* another run removed it first */ }
  }
}

/**
 * Write a redirect to `address` into an owner-only file. Process arguments are
 * readable by other local accounts, so the opener is handed this file's URL
 * and never the address, whose fragment admits one browser session.
 */
export function writeLaunchPage(address: string, env: NodeJS.ProcessEnv, now: () => number = Date.now): LaunchPage {
  const directory = join(resolveStorage({ env }).configDir, "browser-launch");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!ownerOnlyDirectory(directory)) throw new Error(`${directory} must be an owner-only directory you own`);
  sweep(directory, now());
  const path = join(directory, `launch-${randomBytes(16).toString("hex")}.html`);
  writeFileSync(path, launchHtml(address), { mode: 0o600, flag: "wx" });
  let removed = false;
  return {
    url: pathToFileURL(path).href,
    remove() {
      if (removed) return;
      removed = true;
      try { unlinkSync(path); } catch { /* already gone */ }
    },
  };
}

/**
 * Open the browser at `address` through an owner-only launch page, removed once
 * the launch secret is spent or expires. Returns the page so shutdown removes it.
 */
export function openThroughLaunchPage(
  address: string,
  launch: LaunchSecret,
  env: NodeJS.ProcessEnv,
  io: Io,
): LaunchPage | null {
  if (browserSuppressed(env)) return null;
  let page: LaunchPage;
  try { page = writeLaunchPage(address, env); }
  catch (error) {
    io.err(`ub open: warning: did not open a browser (${errorMessage(error)}); open the address above instead\n`);
    return null;
  }
  launch.whenSpent(() => page.remove());
  setTimeout(() => page.remove(), LAUNCH_LIFETIME_MS).unref();
  openBrowser(page.url, env, io);
  return page;
}
