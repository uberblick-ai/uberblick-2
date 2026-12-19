import { expect } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";

export interface Violation { directive: string; blocked: string; disposition: string }

export async function watchViolations(target: BrowserContext | Page): Promise<void> {
  await target.addInitScript(() => {
    const violations: Violation[] = [];
    (window as unknown as { cspViolations: Violation[] }).cspViolations = violations;
    document.addEventListener("securitypolicyviolation", (event) => violations.push({
      directive: event.effectiveDirective, blocked: event.blockedURI, disposition: event.disposition,
    }));
  });
}

export async function expectNoViolations(page: Page): Promise<void> {
  // Violations are queued as DOM events; let rendering and event delivery finish.
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0)));
  }));
  expect(await page.evaluate(() => (window as unknown as { cspViolations: Violation[] }).cspViolations)).toEqual([]);
}
