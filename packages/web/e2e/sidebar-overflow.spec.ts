/** Native sidebar geometry and input: clipping an oversized scroller is not a fix. */
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { setupHarness } from "./app-helpers.js";
import { createPinnedDoc } from "./sidebar-helpers.js";

const { harness } = setupHarness({ scope: "test" });
let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/account", (route) => route.fulfill({
    json: { state: "signed-in", handle: "a".repeat(39) },
  }));
  await page.goto(harness().appUrl);
  await expect(page.locator(".ub-document-sidebar")).toBeVisible();
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const activePane = (page: Page): Locator => page.locator(".ub-sidebar-pane:not([inert])");
const activeContent = (page: Page): Locator => activePane(page).locator('[data-slot="sidebar-content"]');

async function openSidebar(page: Page, settings = false): Promise<void> {
  if ((page.viewportSize()?.width ?? 1280) >= 1280) {
    // The media query updates React after the viewport API returns. Wait for
    // the docked surface before reading its frame around the breakpoint.
    await expect(page.locator('[data-slot="sidebar"] .ub-list')).toBeVisible();
    return;
  }
  if (await page.getByRole("dialog", { name: "Sidebar", exact: true }).count() === 0) {
    await page.getByRole("button", { name: settings ? "Show sidebar" : "Show document list", exact: true }).click();
  }
  await expect(page.getByRole("dialog", { name: "Sidebar", exact: true })).toBeVisible();
}

async function settleSidebar(page: Page): Promise<void> {
  await page.locator(".ub-body").evaluate(async (body) => {
    await Promise.all(body.getAnimations({ subtree: true }).map((animation) =>
      animation.finished.catch(() => undefined),
    ));
  });
}

async function expectHorizontalFit(page: Page): Promise<void> {
  const geometry = await page.locator(".ub-list").evaluate((sidebar) => {
    const boxes = [sidebar, ...sidebar.querySelectorAll("*")]
      .filter((box): box is HTMLElement => box instanceof HTMLElement);
    return {
      // Hidden ellipsis labels intentionally have wider text. Only native
      // user-scrollable boxes owe equal content and visible widths.
      overflowing: boxes.filter((box) => {
        const style = getComputedStyle(box);
        return [style.overflowX, style.overflowY].some((overflow) => /^(auto|scroll)$/.test(overflow))
          && box.scrollWidth > box.clientWidth;
      })
        .map((box) => ({ className: box.className, width: box.clientWidth, content: box.scrollWidth })),
      panned: boxes.filter((box) => box.scrollLeft !== 0)
        .map((box) => ({ className: box.className, left: box.scrollLeft })),
    };
  });
  expect(geometry.overflowing).toEqual([]);
  expect(geometry.panned).toEqual([]);
}

async function horizontalWheel(page: Page): Promise<void> {
  const pane = activeContent(page);
  await expect(pane).toBeVisible();
  await settleSidebar(page);
  const box = await pane.boundingBox();
  if (box === null) throw new Error("e2e: missing sidebar pane");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (const delta of [240, -240]) {
    // mouse.wheel returns before the renderer consumes the native event.
    // Wait for its wheel event and two frames before observing the offset.
    await pane.evaluate((pane) => {
      pane.dataset.wheelConsumed = "false";
      pane.addEventListener("wheel", () => {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          pane.dataset.wheelConsumed = "true";
        }));
      }, { once: true });
    });
    await page.mouse.wheel(delta, 0);
    await expect(pane).toHaveAttribute("data-wheel-consumed", "true");
    await expectHorizontalFit(page);
  }
}

/** The product frame holds its controls around the only vertical scrollport. */
async function expectFixedFrame(page: Page, scrollable = false): Promise<void> {
  const pane = activePane(page);
  const read = async () => pane.evaluate((element) => {
    const sidebar = element.closest<HTMLElement>(".ub-list");
    const header = element.querySelector<HTMLElement>('[data-slot="sidebar-header"]');
    const content = element.querySelector<HTMLElement>('[data-slot="sidebar-content"]');
    const footer = sidebar?.querySelector<HTMLElement>('[data-slot="sidebar-footer"]');
    const account = footer?.querySelector<HTMLElement>('[data-testid="account-menu"]');
    const hide = sidebar?.querySelector<HTMLElement>(".ub-sidebar-hide");
    if (!sidebar || !header || !content || !footer || !account) {
      throw new Error("e2e: incomplete sidebar frame");
    }
    const settings = footer.querySelector<HTMLElement>(".ub-settings-entry");
    const box = (node: Element) => {
      const rect = node.getBoundingClientRect();
      return { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left };
    };
    const bounds = box(sidebar);
    const hideBox = hide === undefined || hide === null ? null : box(hide);
    const covered = [...header.querySelectorAll<Element>(".ub-workspace-marker, .ub-workspace-name, .ub-workspace-location, .ub-workspace-caret, .ub-settings-back")]
      .filter((control) => {
        const rect = box(control);
        return hideBox !== null && rect.left < hideBox.right && rect.right > hideBox.left
          && rect.top < hideBox.bottom && rect.bottom > hideBox.top;
      }).map((control) => control.getAttribute("class"));
    const outside = [...(hide == null ? [] : [hide]), ...header.querySelectorAll<HTMLElement>("button"), ...footer.querySelectorAll<HTMLElement>("button")]
      .filter((control) => {
        const rect = box(control);
        return rect.top < bounds.top || rect.bottom > bounds.bottom
          || rect.left < bounds.left || rect.right > bounds.right;
      }).map((control) => control.className);
    return { header: box(header), content: box(content), footer: box(footer), settings: settings === null ? null : box(settings),
      account: box(account), hide: hideBox, bounds, covered, outside, sidebarTop: sidebar.scrollTop,
      drawer: sidebar.closest('[role="dialog"]') !== null,
      headerReserve: getComputedStyle(header).paddingRight,
      paneTop: element.scrollTop, contentTop: content.scrollTop };
  });
  await activeContent(page).evaluate((content) => { content.scrollTop = 0; });
  const before = await read();
  expect(before.covered).toEqual([]);
  expect(before.outside).toEqual([]);
  expect(before.header.top).toBeGreaterThanOrEqual(before.bounds.top);
  expect(before.header.bottom).toBeLessThanOrEqual(before.content.top);
  if (before.drawer) {
    if (before.hide === null) throw new Error("e2e: drawer has no close control");
    expect(before.hide.top).toBeGreaterThanOrEqual(before.header.top);
    expect(before.hide.bottom).toBeLessThanOrEqual(before.header.bottom);
  } else {
    expect(before.hide).toBeNull();
    expect(Number.parseFloat(before.headerReserve)).toBeLessThan(40);
  }
  expect(before.content.bottom).toBeLessThanOrEqual(before.footer.top);
  if (before.settings !== null) expect(before.settings.bottom).toBeLessThanOrEqual(before.account.top);
  expect(before.footer.bottom).toBeLessThanOrEqual(before.bounds.bottom);
  await activeContent(page).evaluate(async (content) => {
    content.scrollTop = content.scrollHeight;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  const after = await read();
  expect(after.header).toEqual(before.header);
  expect(after.footer).toEqual(before.footer);
  expect(after.settings).toEqual(before.settings);
  expect(after.account).toEqual(before.account);
  expect(after.hide).toEqual(before.hide);
  expect(after.sidebarTop).toBe(0);
  expect(after.paneTop).toBe(0);
  expect(after.outside).toEqual([]);
  if (scrollable) expect(after.contentTop).toBeGreaterThan(0);
}

async function addGroup(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "+ New group", exact: true }).click();
  const field = page.getByRole("textbox", { name: "Group name" });
  await expect(field).toBeFocused();
  await expectHorizontalFit(page);
  await field.fill(name);
  await field.press("Enter");
  await expect(page.locator(".ub-group-label").filter({ hasText: name })).toBeVisible();
}

test("empty and long-label sidebars fit narrow and docked layouts in both modes", async ({ page }) => {
  for (const content of ["empty", "long labels"]) {
    if (content === "long labels") {
      await page.setViewportSize({ width: 1280, height: 832 });
      await createPinnedDoc(page, "A document title long enough to truncate within its sidebar row ".repeat(3));
      await createPinnedDoc(page, "unbreakable".repeat(25));
      for (let index = 0; index < 14; index += 1) await createPinnedDoc(page, `Frame document ${index}`);
      await addGroup(page, "A group name long enough to truncate within its heading ".repeat(3));
      await addGroup(page, "unbreakablegroup".repeat(25));
    }
    for (const [scheme, width] of [["light", 810], ["dark", 810], ["light", 1280], ["dark", 1280]] as const) {
      await test.step(`${content} at ${width}px in ${scheme}`, async () => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: content === "empty" ? 832 : 500 });
        await openSidebar(page);
        await expect(page.getByTestId("account-menu")).toContainText(`@${"a".repeat(39)}`);
        await settleSidebar(page);
        const workspace = activePane(page).locator(".ub-workspace");
        await expect(workspace.locator(".ub-workspace-name")).toHaveText("Unnamed workspace");
        await expect(workspace.locator(".ub-workspace-location")).toHaveText(new URL(harness().hubUrl).host);
        const lines = await workspace.evaluate((button) => {
          const name = button.querySelector(".ub-workspace-name")?.getBoundingClientRect();
          const location = button.querySelector(".ub-workspace-location")?.getBoundingClientRect();
          if (!name || !location) throw new Error("e2e: missing workspace header lines");
          return { nameBottom: name.bottom, locationTop: location.top, nameLeft: name.left, locationLeft: location.left };
        });
        expect(lines.nameBottom).toBeLessThanOrEqual(lines.locationTop);
        expect(lines.nameLeft).toBe(lines.locationLeft);
        await expectHorizontalFit(page);
        await expectFixedFrame(page, content === "long labels");
        await horizontalWheel(page);
        const pane = activePane(page);
        // The header, rows and hover-revealed group actions must fit as
        // boxes, rather than becoming invisible under an overflow rule.
        if (content === "long labels") await pane.locator(".ub-group-head").last().hover();
        const measured = page.locator(".ub-list").locator(
          '.ub-sidebar-pane:not([inert]) .ub-workspace, .ub-sidebar-pane:not([inert]) .ub-pin-row > button, .ub-sidebar-pane:not([inert]) .ub-group-toggle, .ub-settings-entry, [data-testid="account-menu"]',
        ).or(pane.getByRole("button", { name: /^(?:Rename|Delete) group / }));
        const outside = await measured.evaluateAll((controls) =>
          controls.filter((control) => {
            const bounds = control.closest(".ub-list")?.getBoundingClientRect();
            if (bounds === undefined) throw new Error("e2e: control has no sidebar frame");
            const box = control.getBoundingClientRect();
            return box.left < bounds.left || box.right > bounds.right;
          }).map((control) => control.getAttribute("aria-label") ?? control.textContent),
        );
        expect(outside).toEqual([]);
        await page.getByTestId("account-menu").click();
        await page.getByRole("menuitem", { name: "Preferences", exact: true }).click();
        await openSidebar(page, true);
        await expect(page.locator(".ub-list")).toHaveAttribute("data-mode", "settings");
        await settleSidebar(page);
        await expectFixedFrame(page);
        await horizontalWheel(page);
        await page.locator(".ub-settings-back").click();
        await openSidebar(page);
        await settleSidebar(page);
        await expectHorizontalFit(page);
      });
    }
  }

  // Both controls fit inside the frame. Exercise their outer half to defend
  // the hit area nearest the sidebar edge.
  for (const width of [810, 1280]) {
    await page.setViewportSize({ width, height: 832 });
    await openSidebar(page);
    const hide = page.getByRole("button", { name: width < 1280 ? "Close document list" : "Hide document list", exact: true });
    const box = await hide.boundingBox();
    if (box === null) throw new Error("e2e: missing close control");
    await hide.click({ position: { x: box.width * 0.75, y: box.height / 2 } });
    if (width < 1280) {
      await expect(page.getByRole("dialog", { name: "Sidebar", exact: true })).toHaveCount(0);
    } else {
      await expect(page.locator(".ub-list")).toHaveAttribute("inert", "");
    }
    await expect(page.getByRole("button", { name: "Show document list", exact: true })).toBeFocused();
    await settleSidebar(page);
    await page.getByRole("button", { name: "Show document list", exact: true }).click();
    await settleSidebar(page);
    await expect(hide).toBeFocused();
    await expectHorizontalFit(page);
  }
});

test("edge-held drags never pan sideways and a tall sidebar still scrolls vertically", async ({ page }) => {
  for (let index = 0; index < 18; index += 1) await createPinnedDoc(page, `Document ${index}`);

  for (const width of [810, 1280]) {
    await page.setViewportSize({ width, height: 500 });
    await openSidebar(page);
    await settleSidebar(page);
    const pane = activeContent(page);
    await pane.evaluate((element) => { element.scrollTop = 0; });
    await pane.hover();
    await page.mouse.wheel(0, 240);
    await expect.poll(() => pane.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expectHorizontalFit(page);

    for (const edge of ["right", "left"] as const) {
      await pane.evaluate((element) => { element.scrollTop = 0; });
      const source = pane.locator(".ub-pin-row > button:first-child").first();
      const from = await source.boundingBox();
      const bounds = await pane.boundingBox();
      if (from === null || bounds === null) throw new Error("e2e: missing drag source or pane");
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 8);
      await expect(source.locator('xpath=ancestor::*[@data-dnd-dragging="true"][1]')).toHaveCount(1);
      await page.mouse.move(edge === "right" ? bounds.x + bounds.width - 1 : bounds.x + 1,
        bounds.y + bounds.height - 5, { steps: 12 });
      // Reaching the bottom edge also proves the dnd-kit auto-scroller still
      // works vertically. Stay there for multiple frames and inspect every
      // box throughout the hold, so a transient pan cannot be hidden by drop.
      await expect.poll(() => pane.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      const pannedDuringHold = await page.locator(".ub-list").evaluate(async (sidebar) => {
        const panned = new Set<string>();
        for (let frame = 0; frame < 30; frame += 1) {
          for (const box of [sidebar, ...sidebar.querySelectorAll("*")]) {
            if (!(box instanceof HTMLElement)) continue;
            if (box.scrollLeft !== 0) panned.add(box.className);
          }
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        return [...panned];
      });
      expect(pannedDuringHold).toEqual([]);
      if (edge === "left") {
        await page.keyboard.press("Escape");
        if (width < 1280) await expect(page.getByRole("dialog", { name: "Sidebar", exact: true })).toBeVisible();
      }
      await page.mouse.up();
      await expect(page.locator("[data-dnd-dragging], [data-dnd-dropping]")).toHaveCount(0);
      await expectHorizontalFit(page);
    }
  }
});
