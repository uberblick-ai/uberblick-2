/**
 * `ub open` hands the browser opener an owner-only launch page, never the
 * printed address: process arguments are readable by other local accounts,
 * and the address's fragment admits one browser session.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openThroughLaunchPage, writeLaunchPage } from "../src/launch-page.js";
import { LAUNCH_LIFETIME_MS, LaunchSecret } from "../src/open-session.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

const roots: string[] = [];

function environment(): { env: NodeJS.ProcessEnv; directory: string } {
  const root = mkdtempSync(join(tmpdir(), "ub-launch-page-"));
  roots.push(root);
  return { env: { XDG_CONFIG_HOME: root }, directory: join(root, "uberblick", "browser-launch") };
}

function address(launch: LaunchSecret): string {
  return `http://127.0.0.1:13379/#launch=${launch.value}`;
}

function opener() {
  const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
  vi.mocked(spawn).mockReturnValue(child as unknown as ChildProcess);
  return { out: vi.fn(), err: vi.fn() };
}

beforeEach(() => {
  vi.mocked(spawn).mockReset();
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("ub open launch page", () => {
  it("writes an owner-only redirect to the address and names only its file", () => {
    const { env, directory } = environment();
    const launch = new LaunchSecret();
    const page = writeLaunchPage(address(launch), env);

    expect(page.url.startsWith("file://")).toBe(true);
    expect(page.url).not.toContain(launch.value);
    const path = fileURLToPath(page.url);
    expect(dirname(path)).toBe(directory);
    expect(statSync(directory).mode & 0o777).toBe(0o700);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const html = readFileSync(path, "utf8");
    expect(html).toContain(`<meta http-equiv="refresh" content="0;url=${address(launch)}">`);
    expect(html).toContain(`<a href="${address(launch)}">`);

    page.remove();
    expect(existsSync(path)).toBe(false);
    expect(() => page.remove()).not.toThrow();
  });

  it("refuses a launch directory that other accounts can enter", () => {
    const { env, directory } = environment();
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    chmodSync(directory, 0o755);
    expect(() => writeLaunchPage(address(new LaunchSecret()), env)).toThrow("owner-only directory");
    expect(readdirSync(directory)).toEqual([]);
  });

  it("removes launch pages a stopped run left behind once their secrets have expired", () => {
    const { env, directory } = environment();
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stale = join(directory, `launch-${"a".repeat(32)}.html`);
    const recent = join(directory, `launch-${"b".repeat(32)}.html`);
    const other = join(directory, "notes.txt");
    for (const path of [stale, recent, other]) writeFileSync(path, "x", { mode: 0o600 });
    const now = Date.now();
    const old = new Date(now - LAUNCH_LIFETIME_MS - 60_000);
    utimesSync(stale, old, old);
    utimesSync(other, old, old);

    const page = writeLaunchPage(address(new LaunchSecret()), env, () => now);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(recent)).toBe(true);
    expect(existsSync(other)).toBe(true);
    page.remove();
  });

  it("hands the opener the page, never the secret, and removes the page once the secret is spent", () => {
    const { env, directory } = environment();
    const io = opener();
    const launch = new LaunchSecret();
    const page = openThroughLaunchPage(address(launch), launch, { ...env, BROWSER: "recorder" }, io);

    expect(page).not.toBeNull();
    expect(spawn).toHaveBeenCalledExactlyOnceWith("recorder", [page!.url], { stdio: "ignore", detached: true });
    expect(JSON.stringify(vi.mocked(spawn).mock.calls)).not.toContain(launch.value);
    expect(readdirSync(directory)).toHaveLength(1);

    expect(launch.take(launch.value)).toBe(true);
    expect(readdirSync(directory)).toEqual([]);
    expect(io.err).not.toHaveBeenCalled();
  });

  it.each([
    ["darwin", "open"],
    ["linux", "xdg-open"],
  ] as const)("hands the %s default opener only the page's file URL", (name, command) => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: name, configurable: true });
    try {
      const { env } = environment();
      const launch = new LaunchSecret();
      const page = openThroughLaunchPage(address(launch), launch, env, opener());
      expect(spawn).toHaveBeenCalledExactlyOnceWith(command, [page!.url], { stdio: "ignore", detached: true });
      page!.remove();
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  });

  it("removes the page when the secret expires unused", () => {
    let now = 1_000_000;
    const { env, directory } = environment();
    const launch = new LaunchSecret(() => now);
    openThroughLaunchPage(address(launch), launch, { ...env, BROWSER: "recorder" }, opener());
    now += LAUNCH_LIFETIME_MS;
    expect(launch.take(launch.value)).toBe(false);
    expect(readdirSync(directory)).toEqual([]);
  });

  it("writes nothing and opens nothing for BROWSER=none", () => {
    const { env, directory } = environment();
    const launch = new LaunchSecret();
    expect(openThroughLaunchPage(address(launch), launch, { ...env, BROWSER: " none " }, opener())).toBeNull();
    expect(spawn).not.toHaveBeenCalled();
    expect(existsSync(directory)).toBe(false);
  });

  it("opens nothing and points at the printed address when the page cannot be written safely", () => {
    const { env, directory } = environment();
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    chmodSync(directory, 0o777);
    const io = opener();
    const launch = new LaunchSecret();
    expect(openThroughLaunchPage(address(launch), launch, { ...env, BROWSER: "recorder" }, io)).toBeNull();
    expect(spawn).not.toHaveBeenCalled();
    expect(io.err).toHaveBeenCalledOnce();
    expect(io.err.mock.calls[0]![0]).toMatch(/^ub open: warning: did not open a browser \(.*owner-only directory.*\); open the address above instead\n$/);
    expect(io.err.mock.calls[0]![0]).not.toContain(launch.value);
  });
});

describe("launch secret spending", () => {
  it("tells listeners once, when traded, and not for a wrong value", () => {
    const launch = new LaunchSecret();
    const spent = vi.fn();
    launch.whenSpent(spent);
    expect(launch.take("A".repeat(43))).toBe(false);
    expect(spent).not.toHaveBeenCalled();
    expect(launch.take(launch.value)).toBe(true);
    expect(spent).toHaveBeenCalledOnce();
    expect(launch.take(launch.value)).toBe(false);
    expect(spent).toHaveBeenCalledOnce();
    const late = vi.fn();
    launch.whenSpent(late);
    expect(late).toHaveBeenCalledOnce();
  });
});
