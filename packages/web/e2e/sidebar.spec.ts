/** Browser layout, composed drawer input, and docked motion. */

import { expect, test } from "@playwright/test";
import { docTitle, setupHarness } from "./app-helpers.js";
import type { Locator, Page } from "@playwright/test";
import { createPinnedDoc, dragOnto } from "./sidebar-helpers.js";

const { openApp } = setupHarness({ app: { readySelector: ".ub-document-sidebar" } });

/** The titles the sidebar lists, top to bottom. */
function pinnedTitles(page: Page): Locator {
  return page.locator(".ub-group-body li:not([inert]) > button:first-child");
}

test("the docked sidebar shares the pane's top edge and keeps its one toggle focused", async ({ browser }) => {
  const page = await openApp(browser);
  await expect(page.getByRole("button", { name: "+ New page" })).toBeEnabled();
  const allDocuments = page.getByRole("button", { name: "All documents", exact: true });
  await allDocuments.hover();
  await expect(allDocuments).toHaveCSS("cursor", "pointer");
  const dashboard = page.getByRole("button", { name: "Dashboard", exact: true });
  await expect(dashboard).toHaveAttribute("aria-disabled", "true");
  await expect(dashboard).toHaveCSS("cursor", "default");
  const path = new URL(page.url()).pathname;
  const sidebar = page.locator(".ub-list");
  const pane = page.locator(".ub-pane");
  expect((await sidebar.boundingBox())?.y).toBe(0);
  expect((await pane.boundingBox())?.y).toBe(0);
  const toggle = page.locator(".ub-pane-sidebar-toggle");
  await expect(toggle).toHaveCount(1);
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(sidebar.locator(".ub-sidebar-hide")).toHaveCount(0);
  await toggle.evaluate((button) => { button.dataset.sameToggle = "true"; });
  await page.getByRole("button", { name: "Hide document list" }).click();
  const restore = page.getByRole("button", { name: "Show document list" });
  await expect(restore).toBeFocused();
  await expect(restore).toHaveAttribute("data-same-toggle", "true");
  await expect(restore).toHaveAttribute("aria-expanded", "false");
  await expect(sidebar).toHaveAttribute("inert", "");
  await expect(sidebar).toHaveAttribute("aria-hidden", "true");
  expect(await page.evaluate(() => localStorage.getItem("uberblick.sidebar.collapsed"))).toBe("true");
  await restore.click();
  await expect(page.getByRole("button", { name: "Hide document list" })).toBeFocused();
  await expect(toggle).toHaveAttribute("data-same-toggle", "true");
  await expect.poll(async () => (await sidebar.boundingBox())?.x).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem("uberblick.sidebar.collapsed"))).toBe("false");
  expect(new URL(page.url()).pathname).toBe(path);

  // Reading the saved preference on load is not a toggle gesture.
  await page.evaluate(() => localStorage.setItem("uberblick.sidebar.collapsed", "true"));
  await page.reload();
  await expect(restore).toBeVisible();
  await expect(restore).not.toBeFocused();
  expect(await page.locator(".ub-body").evaluate((body) => body.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSTransition).length)).toBe(0);
});

async function openDrawer(page: Page, settings = false): Promise<void> {
  await page.getByRole("button", { name: settings ? "Show sidebar" : "Show document list", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Sidebar", exact: true })).toBeVisible();
}

async function expectInsideViewport(control: Locator): Promise<void> {
  await expect(control).toBeVisible();
  await expect.poll(() => control.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    return box.top >= top - 1 && box.bottom <= top + (viewport?.height ?? window.innerHeight) + 1;
  })).toBe(true);
}

test("workspace header controls work with keyboard, pointer and touch @webkit-touch", async ({ browser }) => {
  for (const width of [1280, 810]) {
    const page = await openApp(browser, "/", {
      contextOptions: { viewport: { width, height: 832 }, hasTouch: true, isMobile: true, colorScheme: "dark" },
      readySelector: ".ub-body",
    });
    const drawer = width < 1280;
    const restore = page.getByRole("button", { name: "Show document list", exact: true });
    if (drawer) await restore.tap();
    const workspace = page.locator(".ub-workspace");
    await expect(workspace).toBeVisible();
    await expect(workspace.locator(".ub-workspace-location")).toBeVisible();

    await workspace.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem")).toHaveCount(1);
    const current = menu.getByRole("menuitem", { name: "Unnamed workspace", exact: true });
    await expect(current).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("Escape");
    await expect(workspace).toBeFocused();

    await workspace.click();
    await expect(menu).toBeVisible();
    await current.click();
    await expect(menu).toHaveCount(0);
    if (drawer) await restore.tap();

    await workspace.tap();
    await expect(menu).toBeVisible();
    await current.tap();
    await expect(menu).toHaveCount(0);
    if (drawer) await restore.tap();

    const hide = page.getByRole("button", { name: drawer ? "Close document list" : "Hide document list", exact: true });
    await hide.tap();
    await expect(restore).toBeFocused();
    if (drawer) await expect(page.getByRole("dialog", { name: "Sidebar", exact: true })).toHaveCount(0);
    else await expect(page.locator(".ub-list")).toHaveAttribute("inert", "");
    await restore.tap();
    await expect(hide).toBeFocused();
  }
});

test("narrowing hands sidebar focus to the opener and preserves pane focus", async ({ browser }) => {
  const page = await openApp(browser);
  await expect(page.getByRole("button", { name: "+ New page" })).toBeEnabled();
  const paneControl = page.locator(".ub-pane").getByRole("tab", { name: /^Documents/ });
  await page.setViewportSize({ width: 1400, height: 832 });
  await paneControl.focus();
  await page.setViewportSize({ width: 820, height: 832 });
  await expect(page.getByRole("button", { name: "Show document list", exact: true })).toBeVisible();
  await expect(paneControl).toBeFocused();

  for (const settings of [false, true]) {
    await page.setViewportSize({ width: 1400, height: 832 });
    if (settings) {
      await page.getByTestId("account-menu").click();
      await page.getByRole("menuitem", { name: "Preferences", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Preferences", exact: true })).toBeVisible();
    }
    const toggle = page.locator(".ub-pane-sidebar-toggle");
    await toggle.evaluate((button) => { button.dataset.sameToggle = "true"; });
    await toggle.focus();
    await page.setViewportSize({ width: 820, height: 832 });
    await expect(page.getByRole("button", { name: settings ? "Show sidebar" : "Show document list", exact: true })).toBeFocused();
    await expect(toggle).toHaveAttribute("data-same-toggle", "true");
    await expect(page.getByRole("dialog", { name: "Sidebar", exact: true })).toHaveCount(0);
  }
});

async function expectPaneFirstRow(page: Page): Promise<{ left: number; width: number }> {
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".ub-body").evaluate(async (body) => {
    await Promise.all(body.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSTransition).map((animation) => animation.finished.catch(() => undefined)));
  });
  const layout = await page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>(".ub-pane");
    const row = pane?.querySelector<HTMLElement>(".ub-pane-first-row");
    const opener = pane?.querySelector<HTMLButtonElement>(".ub-pane-sidebar-toggle");
    if (!pane || !row || !opener) throw new Error("e2e: incomplete pane");
    const p = pane.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const o = opener.getBoundingClientRect();
    return {
      paneTop: p.top,
      paneLeft: p.left,
      paneWidth: p.width,
      viewport: innerWidth,
      rowLeft: r.left,
      rowCenter: r.top + r.height / 2,
      openerRight: o.right,
      openerCenter: o.top + o.height / 2,
      openerWidth: o.width,
      openerHeight: o.height,
      coarse: matchMedia("(any-pointer: coarse)").matches,
      reachable: opener.contains(document.elementFromPoint(o.left + o.width / 2, o.top + o.height / 2)),
    };
  });
  expect(layout.paneLeft).toBe(0);
  expect(layout.paneWidth).toBeGreaterThan(0);
  expect(layout.paneWidth).toBeLessThanOrEqual(layout.viewport);
  expect(layout.paneTop).toBe(0);
  expect(layout.openerRight).toBeLessThanOrEqual(layout.rowLeft + 1);
  expect(layout.openerCenter).toBeCloseTo(layout.rowCenter, 1);
  expect(layout.openerWidth).toBeGreaterThanOrEqual(layout.coarse ? 44 : 24);
  expect(layout.openerHeight).toBeGreaterThanOrEqual(layout.coarse ? 44 : 24);
  expect(layout.reachable).toBe(true);
  return { left: layout.paneLeft, width: layout.paneWidth };
}

async function expectPaneAtSidebarEdge(page: Page): Promise<void> {
  await page.locator(".ub-body").evaluate(async (body) => {
    await Promise.all(body.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSTransition).map((animation) => animation.finished.catch(() => undefined)));
  });
  await expect.poll(() => page.evaluate(() => {
    const sidebar = document.querySelector(".ub-list");
    const pane = document.querySelector(".ub-pane");
    if (!sidebar || !pane) throw new Error("e2e: shell is incomplete");
    return pane.getBoundingClientRect().left - sidebar.getBoundingClientRect().right;
  })).toBeCloseTo(0, 1);
}

test("narrow and docked layouts keep the drawer and pane controls inside the viewport", { tag: "@webkit" }, async ({ browser, browserName }, info) => {
  const webkit = browserName === "webkit";
  const page = await openApp(browser, "/", { readySelector: ".ub-pane" });
  const projectWidth = page.viewportSize()?.width;
  if (projectWidth === undefined) throw new Error("e2e: viewport missing");
  if (webkit) {
    // Even a manually created context must keep its project's device. The
    // inherited input controls which floors and drawer path this proof sees.
    expect(page.viewportSize()).toEqual(info.project.use.viewport);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(info.project.use.hasTouch === true);
    if (projectWidth < 1280) await openDrawer(page);
  }
  await expect(page.getByRole("button", { name: "+ New page" })).toBeEnabled();
  await page.getByRole("button", { name: "+ New page" }).click();
  await expect(page.locator(".ub-editor .ProseMirror")).toBeVisible();
  await page.locator(".ub-editor .ProseMirror").focus();
  await page.keyboard.insertText(Array.from({ length: 60 }, (_, index) => `Scroll paragraph ${index + 1}`).join("\n\n"));
  await page.locator(".ub-pane").evaluate((pane) => { pane.scrollTop = 0; });
  for (const settings of [false, true]) {
    if (!webkit) await page.setViewportSize({ width: 1280, height: 832 });
    if (settings) {
      if (webkit && projectWidth < 1280) await openDrawer(page);
      await page.getByTestId("account-menu").click();
      await page.getByRole("menuitem", { name: "Preferences", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Preferences", exact: true })).toBeVisible();
    }
    for (const width of webkit ? [projectWidth] : [810, 1280]) {
      await test.step(`${settings ? "settings" : "documents"} at ${width}px`, async () => {
        if (!webkit) await page.setViewportSize({ width, height: 832 });
        await expectInsideViewport(page.locator(".ub-app"));
        await expectInsideViewport(page.locator(".ub-pane"));
        if (!settings) await expectInsideViewport(page.locator(".ub-document-pane"));
        if (width < 1280) {
          await expect(page.getByRole("button", { name: settings ? "Show sidebar" : "Show document list", exact: true })).toBeVisible();
          const before = await expectPaneFirstRow(page);
          await openDrawer(page, settings);
          await expectInsideViewport(page.locator(".ub-list"));
          const sidebar = await page.locator(".ub-list").boundingBox();
          const close = await page.getByRole("button", { name: settings ? "Close sidebar" : "Close document list", exact: true }).boundingBox();
          if (!sidebar || !close) throw new Error("e2e: drawer has no geometry");
          expect(sidebar.x).toBe(0);
          expect(sidebar.width).toBeLessThan(width);
          expect(close.x).toBeGreaterThanOrEqual(sidebar.x);
          expect(close.x + close.width).toBeLessThanOrEqual(sidebar.x + sidebar.width);
          const pane = await page.locator(".ub-pane").boundingBox();
          expect(pane?.x).toBe(before.left);
          expect(pane?.width).toBe(before.width);
          await expect(page.locator('[data-slot="sheet-overlay"]')).toBeVisible();
          await page.getByRole("button", { name: settings ? "Close sidebar" : "Close document list", exact: true }).click();
          await expectPaneFirstRow(page);
        } else {
          await expect(page.getByRole("dialog", { name: "Sidebar", exact: true })).toHaveCount(0);
          await expect(page.locator(".ub-list")).toBeVisible();
          await expectInsideViewport(page.locator(".ub-list"));
          await expectPaneAtSidebarEdge(page);
        }
        if (!settings) {
          const before = await page.locator(".ub-pane-first-row").evaluate((row) => ({
            row: row.getBoundingClientRect().top,
            toggle: row.querySelector(".ub-pane-sidebar-toggle")?.getBoundingClientRect().top,
          }));
          await page.locator(".ub-pane").evaluate((pane) => { pane.scrollTop = 200; });
          await expect.poll(() => page.locator(".ub-pane").evaluate((pane) => pane.scrollTop)).toBe(200);
          const after = await page.locator(".ub-pane-first-row").evaluate((row) => ({
            row: row.getBoundingClientRect().top,
            toggle: row.querySelector(".ub-pane-sidebar-toggle")?.getBoundingClientRect().top,
          }));
          if (before.toggle === undefined || after.toggle === undefined) throw new Error("e2e: first row has no toggle");
          expect(after.row - before.row).toBeCloseTo(-200, 1);
          expect(after.toggle - before.toggle).toBeCloseTo(after.row - before.row, 1);
          await expect(page.locator(".ub-pane-sidebar-toggle")).not.toBeInViewport();
          await page.locator(".ub-pane").evaluate((pane) => { pane.scrollTop = 0; });
        }
      });
    }
  }
});

/** Sample layout transitions only; loading animations have their own lifetime. */
async function sampleToggle(page: Page, collapse: boolean) {
  return page.evaluate(async (collapse) => {
    const body = document.querySelector<HTMLElement>(".ub-body");
    const sidebar = document.querySelector<HTMLElement>(".ub-list");
    const pane = document.querySelector<HTMLElement>(".ub-pane");
    const content = pane?.querySelector<HTMLElement>(
      ":scope > .ub-column, :scope[data-settings-page] > div",
    );
    const toggle = document.querySelector<HTMLButtonElement>(".ub-pane-sidebar-toggle");
    if (!body || !sidebar || !pane || !content || !toggle) {
      throw new Error("e2e: shell is incomplete");
    }
    if (toggle.getAttribute("aria-expanded") !== String(collapse)) throw new Error("e2e: unexpected toggle state");
    const reading = () => {
      const s = sidebar.getBoundingClientRect();
      const p = pane.getBoundingClientRect();
      const c = content.getBoundingClientRect();
      const t = toggle.getBoundingClientRect();
      return {
        sidebarRight: s.right,
        sidebarWidth: s.width,
        paneLeft: p.left,
        paneTop: p.top,
        paneWidth: p.width,
        paneHeight: p.height,
        contentLeft: c.left + Number.parseFloat(getComputedStyle(content).paddingLeft),
        contentTop: c.top,
        toggleLeft: t.left,
        toggleTop: t.top,
        toggleRight: t.right,
        toggleReachable: toggle.contains(document.elementFromPoint(t.left + t.width / 2, t.top + t.height / 2)),
      };
    };
    const before = reading();
    toggle.click();
    await new Promise(requestAnimationFrame);
    const allAnimations = body.getAnimations({ subtree: true });
    const runningAnimations = allAnimations.filter((animation) => animation.playState === "running").length;
    const animations = allAnimations.filter((animation) => animation instanceof CSSTransition);
    for (const animation of animations) animation.pause();
    const duration = Math.max(0, ...animations.map((animation) => Number(animation.effect?.getComputedTiming().duration ?? 0)));
    // A shared elapsed time exposes drift between the edge and inset. Sampling
    // each transition's own fraction would hide a mismatched duration.
    const frames = [0, 0.25, 0.5, 0.75, 1].map((fraction) => {
      for (const animation of animations) animation.currentTime = duration * fraction;
      return reading();
    });
    for (const animation of animations) animation.finish();
    return { before, frames, animated: animations.length > 0, runningAnimations };
  }, collapse);
}

test("desktop pane edges move while text and toggle keep their pane offsets", async ({
  browser,
}) => {
  const page = await openApp(browser);
  await expect(page.getByRole("button", { name: "+ New page" })).toBeEnabled();
  await page.getByRole("button", { name: "+ New page" }).click();
  await expect(page.locator(".ub-editor .ProseMirror")).toBeVisible();
  for (const width of [1280]) {
    await page.setViewportSize({ width, height: 800 });
    // Measure the settled desktop frame before observing its motion.
    await page.locator(".ub-body").evaluate((body) => {
      for (const animation of body.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSTransition)) {
        animation.finish();
      }
    });
    for (const collapse of [true, false]) {
      const { before, frames, animated } = await sampleToggle(page, collapse);
      expect(animated).toBe(true);
      const end = frames[frames.length - 1];
      if (!end) throw new Error("e2e: no final frame");
      const startInset = before.contentLeft - before.paneLeft;
      const endInset = end.contentLeft - end.paneLeft;
      for (const frame of frames) {
        expect(frame.paneLeft).toBeCloseTo(frame.sidebarRight, 1);
        expect(frame.sidebarWidth).toBeCloseTo(before.sidebarWidth, 1);
        expect(frame.contentLeft - frame.paneLeft).toBeCloseTo(startInset, 1);
        expect(frame.toggleLeft - frame.paneLeft).toBeCloseTo(before.toggleLeft - before.paneLeft, 1);
        expect(frame.toggleTop).toBeCloseTo(before.toggleTop, 1);
        expect(frame.toggleRight).toBeLessThanOrEqual(frame.contentLeft + 1);
        expect(frame.toggleReachable).toBe(true);
      }
      expect(frames[1]?.paneLeft).not.toBeCloseTo(before.paneLeft, 1);
      expect(frames[1]?.paneLeft).not.toBeCloseTo(end.paneLeft, 1);
      if (collapse) {
        expect(end.paneLeft).toBe(0);
      } else {
        expect(end.paneLeft).toBeCloseTo(end.sidebarRight, 1);
      }
      expect(endInset).toBeCloseTo(startInset, 1);
    }
  }
});

test("collapse isolates contents and portals immediately, and rapid reversal keeps the last state", async ({
  browser,
}) => {
  const page = await openApp(browser);
  await expect(page.getByRole("button", { name: "+ New page" })).toBeEnabled();
  const sidebar = page.locator(".ub-list");
  const restore = page.getByRole("button", { name: "Show document list" });
  // A portalled menu must also retire when its owning sidebar closes.
  await page.getByRole("button", { name: /^Unnamed workspace\b/ }).click();
  await expect(page.locator(".ub-workspace-menu")).toBeVisible();
  await page.evaluate(async () => {
    document.querySelector<HTMLButtonElement>(".ub-pane-sidebar-toggle")?.click();
    await new Promise(requestAnimationFrame);
    const animations =
      document.querySelector(".ub-body")?.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSTransition) ?? [];
    const duration = Math.max(0, ...animations.map((animation) => Number(animation.effect?.getComputedTiming().duration ?? 0)));
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = duration / 3;
    }
  });
  await expect(sidebar).toHaveAttribute("inert", "");
  await expect(sidebar).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator(".ub-workspace-menu")).toHaveCount(0);
  await expect(restore).toBeFocused();
  expect(await page.locator("body").ariaSnapshot()).not.toContain('navigation "Documents"');
  await sidebar.getByRole("button", { name: "+ New page", exact: true, includeHidden: true }).evaluate((button: HTMLButtonElement) => {
    button.focus();
  });
  await expect(restore).toBeFocused();
  for (let step = 0; step < 5; step += 1) {
    await page.keyboard.press("Tab");
    expect(await sidebar.evaluate((s) => s.contains(document.activeElement))).toBe(false);
  }
  // Use keyboard activation, which can restore even while the old edge moves.
  await restore.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Hide document list" })).toBeFocused();
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    document.querySelector<HTMLButtonElement>(".ub-pane-sidebar-toggle")?.click();
  });
  await expect(restore).toBeFocused();
  await expect(sidebar).toHaveAttribute("inert", "");
  await expect(sidebar).toHaveAttribute("aria-hidden", "true");
  await expect.poll(() =>
    page.locator(".ub-pane").evaluate((p) => p.getBoundingClientRect().left),
  ).toBe(0);
  await restore.click();
  await expect(sidebar).toBeVisible();
  await expectPaneAtSidebarEdge(page);
  await page.getByTestId("account-menu").click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.locator(".ub-pane-sidebar-toggle").evaluate((button: HTMLButtonElement) => {
    button.click();
  });
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(restore).toBeFocused();
});

test("reduced motion keeps docked toggles immediate", async ({ browser }) => {
  const page = await openApp(browser);
  await expect(page.getByRole("button", { name: "+ New page" })).toBeEnabled();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "+ New page" }).click();
  await expect(page.locator(".ub-editor .ProseMirror")).toBeVisible();
  for (const collapse of [true, false]) {
    const { before, frames, animated, runningAnimations } = await sampleToggle(page, collapse);
    expect(animated).toBe(false);
    expect(runningAnimations).toBe(0);
    for (const frame of frames) expect(frame).toEqual(frames[0]);
    const end = frames[0];
    if (!end) throw new Error("e2e: no final frame");
    expect(end.paneLeft).toBeCloseTo(end.sidebarRight, 1);
    const startInset = before.contentLeft - before.paneLeft;
    const endInset = end.contentLeft - end.paneLeft;
    if (collapse) {
      expect(end.paneLeft).toBe(0);
    }
    expect(endInset).toBeCloseTo(startInset, 1);
    expect(end.toggleLeft - end.paneLeft).toBeCloseTo(before.toggleLeft - before.paneLeft, 1);
    expect(end.toggleTop).toBeCloseTo(before.toggleTop, 1);
    expect(end.toggleRight).toBeLessThanOrEqual(end.contentLeft + 1);
    expect(end.toggleReachable).toBe(true);
  }
});

test("the drawer's menus, group editing and pointer, keyboard and touch sorting work with a hidden docked preference", async ({ browser }) => {
  const page = await openApp(browser, "/", { contextOptions: { hasTouch: true } });
  await expect(page.getByRole("button", { name: "+ New page" })).toBeEnabled();
  const first = docTitle("drawer-first");
  const second = docTitle("drawer-second");
  await createPinnedDoc(page, first);
  await createPinnedDoc(page, second);
  await page.getByRole("button", { name: "Hide document list" }).click();
  await page.setViewportSize({ width: 820, height: 832 });
  await openDrawer(page);
  const drawer = page.getByRole("dialog", { name: "Sidebar", exact: true });

  await page.getByRole("button", { name: /^Unnamed workspace\b/ }).click();
  await expect(page.locator(".ub-workspace-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeVisible();
  await page.getByTestId("account-menu").click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeVisible();

  const groups = page.locator(".ub-group-label");
  const before = await groups.allTextContents();
  await page.getByRole("button", { name: "+ New group", exact: true }).click();
  const field = page.getByRole("textbox", { name: "Group name" });
  await field.fill("Cancelled draft");
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(groups).toHaveText(before);
  await expect(drawer).toBeVisible();

  const name = docTitle("drawer-group");
  const renamed = `${name}-renamed`;
  await page.getByRole("button", { name: "+ New group", exact: true }).click();
  await field.fill(name);
  await field.press("Enter");
  await page.getByRole("button", { name: `Rename group ${name}`, exact: true }).click();
  await field.fill("Cancelled rename");
  await field.press("Escape");
  await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(drawer).toBeVisible();
  await page.getByRole("button", { name: `Rename group ${name}`, exact: true }).click();
  await field.fill(renamed);
  await field.press("Enter");
  const group = page.getByRole("button", { name: renamed, exact: true });
  await group.click();
  await expect(group).toHaveAttribute("aria-expanded", "false");
  await group.click();
  await expect(group).toHaveAttribute("aria-expanded", "true");
  await expect(drawer).toBeVisible();

  const selectedTitles = pinnedTitles(page).filter({ hasText: new RegExp(`${first}|${second}`) });
  const row = (title: string) => page.getByRole("button", { name: title, exact: true });
  const path = new URL(page.url()).pathname;
  await dragOnto(page, row(second), selectedTitles.filter({ hasText: first }));
  await expect(selectedTitles).toHaveText([second, first]);
  await expect(drawer).toBeVisible();

  await expect(page.locator("[data-dnd-dragging], [data-dnd-dropping]")).toHaveCount(0);
  await row(first).focus();
  await page.keyboard.press("Space");
  await expect(row(first).locator('xpath=ancestor::*[@data-dnd-dragging="true"][1]')).toHaveCount(1);
  const announcements = page.locator('body > div[role="status"]');
  await expect(announcements).not.toHaveAttribute("aria-hidden", "true");
  await expect(announcements).toContainText(`Moving ${first}.`);
  await page.keyboard.press("ArrowUp");
  await expect(selectedTitles).toHaveText([first, second]);
  await page.keyboard.press("Enter");
  await expect(selectedTitles).toHaveText([first, second]);
  await expect(row(first)).toBeFocused();
  expect(new URL(page.url()).pathname).toBe(path);
  await expect(drawer).toBeVisible();
  await expect(page.locator("[data-dnd-dragging], [data-dnd-dropping]")).toHaveCount(0);
  await row(first).focus();
  await page.keyboard.press("Space");
  await expect(row(first).locator('xpath=ancestor::*[@data-dnd-dragging="true"][1]')).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await expect(selectedTitles).toHaveText([second, first]);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-dnd-dragging], [data-dnd-dropping]")).toHaveCount(0);
  await expect(selectedTitles).toHaveText([first, second]);
  await expect(row(first)).toBeFocused();
  await expect(drawer).toBeVisible();

  await row(second).tap({ trial: true });
  const from = await row(second).boundingBox();
  const to = await selectedTitles.filter({ hasText: first }).boundingBox();
  if (!from || !to) throw new Error("e2e: missing touch targets");
  const cdp = await page.context().newCDPSession(page);
  try {
    const touch = (x: number, y: number) => [{ x, y, id: 1 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: touch(from.x + from.width / 2, from.y + from.height / 2) });
    await expect(row(second).locator('xpath=ancestor::*[@data-dnd-dragging="true"][1]')).toHaveCount(1);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: touch(to.x + to.width / 2, to.y + to.height / 2) });
    await expect(selectedTitles).toHaveText([second, first]);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await cdp.detach();
  }
  await expect(drawer).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(path);
  expect(await page.evaluate(() => localStorage.getItem("uberblick.sidebar.collapsed"))).toBe("true");
  await page.getByRole("button", { name: "Close document list", exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show document list", exact: true })).toBeFocused();
});
