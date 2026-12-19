/**
 * The sidebar's two anchored menus, in a real browser — and with them the
 * claim the vendored chrome rests on.
 *
 * What earns a browser here, and nothing else does:
 *
 * - **The bridge resolves.** The whole adoption rests on one claim: shadcn
 *   surfaces read the same custom properties the plain-CSS surfaces do, so
 *   there is no second palette to drift. That is testable — a menu's painted
 *   background and its font have to *equal* the sidebar's, in a representative
 *   scheme, and they only can if `@theme` resolved to the product's tokens
 *   rather than to Tailwind's defaults.
 *   The source-token table checks palette ratios in both colour schemes.
 * - **The product wiring works.** Uberblick's triggers open its content and
 *   actions write or refuse as promised; accessibility scans cover primitives.
 * - **The theme is real.** `data-theme` re-themes the editor and the sidebar
 *   from tokens alone, and survives a reload. A stylesheet is exactly what
 *   jsdom does not have.
 * - **The cascade wires the highlight.** The token table holds palette floors;
 *   rendered consumers must still share one card accent, including the focused
 *   orphan chip whose actual ground changes with state.
 * - **A bundled face is really there.** A `font-family` in a stylesheet is a
 *   wish; only an engine that fetched the woff2 and put it in `document.fonts`
 *   says the title is set in the face the app ships rather than in the serif
 *   behind it.
 * - **The document and rail are one composition.** Their fixed insets and
 *   overlay breakpoint are geometry, so only a laid-out browser can prove that
 *   viewport surplus follows them without shifting the prose.
 * - **Settings follow browser history.** Back and Forward retire the outgoing
 *   pane from hit testing and close its portalled controls. jsdom holds the
 *   panes' inert and ARIA state; the browser holds history focus and motion.
 */

import { randomUUID } from "node:crypto";
import { devices, expect, test } from "@playwright/test";
import { createDoc, editor, setupHarness } from "./app-helpers.js";
import type { Browser, BrowserContextOptions, Locator, Page, TestInfo } from "@playwright/test";
import type { Editor } from "@tiptap/core";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { importRootSecret, MAX_TOKEN_LIFETIME_SECONDS, mintToken } from "@uberblick/schema/token";
import { wrapToken } from "@uberblick/schema/protocol";
import {
  EXAMPLE_TAGS,
  applyDocData,
  appendBlock,
  assignDocumentTags,
  createAnnotation,
  createGroup,
  createTagCatalogEntry,
  decisionDirectoryFields,
  deleteBlock,
  directoryRoom,
  getBlocksFragment,
  getDirectoryEntry,
  getDirectoryMap,
  initDoc,
  MAX_TAG_NAME_LENGTH,
  deleteTagCatalogEntry,
  pinDoc,
  readSidebar,
  roomForDoc,
  seedTagCatalog,
  setAnnotationResolved,
  setKind,
  setStatus,
  settingsRoom,
  sidebarRoom,
  upsertDirectoryEntry,
} from "@uberblick/schema";
import * as Y from "yjs";
import { placeCaret, placeCaretIn } from "./harness.js";
import { renderedText, strokeSeparation } from "./contrast-helpers.js";
import { alphaOf, composite, contrast, legacySrgb, lightnessLimit, oklab, pageGrounds, separation } from "../test/colour.js";
import { cardHighlightFloor } from "../test/contrast-contract.js";

const { harness, openApp } = setupHarness();

/** The appearance and input context required by this file's CSS proofs. */
async function openAppearanceApp(
  browser: Browser,
  colorScheme: "light" | "dark",
  path = "",
  hasTouch = false,
  contextOptions: BrowserContextOptions = {},
): Promise<Page> {
  return openApp(browser, path, {
    upstream: true,
    contextOptions: { colorScheme, hasTouch, ...contextOptions },
    readySelector: path.includes("/settings") ? "[data-settings-page]" : ".ub-workspace",
  });
}

/** Visit the owner surface once so its ordinary example catalog is available. */
async function ensureExampleCatalog(page: Page): Promise<void> {
  const appUrl = page.url();
  await page.goto(
    new URL(`/${harness().workspace}/settings/tags`, appUrl).href,
  );
  await expect(page.getByRole("heading", { name: "Tags", level: 1 })).toBeVisible();
  await expect(
    page.locator("[data-tag-list] tbody tr"),
  ).toHaveCount(EXAMPLE_TAGS.length);
  await page.locator(".ub-settings-back").click();
  await expect(page).toHaveURL(
    new URL(`/${harness().workspace}`, appUrl).href,
  );
}

/** What a browser actually paints for one property of one element. */
function painted(page: Page, selector: string, property: string): Promise<string> {
  return page.evaluate(
    ([sel, prop]) => {
      const element = document.querySelector(sel as string);
      if (element === null) throw new Error(`no element for ${sel}`);
      return getComputedStyle(element).getPropertyValue(prop as string);
    },
    [selector, property] as const,
  );
}

/** The same, for an element already found rather than named by selector. */
function paintedIn(locator: Locator, property: string): Promise<string> {
  return locator.evaluate(
    (element, prop) => getComputedStyle(element).getPropertyValue(prop),
    property,
  );
}

/** Save and submit use neutral emphasis, including each consumer's cascade. */
async function expectNeutralEmphasis(control: Locator): Promise<void> {
  await expect(control).toBeEnabled();
  const tokens = await control.evaluate((element) => {
    const probe = document.createElement("span");
    probe.style.cssText = "background:var(--card-accent);border:1px solid var(--muted-foreground);color:var(--foreground)";
    element.append(probe);
    const style = getComputedStyle(probe);
    const paint = { fill: style.backgroundColor, edge: style.borderColor, ink: style.color };
    probe.remove();
    return paint;
  });
  await expect(control).toHaveCSS("background-color", tokens.fill);
  await expect(control).toHaveCSS("border-color", tokens.edge);
  await expect(control).toHaveCSS("color", tokens.ink);
  await expect(control).toHaveCSS("opacity", "1");
  expect(contrast(await paintedIn(control, "color"), await paintedIn(control, "background-color")))
    .toBeGreaterThanOrEqual(4.5);
}

/** A keyboard focus cue must be painted, regardless of its chosen thickness. */
async function expectFocusIndicator(control: Locator): Promise<void> {
  await expect(control).toBeFocused();
  expect(await control.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
  expect(await paintedIn(control, "outline-style")).not.toBe("none");
  expect(Number.parseFloat(await paintedIn(control, "outline-width"))).toBeGreaterThan(0);
  expect(alphaOf(await paintedIn(control, "outline-color"))).toBeGreaterThan(0);
}

/** jsdom owns inert/ARIA state; the browser owns the pane's hit testing. */
async function expectPaneRejectsPointer(pane: Locator): Promise<void> {
  expect(await pane.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(
      box.left + box.width / 2, box.top + box.height / 2,
    ));
  })).toBe(false);
}

async function expectNoSidebarMotion(page: Page): Promise<void> {
  expect(await page.locator(".ub-list").evaluate((sidebar) =>
    sidebar.getAnimations({ subtree: true }).filter((animation) =>
      animation.playState === "running" || animation.pending,
    ).length,
  )).toBe(0);
}

/**
 * What the identity row's tag strip does with the width it was given.
 *
 * The strip's own box says nothing about this: a pill wider than its strip
 * escapes it without moving it, so the hit test is the *painted* rectangle of
 * every pill against the machine facts and the actions beside them. Clipping
 * and the row's height come back with it, because containment bought with a
 * sideways scroller or a silent clip is the thing criterion 3 rejects. One
 * helper serves both headers: `.ub-tags` is the writable trigger and the
 * read-only span alike, and only one of them is on screen at a time.
 */
function tagStripGeometry(page: Page): Promise<{
  overlaps: string[];
  clipped: number;
  strip: number;
  row: number;
}> {
  return page.evaluate(() => {
    const strip = document.querySelector(".ub-tags");
    const row = document.querySelector(".ub-doc-meta");
    if (strip === null || row === null) {
      throw new Error("e2e: no tag strip in the identity line");
    }
    const neighbours = [".ub-copy-link-icon", ".ub-document-actions"].flatMap((selector) => {
      const element = document.querySelector(selector);
      return element === null ? [] : [[selector, element.getBoundingClientRect()] as const];
    });
    const overlaps: string[] = [];
    for (const pill of document.querySelectorAll(".ub-tag")) {
      const box = pill.getBoundingClientRect();
      for (const [selector, beside] of neighbours) {
        if (
          box.left < beside.right &&
          box.right > beside.left &&
          box.top < beside.bottom &&
          box.bottom > beside.top
        ) {
          overlaps.push(`${pill.textContent ?? ""} over ${selector}`);
        }
      }
    }
    return {
      overlaps,
      clipped: strip.scrollWidth - strip.clientWidth,
      strip: strip.getBoundingClientRect().height,
      row: row.getBoundingClientRect().height,
    };
  });
}

/** How wide something is laid out, so "full-bleed" is a number, not a look. */
async function width(page: Page, selector: string): Promise<number> {
  const box = await page.locator(selector).boundingBox();
  if (box === null) throw new Error(`no box for ${selector}`);
  return Math.round(box.width);
}

/**
 * A surface reads as the product's if it is painted on the sidebar's own ground
 * and set in the product's face — the two things `@theme` bridges. Both of
 * these menus belong to that column, which is why it is the sidebar they have
 * to equal and not the card.
 */
async function matchesTheSidebar(page: Page, selector: string): Promise<void> {
  expect(await painted(page, selector, "background-color")).toBe(
    await painted(page, ".ub-list", "background-color"),
  );
  expect(await painted(page, selector, "font-family")).toBe(
    await painted(page, ".ub-list", "font-family"),
  );
}

for (const scheme of ["dark"] as const) {
  test(`the sidebar's menus are the product's own surface — ${scheme}`, async ({
    browser,
  }) => {
    const page = await openAppearanceApp(browser, scheme);

    // The switcher: anchored to the sidebar's header and as wide as it.
    await page.locator(".ub-workspace").click();
    const menu = page.locator("[data-slot=dropdown-menu-content]");
    await expect(menu).toBeVisible();
    await matchesTheSidebar(page, "[data-slot=dropdown-menu-content]");
    expect(await width(page, "[data-slot=dropdown-menu-content]")).toBe(
      await width(page, ".ub-workspace"),
    );

    // The configured workspace uses its shared display-name reading.
    const configured = menu.getByRole("menuitem", { name: "Unnamed workspace", exact: true });
    await expect(configured).toBeVisible();

    // And an item on that surface stays visible when it is the one being
    // chosen. Matching the container is not enough to prove that: the menu
    // floats the sidebar's ground, and in dark `--accent` *is* that ground, so
    // an item highlighted out of the global palette would paint itself
    // invisible. Radix carries one `data-highlighted` state for the
    // keyboard and the pointer, so this is asserted through each of them.
    const ground = await painted(page, "[data-slot=dropdown-menu-content]", "background-color");
    await page.keyboard.press("ArrowDown");
    const highlighted = menu.locator("[data-highlighted]");
    await expect(highlighted).toHaveCount(1);
    expect(await paintedIn(highlighted, "background-color")).not.toBe(ground);

    await configured.hover();
    await expect(configured).toHaveAttribute("data-highlighted", /.*/);
    expect(await paintedIn(configured, "background-color")).not.toBe(ground);

    // Workspace settings stays in the fixed footer; the switcher only lists workspaces.
    await expect(menu.getByRole("menuitem", { name: "New workspace" })).toHaveCount(0);
    await expect(menu.locator('[data-slot="dropdown-menu-separator"]')).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Workspace settings" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // The account menu uses the same surface from the foot of the column.
    await page.getByTestId("account-menu").click();
    const panel = page.getByRole("menu");
    await expect(panel).toBeVisible();
    await matchesTheSidebar(page, "[data-slot=dropdown-menu-content]");
    await expect(panel.getByRole("menuitem", { name: "Preferences", exact: true })).toBeVisible();
  });
}

for (const scheme of ["light"] as const) {
  test(`the selected appearance has one non-hue cue — ${scheme}`, async ({
    browser,
  }) => {
    const page = await openAppearanceApp(browser, scheme);
    await page.getByTestId("account-menu").click();
    await page.getByRole("menuitem", { name: "Preferences", exact: true }).click();
    const panel = page.locator("[data-settings-page]");
    await expect(panel).toBeVisible();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );

    const appearance = panel.getByRole("group", { name: "Appearance" });
    const options = appearance.getByRole("button");
    const system = appearance.getByRole("button", { name: "System", exact: true });
    const matching = appearance.getByRole("button", {
      name: scheme === "light" ? "Light" : "Dark",
      exact: true,
    });
    const untouched = appearance.getByRole("button", {
      name: scheme === "light" ? "Dark" : "Light",
      exact: true,
    });
    const boxes = (): Promise<Array<[number, number, number, number]>> =>
      options.evaluateAll((elements) =>
        elements.map((element) => {
          const frame = element.closest<HTMLElement>("[data-settings-page]");
          if (frame === null) {
            throw new Error("e2e: appearance option geometry has no preferences frame");
          }
          const box = element.getBoundingClientRect();
          const origin = frame.getBoundingClientRect();
          return [box.x - origin.x, box.y - origin.y, box.width, box.height];
        }),
      );
    const treatment = (option: Locator) =>
      option.evaluate(async (element) => {
        await Promise.all(element.getAnimations().map((animation) => animation.finished));
        const style = getComputedStyle(element);
        return [style.backgroundColor, style.borderColor, style.color];
      });
    // Token ratios and axe cannot see which border carries selection after the cascade.
    const cue = async (option: Locator): Promise<string> => {
      expect(
        Number.parseFloat(await paintedIn(option, "border-top-width")),
      ).toBeGreaterThan(0);
      const colour = await paintedIn(option, "border-top-color");
      expect(
        contrast(colour, await paintedIn(option, "background-color")),
      ).toBeGreaterThanOrEqual(3);
      return colour;
    };

    const before = await boxes();
    await expect(system).toHaveAttribute("aria-pressed", "true");
    const selectedCue = await cue(system);

    // The state cue and keyboard-focus cue are independent: tabbing onto the
    // selected option must still add the browser's own focus outline.
    await options.nth(1).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(system).toBeFocused();
    expect(await paintedIn(system, "outline-style")).not.toBe("none");

    const rest = await treatment(untouched);
    await untouched.hover();
    const hover = await treatment(untouched);
    await matching.click();

    await expect(matching).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => paintedIn(matching, "border-top-color")).toBe(selectedCue);
    expect(await cue(matching)).toBe(selectedCue);
    expect(await paintedIn(system, "border-top-color")).not.toBe(selectedCue);
    expect(await boxes()).toEqual(before);
    expect(await treatment(untouched)).toEqual(rest);
    await untouched.hover();
    expect(await treatment(untouched)).toEqual(hover);
  });
}

for (const scheme of ["light", "dark"] as const) {
  test(`presence selection and keyboard focus stay distinct — ${scheme}`, async ({
    browser,
  }) => {
    const page = await openAppearanceApp(browser, scheme);
    await page.getByTestId("account-menu").click();
    await page.getByRole("menuitem", { name: "Preferences", exact: true }).click();
    const panel = page.locator("[data-settings-page]");
    await expect(panel).toBeVisible();
    const swatches = panel
      .getByRole("group", { name: "Presence colour" })
      .getByRole("button");
    await expect(swatches).toHaveCount(8);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );

    const boxes = (): Promise<Array<[number, number, number, number]>> =>
      swatches.evaluateAll((elements) =>
        elements.map((element) => {
          const box = element.getBoundingClientRect();
          return [box.x, box.y, box.width, box.height];
        }),
      );
    const focusCue = (swatch: Locator): Promise<string[]> =>
      swatch.evaluate((element) => {
        const style = getComputedStyle(element);
        return [
          style.outlineStyle,
          style.outlineWidth,
          style.outlineColor,
          style.outlineOffset,
        ];
      });

    const before = await boxes();
    for (let index = 0; index < 8; index += 1) {
      const selected = swatches.nth(index);
      await selected.click();
      await expect(selected).toHaveAttribute("aria-pressed", "true");
      // The awareness palette and selected border are consumer wiring, beyond the token table and axe.
      const selectionCue = await paintedIn(selected, "border-top-color");
      expect(
        contrast(selectionCue, await paintedIn(selected, "background-color")),
      ).toBeGreaterThanOrEqual(3);
    }

    const selected = swatches.first();
    const neighbour = swatches.nth(1);
    await selected.click();
    const selectionCue = await paintedIn(selected, "border-top-color");
    await neighbour.focus();
    await page.keyboard.press("Shift+Tab");
    await expect(selected).toBeFocused();
    const selectedFocus = await focusCue(selected);
    expect(selectedFocus[0]).not.toBe("none");

    await page.keyboard.press("Tab");
    await expect(neighbour).toBeFocused();
    expect(await focusCue(neighbour)).toEqual(selectedFocus);
    expect(await paintedIn(selected, "outline-style")).toBe("none");
    expect(await paintedIn(selected, "border-top-color")).toBe(selectionCue);
    expect(await boxes()).toEqual(before);
  });
}

test("settings panes reject the pointer and follow browser history", async ({
  browser,
}) => {
  const page = await openAppearanceApp(browser, "light");
  const appUrl = page.url();
  const workspacePath = `/${harness().workspace}`;
  const settingsPath = `${workspacePath}/settings`;
  const documents = page.locator(".ub-document-sidebar");
  const settings = page.locator(".ub-settings-sidebar");

  const settingsEntry = page.getByRole("button", {
    name: "Workspace settings",
    exact: true,
  });
  await settingsEntry.click();
  await expect(page).toHaveURL(new URL(settingsPath, appUrl).href);
  await expect(page.getByRole("heading", { name: "General" })).toBeVisible();
  const back = settings.locator(".ub-settings-back");
  await expect(back).toBeVisible();
  await expectPaneRejectsPointer(documents);

  // The route is the selection: browser Back restores the document sidebar.
  await page.goBack();
  await expect(page).toHaveURL(new URL(workspacePath, appUrl).href);
  await expect(page.getByRole("button", { name: "+ New page" })).toBeVisible();
  await expect(settingsEntry).toBeFocused();
  await expectPaneRejectsPointer(settings);

  // Browser Forward retires the outgoing document pane's portalled menu.
  await page.locator(".ub-workspace").click();
  const workspaceMenu = page.locator("[data-slot=dropdown-menu-content]");
  await expect(workspaceMenu).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(new URL(settingsPath, appUrl).href);
  await expect(workspaceMenu).toBeHidden();
  await expect(back).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(new URL(workspacePath, appUrl).href);
  await expect(settingsEntry).toBeFocused();

  await page.getByTestId("account-menu").click();
  const userPanel = page.getByRole("menu");
  await expect(userPanel).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(new URL(settingsPath, appUrl).href);
  // Radix dismisses the menu when the sidebar focuses the incoming header.
  await expect(userPanel).toBeHidden();
  await expect(back).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(new URL(workspacePath, appUrl).href);
  await expect(settingsEntry).toBeFocused();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Workspace settings", exact: true }).click();
  await expectNoSidebarMotion(page);
});

test("the settings drawer retires the outgoing pane and respects reduced motion", async ({ browser }) => {
  const page = await openAppearanceApp(browser, "light");
  await page.setViewportSize({ width: 820, height: 832 });
  await page.getByRole("button", { name: "Show document list", exact: true }).click();
  await page.getByRole("button", { name: "Workspace settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show sidebar", exact: true }).click();
  await expectPaneRejectsPointer(page.locator(".ub-document-sidebar"));

  // History switches modes while the drawer remains open, so the reduced
  // motion proof observes the drill-in itself rather than a fresh mount.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goBack();
  await expect(page.getByRole("dialog", { name: "Sidebar", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "+ New page" })).toBeVisible();
  await expectPaneRejectsPointer(page.locator(".ub-settings-sidebar"));
  await expectNoSidebarMotion(page);
  await page.goForward();
  await expectPaneRejectsPointer(page.locator(".ub-document-sidebar"));
  await expectNoSidebarMotion(page);
});

/**
 * A hover ground is an offer, and a disabled control has nothing to offer.
 * Beside the loop above, because it asks the same kind of question of
 * the same column in the same two appearances.
 *
 * The sidebar's row controls share one hover rule, and two of them can be
 * unavailable: `+ New page`, which creates into the directory room and has none
 * at an address naming no workspace this client can use, and Navigation's
 * placeholder destinations, which are `aria-disabled` rather than `disabled`
 * because they stay in the tab order. Only a browser can be asked —
 * `:hover` is a state nothing but a pointer sets, and the ground it would paint
 * is a `light-dark()` token — so the enabled control beside them takes the same
 * gesture, which is what makes "unchanged" mean the rule missed it rather than
 * that the measurement cannot see a change.
 */
for (const scheme of ["light"] as const) {
  test(`a disabled sidebar control keeps its ground under the pointer — ${scheme}`, async ({
    browser,
  }) => {
    const page = await openAppearanceApp(browser, scheme, "not-a-workspace");
    const create = page.getByRole("button", { name: "+ New page" });
    await expect(create).toBeDisabled();
    await expect(page.locator(".ub-directory-status")).toHaveCount(0);
    await expect(page.locator(".ub-hub-problem")).toHaveCount(0);

    const disabled = await paintedIn(create, "background-color");
    await create.hover();
    expect(await paintedIn(create, "background-color")).toBe(disabled);

    const soon = page.getByRole("button", { name: "Dashboard" });
    await expect(soon).toHaveAttribute("aria-disabled", "true");
    const placeholder = await paintedIn(soon, "background-color");
    await soon.hover();
    expect(await paintedIn(soon, "background-color")).toBe(placeholder);
    // Muted, in whichever appearance this run is in: an unavailable row reads
    // a step back from the live one it sits beside.
    const mutedInk = oklab(await paintedIn(soon, "color"));
    const liveInk = oklab(await paintedIn(page.locator(".ub-all-open-entry"), "color"));
    expect(
      [mutedInk.L, mutedInk.a, mutedInk.b, mutedInk.alpha < liveInk.alpha],
      "a placeholder reuses the live row's base ink at lower alpha",
    ).toEqual([liveInk.L, liveInk.a, liveInk.b, true]);

    const allDocs = page.locator(".ub-all-open-entry");
    const ground = await paintedIn(allDocs, "background-color");
    await allDocs.hover();
    expect(await paintedIn(allDocs, "background-color")).not.toBe(ground);
  });
}

/**
 * The creation rows are occasional actions, so they rest a step behind the
 * navigation rows and come forward to full sidebar ink under the pointer or
 * keyboard focus. Their resting ink still holds the small-text AA floor.
 */
for (const scheme of ["light", "dark"] as const) {
  test(`sidebar creation rows rest dimmed and come forward on hover and focus — ${scheme}`, async ({
    browser,
  }) => {
    const page = await openAppearanceApp(browser, scheme);
    const rows = [page.getByRole("button", { name: "+ New page", exact: true }), page.locator(".ub-group-add")];
    for (const row of rows) {
      await expect(row).toBeEnabled();
      const tokens = await row.evaluate((element) => {
        const probe = document.createElement("span");
        probe.style.cssText = "color:var(--sidebar-muted-foreground);background:var(--sidebar);border-color:var(--sidebar-foreground)";
        element.append(probe);
        const style = getComputedStyle(probe);
        const paint = { rest: style.color, ground: style.backgroundColor, full: style.borderTopColor };
        probe.remove();
        return paint;
      });
      await page.mouse.move(0, 0);
      await expect(row).toHaveCSS("color", tokens.rest);
      expect(contrast(tokens.rest, tokens.ground)).toBeGreaterThanOrEqual(4.5);

      await page.keyboard.press("Shift");
      await row.focus();
      expect(await row.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
      await expect(row).toHaveCSS("color", tokens.full);
      await row.blur();
      await expect(row).toHaveCSS("color", tokens.rest);

      await row.hover();
      await expect(row).toHaveCSS("color", tokens.full);
      await page.mouse.move(0, 0);
    }
  });
}

for (const scheme of ["light"] as const) {
  test(`sidebar controls keep their treatment after touch — ${scheme}`, { tag: "@webkit-touch" }, async ({ browser }, info) => {
    const page = await openApp(browser, "/", {
      upstream: true,
      readySelector: ".ub-pane",
      contextOptions: {
        colorScheme: scheme,
        hasTouch: true,
        ...(info.project.name === "chromium" ? { viewport: { width: 810, height: 1080 } } : {}),
      },
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(true);

    const treatment = (control: Locator): Promise<string[]> => control.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.backgroundColor, style.color, style.borderTopColor];
    });
    const openSidebar = async (settings = false): Promise<void> => {
      if ((page.viewportSize()?.width ?? 1280) < 1280) {
        await page.getByRole("button", { name: settings ? "Show sidebar" : "Show document list", exact: true }).tap();
        await expect(page.getByRole("dialog", { name: "Sidebar", exact: true })).toBeVisible();
      }
    };
    const checkHoverAndFocus = async (control: Locator, ring: "native" | "shadcn" = "native"): Promise<string[]> => {
      await expect(control).toBeVisible();
      await page.mouse.move(0, 0);
      const rest = await treatment(control);
      // Force :hover without activating navigation. A selected destination's
      // real tap changes its ground independently of input capability.
      await control.hover();
      expect(await treatment(control)).toEqual(rest);

      // Unchanged controls retain this engine's native ring; the standard
      // sidebar button supplies its own visible ring through shadcn.
      // The reference stays inside the active focus scope of the drawer/panel.
      await control.evaluate((element) => {
        const reference = document.createElement("button");
        reference.type = "button";
        reference.dataset.hoverProofReference = "";
        reference.textContent = "Focus reference";
        element.after(reference);
      });
      const reference = page.locator("[data-hover-proof-reference]");
      const outline = (one: Locator) => one.evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.outlineStyle, style.outlineWidth, style.outlineOffset];
      });
      try {
        await control.focus();
        // iOS does not put every button in desktop Tab order. A harmless key
        // establishes keyboard modality; direct focus measures the ring alone.
        await page.keyboard.press("ArrowRight");
        await reference.focus();
        await expect(reference).toBeFocused();
        expect(await reference.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
        const native = await outline(reference);
        await control.focus();
        await expect(control).toBeFocused();
        expect(await control.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
        const actual = await outline(control);
        if (ring === "shadcn") {
          expect(actual[0]).not.toBe("none");
          expect(Number.parseFloat(actual[1] ?? "0")).toBeGreaterThan(0);
          expect(Number.parseFloat(actual[2] ?? "0")).toBeGreaterThanOrEqual(0);
          expect(oklab(await paintedIn(control, "outline-color")).alpha).toBeGreaterThan(0);
        } else {
          expect(actual).toEqual(native);
        }
      } finally {
        await reference.evaluate((element) => element.remove());
      }
      return rest;
    };

    await openSidebar();
    const create = page.getByRole("button", { name: "+ New page", exact: true });
    await expect(create).toBeEnabled();
    const createRest = await checkHoverAndFocus(create);
    await create.tap();
    await expect(page.locator(".ub-editor .ProseMirror")).toBeVisible();
    await openSidebar();
    expect(await treatment(create)).toEqual(createRest);

    const addGroup = page.locator(".ub-group-add");
    const addRest = await checkHoverAndFocus(addGroup);
    await addGroup.tap();
    await expect(page.getByLabel("Group name")).toBeVisible();
    expect(await treatment(addGroup)).toEqual(addRest);
    await page.getByLabel("Group name").fill(`Touch hover ${scheme}`);
    await page.getByLabel("Group name").press("Enter");

    const user = page.getByTestId("account-menu");
    const userRest = await checkHoverAndFocus(user, "shadcn");
    await user.tap();
    await expect(page.getByRole("menu")).toBeVisible();
    expect(await treatment(user)).toEqual(userRest);
    await page.getByRole("menuitem", { name: "Preferences", exact: true }).tap();
    const panel = page.locator("[data-settings-page]");
    const appearance = panel.getByRole("group", { name: "Appearance" });
    const system = appearance.getByRole("button", { name: "System", exact: true });
    await expect(system).toHaveAttribute("aria-pressed", "true");
    const selected = await checkHoverAndFocus(system);
    const matching = appearance.getByRole("button", { name: scheme === "light" ? "Light" : "Dark", exact: true });
    await checkHoverAndFocus(matching);
    await matching.tap();
    await expect(matching).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => treatment(matching)).toEqual(selected);
    await page.goBack();
    await openSidebar();

    const allDocs = page.locator(".ub-all-open-entry");
    await checkHoverAndFocus(allDocs);
    await allDocs.tap();
    await openSidebar();
    await expect(allDocs).toHaveAttribute("aria-current", "page");

    const settings = page.locator(".ub-settings-entry");
    await checkHoverAndFocus(settings);
    await settings.tap();
    await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible();
    await openSidebar(true);
    const navigation = page.locator(".ub-settings-sidebar");
    const tags = navigation.getByRole("button", { name: "Tags", exact: true });
    await checkHoverAndFocus(tags);
    await tags.tap();
    await expect(page.getByRole("heading", { name: "Tags", exact: true })).toBeVisible();
    await openSidebar(true);
    await expect(tags).toHaveAttribute("aria-current", "page");
    const general = navigation.getByRole("button", { name: "General", exact: true });
    await checkHoverAndFocus(general);
    await general.tap();
    await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible();
    await openSidebar(true);
    await expect(general).toHaveAttribute("aria-current", "page");

    await page.goto(new URL("/not-a-workspace", page.url()).href);
    await openSidebar();
    for (const disabled of [page.getByRole("button", { name: "+ New page", exact: true }), page.locator(".ub-group-add")]) {
      await expect(disabled).toBeDisabled();
      const rest = await treatment(disabled);
      await disabled.hover();
      expect(await treatment(disabled)).toEqual(rest);
      // Native disabled buttons still receive touch hit testing, but no action.
      await disabled.tap({ force: true });
      expect(await treatment(disabled)).toEqual(rest);
    }
  });
}

test("the appearance choice re-themes the app from tokens alone, and survives a reload", async ({
  browser,
}) => {
  // A browser whose system preference is light: everything that follows is the
  // reader overruling it, which is the whole point of the setting.
  const page = await openAppearanceApp(browser, "light");
  // A document, so there is an editor on screen to re-theme — its ink comes
  // from `--prose-text`, a token nothing else in the app reads.
  await page.getByRole("button", { name: "+ New page" }).click();
  await expect(page.locator(".ub-editor .ub-paragraph")).toBeVisible();
  const sidebar = await painted(page, ".ub-list", "background-color");
  const prose = await painted(page, ".ub-editor .ub-paragraph", "color");

  await page.getByTestId("account-menu").click();
  await page.getByRole("menuitem", { name: "Preferences", exact: true }).click();
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await page.goBack();
  await expect(page.locator(".ub-editor .ub-paragraph")).toBeVisible();

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  // Two surfaces, neither of which knows a theme exists: both are painted from
  // tokens, and both moved.
  expect(await painted(page, ".ub-list", "background-color")).not.toBe(sidebar);
  expect(await painted(page, ".ub-editor .ub-paragraph", "color")).not.toBe(prose);
  const dark = await painted(page, ".ub-list", "background-color");
  // And the vendored surface came with them, over a scheme it was not given.
  await page.getByTestId("account-menu").click();
  await matchesTheSidebar(page, "[data-slot=dropdown-menu-content]");
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(page.locator(".ub-editor .ub-paragraph")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await painted(page, ".ub-list", "background-color")).toBe(dark);

  // Back to the system's answer, which is this context's light.
  await page.getByTestId("account-menu").click();
  await page.getByRole("menuitem", { name: "Preferences", exact: true }).click();
  await page.getByRole("button", { name: "System", exact: true }).click();
  await page.goBack();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.*/);
  expect(await painted(page, ".ub-list", "background-color")).toBe(sidebar);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the TL;DR index card keeps its tab, prose and editor at reading widths — ${scheme}`, { tag: "@webkit-touch" }, async ({ browser }, info) => {
    const touch = info.project.use.hasTouch === true;
    const page = await openApp(browser, "/", {
      upstream: true,
      readySelector: ".ub-pane",
      contextOptions: {
        colorScheme: scheme,
        ...(touch ? devices["iPad (gen 7)"] : { viewport: { width: 1280, height: 900 } }),
      },
    });
    const activate = async (control: Locator): Promise<void> => {
      if (touch) await control.tap();
      else await control.click();
    };
    if (touch) await activate(page.getByRole("button", { name: "Show document list", exact: true }));
    await activate(page.getByRole("button", { name: "+ New page" }));
    await expect(page.locator(".ub-editor .ub-paragraph")).toBeVisible();
    await activate(page.getByRole("button", { name: "Document actions" }));
    await activate(page.getByRole("menuitem", { name: "Add TL;DR" }));
    const input = page.getByRole("textbox", {
      name: "Write one or two plain-English sentences that help a reader understand this document.",
    });
    const text = "Summary without layout surprises. ".repeat(9).slice(0, 300);
    await input.fill(text);
    const save = page.getByRole("button", { name: "Save", exact: true });
    await expectNeutralEmphasis(save);
    await activate(save);
    const hideList = page.getByRole("button", { name: "Hide document list" });
    if (await hideList.isVisible()) await activate(hideList);

    const card = page.getByRole("region", { name: "TL;DR", exact: true });
    const title = card.getByRole("heading", { name: "TL;DR", level: 2 });
    const summary = card.locator(".ub-tldr-body > p");
    const inlineEdit = card.getByRole("button", { name: /^Edit TL;DR:/ });
    await expect(card.getByRole("heading")).toHaveCount(1);
    await expect(card.getByText("Quick summary", { exact: true })).toHaveCount(0);
    await expect(card.locator("svg")).toHaveCount(0);
    await expect(title).toHaveCSS("font-family", /Fraunces/);
    await expect(title).toHaveCSS("font-style", "italic");
    await expect(title).toHaveCSS("font-size", "13px");
    await expect(title).toHaveCSS("line-height", "18px");

    const paint = await card.evaluate((element) => {
      const style = getComputedStyle(element);
      const heading = element.querySelector("h2");
      if (heading === null) throw new Error("TL;DR heading is missing");
      const probe = document.createElement("span");
      probe.style.cssText = "background:var(--card);border:1px solid var(--border);border-radius:var(--radius);color:var(--brand-ink)";
      element.append(probe);
      const tokens = getComputedStyle(probe);
      const result = {
        ground: style.backgroundColor === tokens.backgroundColor,
        border: style.borderColor === tokens.borderColor && style.borderWidth === "1px",
        radius: style.borderRadius === tokens.borderRadius,
        image: style.backgroundImage,
        shadow: style.boxShadow,
        accent: getComputedStyle(element, "::before").content,
        tabGround: getComputedStyle(heading).backgroundColor === tokens.backgroundColor,
        tabInk: getComputedStyle(heading).color === tokens.color,
      };
      probe.remove();
      return result;
    });
    expect(paint).toEqual({ ground: true, border: true, radius: true, image: "none", shadow: "none", accent: "none", tabGround: true, tabInk: true });

    for (const width of [touch ? 810 : 1280, 744]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(summary).toHaveCSS("font-family", /Geist/);
      await expect(summary).toHaveCSS("font-size", "16px");
      await expect(summary).toHaveCSS("line-height", "27px");
      for (const property of ["font-family", "font-size", "line-height", "color"]) {
        expect(await paintedIn(inlineEdit, property)).toBe(await paintedIn(summary, property));
      }
      const geometry = await card.evaluate((element) => {
        const heading = element.querySelector("h2");
        const text = element.querySelector<HTMLElement>(".ub-tldr-body > p");
        const status = element.closest(".ub-column")?.querySelector(".ub-status") ?? null;
        if (heading === null || text === null || status === null) throw new Error("TL;DR layout is incomplete");
        const box = element.getBoundingClientRect();
        const tab = heading.getBoundingClientRect();
        const body = text.getBoundingClientRect();
        return {
          onEdge: tab.top < box.top && tab.bottom > box.top,
          nearLeft: tab.left > box.left && tab.right < box.left + box.width / 2,
          belowStatus: tab.top >= status.getBoundingClientRect().bottom,
          aboveSummary: tab.bottom <= body.top,
          unclipped: [tab.top + 1, tab.bottom - 1].every((y) =>
            document.elementsFromPoint(tab.left + tab.width / 2, y).includes(heading)),
          wraps: body.height > Number.parseFloat(getComputedStyle(text).lineHeight),
          fits: element.scrollWidth <= element.clientWidth && text.scrollWidth <= text.clientWidth,
        };
      });
      expect(geometry).toEqual({ onEdge: true, nearLeft: true, belowStatus: true, aboveSummary: true, unclipped: true, wraps: true, fits: true });
      const readings = await renderedText(page, "#ub-tldr-title");
      expect(readings.length).toBeGreaterThan(0);
      for (const reading of readings) expect(reading.ratio, reading.where).toBeGreaterThanOrEqual(4.5);
      const image = info.outputPath(`tldr-${width}.png`);
      await page.screenshot({ path: image });
      await info.attach(`tldr-${width}`, { path: image, contentType: "image/png" });

      if (touch) await inlineEdit.tap();
      else {
        await inlineEdit.focus();
        await page.keyboard.press("Enter");
      }
      await expect(input).toBeFocused();
      expect(await card.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return element.scrollWidth <= element.clientWidth &&
          [...element.querySelectorAll("textarea, button")].every((control) => {
            const bounds = control.getBoundingClientRect();
            return bounds.left >= box.left && bounds.right <= box.right;
          });
      })).toBe(true);
      await input.fill("An unsaved replacement.");
      await activate(card.getByRole("button", { name: "Cancel", exact: true }));
      await expect(summary).toHaveText(text);
    }
    await activate(inlineEdit);
    await input.fill("A saved replacement.");
    if (touch) await activate(card.getByRole("button", { name: "Save", exact: true }));
    else await input.press("Enter");
    await expect(summary).toHaveText("A saved replacement.");
    await activate(inlineEdit);
    await activate(card.getByRole("button", { name: "Clear", exact: true }));
    await expect(card).toHaveCount(0);
  });
}

test("the open document owns the remaining chrome and its one sync-details handle", async ({
  browser,
}) => {
  const page = await openAppearanceApp(browser, "light");
  await expect(page.locator(".ub-sync-toggle")).toHaveCount(0);

  await page.getByRole("button", { name: "+ New page" }).click();
  await expect(page.locator(".ub-editor .ub-paragraph")).toBeVisible();
  await expect(page.locator(".ub-title")).toBeVisible();
  await expect(page.locator(".ub-doc-meta")).toBeVisible();
  await expect(page.locator(".ub-status .ub-doc-rev")).toBeVisible();
  await expect(page.getByRole("button", { name: "Document actions" })).toBeVisible();
  await expect(page.locator(".ub-threads-toggle")).toHaveCount(0);

  const sync = page.locator(".ub-status .ub-sync-toggle");
  await expect(sync).toHaveCount(1);
  const path = new URL(page.url()).pathname;
  await sync.click();
  await expect(
    page.getByRole("dialog", { name: "Sync details" }),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(path);
  await page.keyboard.press("Escape");
  await expect(sync).toBeFocused();
  expect(new URL(page.url()).pathname).toBe(path);
});

test("a multiline comment composer stays above its selected passage", async ({ browser }) => {
  const page = await openAppearanceApp(browser, "light");
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.getByRole("button", { name: "+ New page" }).click();
  await expect(page.locator(".ub-editor .ub-paragraph")).toBeVisible();
  await placeCaret(page);
  for (let index = 1; index <= 10; index += 1) {
    await page.keyboard.type(`Passage ${index}`);
    if (index < 10) await page.keyboard.press("Enter");
  }
  const selectedPassage = "Passage 10";
  // Shift+Home selects to the document start on macOS. Keep this keyboard
  // selection within the final passage on both macOS and Linux.
  for (let character = 0; character < selectedPassage.length; character += 1) {
    await page.keyboard.press("Shift+ArrowLeft");
  }
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(selectedPassage);
  await page.getByRole("button", { name: "Comment", exact: true }).and(page.locator("[data-selection-tool], .ub-composer button")).click();
  const composer = page.locator('[data-slot="selection-composer"]');
  await expect(composer.locator('[data-slot="selection-excerpt"]')).toHaveText(selectedPassage);
  await expect(composer.locator('[data-slot="selection-clamp"]')).toHaveCount(0);
  await expect(composer).toHaveAttribute("data-placement", "above");
  const field = composer.locator("textarea");
  const lines = Array.from({ length: 8 }, (_, index) => `Comment line ${index + 1}`);
  for (const [index, line] of lines.entries()) {
    if (index > 0) await page.keyboard.press("Shift+Enter");
    await page.keyboard.type(line);
  }
  await expect(field).toHaveValue(lines.join("\n"));
  const card = await composer.boundingBox();
  const passage = await page.locator(".ub-editor .ub-paragraph").nth(9).boundingBox();
  if (card === null || passage === null) throw new Error("e2e: comment geometry is missing");
  expect(card.y).toBeGreaterThanOrEqual(0);
  expect(card.y + card.height).toBeLessThanOrEqual(passage.y);
  expect(await field.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  for (const name of ["Comment", "Cancel"]) {
    const button = await composer.getByRole("button", { name, exact: true }).boundingBox();
    if (button === null) throw new Error("e2e: comment action is missing");
    expect(button.y + button.height).toBeLessThanOrEqual(800);
  }
  await page.keyboard.press("Enter");
  await expect(page.locator(".ub-thread")).toContainText("Comment line 8");
});

test("document actions stay reachable, close with the route, and archive into Restore", async ({
  browser,
}) => {
  const page = await openApp(browser, "", {
    upstream: true,
    contextOptions: { colorScheme: "light" },
    readySelector: ".ub-workspace",
  });
  await page.getByRole("button", { name: "+ New page" }).click();
  await page.locator(".ub-title").fill("Lifecycle notes");
  await page.setViewportSize({ width: 810, height: 720 });
  await expect(page.getByRole("dialog", { name: "Sidebar", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show document list", exact: true })).toBeVisible();

  const trigger = page.getByRole("button", { name: "Document actions" });
  const copyLink = page.getByRole("button", { name: "Copy link", exact: true });
  const title = page.locator(".ub-title");
  for (const [name, control] of [
    ["title", title],
    ["copy link", copyLink],
    ["actions", trigger],
  ] as const) {
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    if (box === null) throw new Error("e2e: narrow document chrome has no box");
    expect(box.x, name).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, name).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  }
  await expect(page.locator(".ub-doc-meta")).not.toContainText(/uuid |rev /);
  await expect(page.locator(".ub-doc-meta")).not.toContainText("Copy link");
  // The shell fills the viewport; the document pane may cap at its reading measure.
  await expect.poll(() => page.evaluate(() => {
      const body = document.querySelector<HTMLElement>(".ub-body");
      const pane = document.querySelector<HTMLElement>(".ub-pane");
      if (body === null || pane === null) throw new Error("e2e: no document pane");
      return {
        viewport: innerWidth,
        body: [body.clientWidth, body.scrollWidth],
        paneFits: pane.clientWidth > 0 && pane.clientWidth <= innerWidth,
        paneOverflow: pane.scrollWidth - pane.clientWidth,
      };
    })).toEqual({ viewport: 810, body: [810, 810], paneFits: true, paneOverflow: 0 });

  await copyLink.click();
  await expect(copyNotice(page, "Link copied")).toBeVisible();
  // Copy feedback leaves the document actions immediately reachable.
  await trigger.click();
  await page.getByRole("menuitem", { name: "Pin to sidebar" }).click();
  await trigger.click();
  await expect(
    page.getByRole("menuitem", { name: "Unpin from sidebar" }),
  ).toBeVisible();

  // The menu is portalled outside the routed pane. The settings route replaces
  // that pane entirely, so the portal must still leave with its document.
  await page.evaluate(() => {
    history.pushState(
      null,
      "",
      `${location.pathname.split("/").slice(0, 2).join("/")}/settings`,
    );
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.locator("[data-slot=dropdown-menu-content]")).toHaveCount(0);
  await page.goBack();
  await expect(trigger).toBeVisible();

  await trigger.click();
  await page.getByRole("menuitem", { name: "Archive document" }).click();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toHaveAccessibleName("Archive “Lifecycle notes”?");
  await expect(confirmation).toContainText("It leaves the document list and search. You can restore it later.");
  await page.keyboard.press("Escape");
  await expect(confirmation).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await page.getByRole("menuitem", { name: "Archive document" }).click();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  const restore = page.getByRole("button", { name: "Restore" });
  await expect(restore).toBeVisible();
  await expect(restore).toBeFocused();
  await expect(trigger).toBeVisible();
  await expect(copyLink).toBeVisible();
  await copyLink.click();
  await expect(copyNotice(page, "Link copied")).toHaveCount(1);
  await expect(copyNotice(page, "Link copied")).toBeVisible();
  await trigger.click();
  await expect(page.getByRole("menuitem", { name: "Copy link", exact: true })).toHaveCount(0);
  await expect(page.getByRole("menuitem")).toHaveCount(1);
  await expect(page.getByRole("menuitem", { name: "Copy document id", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Archive document", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".ub-editor .ProseMirror")).toHaveAttribute(
    "contenteditable",
    "false",
  );
  // Archiving removes the pin, so the sidebar stops listing the
  // document altogether rather than carrying it with an archived marker.
  await page.getByRole("button", { name: "Show document list" }).click();
  await expect.poll(async () => (await page.locator(".ub-list").boundingBox())?.x).toBe(0);
  await expect(page.locator(".ub-list")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Lifecycle notes/ }),
  ).toHaveCount(0);
});

/**
 * The archive confirmation is a surface, so it owes the
 * proof a dialog owes: opaque over the page. Only a browser can settle
 * it — `light-dark()` resolves in the engine, and an undefined custom property
 * (which is what `--popover` was here) computes to `transparent` rather than
 * failing anywhere jsdom could see.
 */
for (const scheme of ["light"] as const) {
  test(`the archive confirmation is opaque over the page — ${scheme}`, async ({
    browser,
  }) => {
    const page = await openAppearanceApp(browser, scheme);
    await page.getByRole("button", { name: "+ New page" }).click();
    await page.locator(".ub-title").fill("Lifecycle notes");
    await page.getByRole("button", { name: "Document actions" }).click();
    await page.getByRole("menuitem", { name: "Archive document" }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();

    // Fully opaque: any alpha below 1 is the page showing through, and
    // `rgba(0, 0, 0, 0)` is what an undefined custom property computes to.
    const background = await painted(page, "[data-slot=alert-dialog-content]", "background-color");
    expect(alphaOf(background), background).toBe(1);

    // Opaque paint is not enough on its own: the panel has to cover the page
    // rather than sit over a hole in itself, so nothing behind it is readable.
    // The overlay is the dimmed page; this asks what a point inside the panel
    // actually hits.
    expect(
      await page.evaluate(() => {
        const panel = document.querySelector("[data-slot=alert-dialog-content]");
        if (panel === null) throw new Error("no confirmation panel");
        const box = panel.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return panel.contains(hit);
      }),
    ).toBe(true);
  });
}

for (const scheme of ["light", "dark"] as const) {
  test(`collaborator overflow shares the document tag popover's surface — ${scheme} @webkit`, async ({ browser }, info) => {
    const touch = info.project.use.hasTouch === true;
    const page = await openApp(browser, "/", {
      upstream: true,
      contextOptions: { colorScheme: scheme, ...(touch ? devices["iPad (gen 7)"] : { viewport: { width: 1280, height: 900 } }) },
      readySelector: ".ub-docs",
    });
    const activate = async (control: Locator): Promise<void> => {
      if (touch) await control.tap();
      else await control.click();
    };
    if (touch) await activate(page.getByRole("button", { name: "Show document list", exact: true }));
    await activate(page.getByRole("button", { name: "+ New page" }));
    await expect(page.locator(".ub-editor .ub-paragraph")).toBeVisible();
    const surface = (control: Locator): Promise<string[]> => control.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.boxShadow, style.borderTopLeftRadius, style.borderTopRightRadius,
        style.borderBottomRightRadius, style.borderBottomLeftRadius, style.borderTopWidth,
        style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth];
    });
    await activate(page.getByRole("button", { name: /^Edit tags:/ }));
    const tags = page.locator(".ub-tag-picker-panel");
    await expect(tags).toBeVisible();
    const tagSurface = await surface(tags);
    expect(tagSurface[0]).not.toBe("none");
    expect(tagSurface.slice(5)).toEqual(["1px", "1px", "1px", "1px"]);
    await page.keyboard.press("Escape");

    const uuid = new URL(page.url()).pathname.split("/").filter(Boolean).at(-1);
    if (uuid === undefined) throw new Error("e2e: the document route has no uuid");
    const rootSecret = await importRootSecret(harness().authSecret);
    const peers: { provider: HocuspocusProvider; doc: Y.Doc }[] = [];
    try {
      for (const name of ["Ada", "Bert", "Cleo", "Dora"]) {
        const doc = new Y.Doc();
        const provider = new HocuspocusProvider({
          url: harness().hubUrl,
          name: `${harness().workspaceUuid}/${uuid}`,
          document: doc,
          token: async () => wrapToken(await mintToken(rootSecret, {
            typ: "room", sub: `human-${randomUUID()}`, workspace: harness().workspaceUuid,
            scope: "read-write", kid: null, lifetimeSeconds: MAX_TOKEN_LIFETIME_SECONDS,
          })),
        });
        peers.push({ provider, doc });
        await new Promise<void>((resolve) => provider.on("synced", resolve));
        provider.setAwarenessField("user", { name, color: "#0c853d" });
        provider.setAwarenessField("client", "web");
      }
      await expect(page.locator(".ub-peer-more")).toHaveText("+1");
      await activate(page.locator(".ub-peer-more"));
      const overflow = page.getByRole("dialog", { name: "More collaborators" });
      await expect(overflow).toBeVisible();
      expect(await surface(overflow)).toEqual(tagSurface);
      await page.keyboard.press("Escape");
      await expect(page.locator(".ub-peer-more")).toBeFocused();
    } finally {
      for (const { provider, doc } of peers) {
        provider.destroy();
        doc.destroy();
      }
    }
  });
}

for (const viewport of [720, 1280]) {
test(`the document collaborator cluster stays compact and jumps once without moving selection — ${viewport}px`, async ({
  browser,
}) => {
  const page = await openAppearanceApp(browser, "light");
  // The narrow drawer closes on creation, leaving the full-width document pane.
  await page.setViewportSize({ width: viewport, height: 640 });
  if (viewport < 1280) await page.getByRole("button", { name: "Show document list", exact: true }).click();
  await page.getByRole("button", { name: "+ New page" }).click();
  await page.locator(".ub-title").fill("Live collaborators");
  const firstBlock = page.locator(".ub-editor .ProseMirror > *").first();
  await firstBlock.click();
  await page.keyboard.type("start");
  const titleBefore = await page.locator(".ub-title").boundingBox();
  const editorBefore = await page.locator(".ub-editor").boundingBox();
  const status = page.locator(".ub-status");
  const rowBefore = (await status.boundingBox())?.height;

  const uuid = new URL(page.url()).pathname.split("/").filter(Boolean).at(-1);
  if (uuid === undefined) throw new Error("e2e: the document route has no uuid");
  const room = `${harness().workspaceUuid}/${uuid}`;
  const rootSecret = await importRootSecret(harness().authSecret);
  const providers: HocuspocusProvider[] = [];
  const documents: Y.Doc[] = [];

  const openPeer = async (
    name: string,
    kind: "agent" | "human",
    color: string,
  ): Promise<{ provider: HocuspocusProvider; doc: Y.Doc }> => {
    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({
      url: harness().hubUrl,
      name: room,
      document: doc,
      token: async () =>
        wrapToken(
          await mintToken(rootSecret, {
            typ: "room",
            sub: `${kind}-${randomUUID()}`,
            workspace: harness().workspaceUuid,
            scope: "read-write",
            kid: null,
            lifetimeSeconds: MAX_TOKEN_LIFETIME_SECONDS,
          }),
        ),
    });
    providers.push(provider);
    documents.push(doc);
    await new Promise<void>((resolve) => provider.on("synced", resolve));
    provider.setAwarenessField("user", { name, color });
    provider.setAwarenessField("client", kind === "agent" ? "agent" : "web");
    if (kind === "agent") provider.setAwarenessField("session", `agent-${randomUUID()}`);
    return { provider, doc };
  };

  const caretAt = (doc: Y.Doc, index: number): { anchor: unknown; head: unknown } => {
    const block = getBlocksFragment(doc).get(index);
    if (!(block instanceof Y.XmlElement) || !(block.firstChild instanceof Y.XmlText)) {
      throw new Error(`e2e: block ${index + 1} has no text`);
    }
    const anchor = Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(block.firstChild, 1),
    );
    return { anchor, head: anchor };
  };

  try {
    const ada = await openPeer("Ada", "agent", "#0c853d");
    for (let index = 1; index <= 28; index += 1) {
      appendBlock(ada.doc, {
        type: "paragraph",
        text: `collaboration block ${index}`,
      });
    }
    await expect(page.locator(".ub-editor .ProseMirror > *")).toHaveCount(29);

    const bert = await openPeer("Bert", "agent", "#0675c9");
    const cleo = await openPeer("Cleo", "agent", "#cb26b4");
    const dora = await openPeer("Dora", "agent", "#7b5ec7");
    const eli = await openPeer("Eli", "human", "#ac6008");
    for (const peer of [ada, bert, cleo, dora]) {
      peer.provider.setAwarenessField("cursor", caretAt(peer.doc, 28));
    }
    // Eli deliberately publishes no cursor: identity without a location is
    // still a useful presence fact and must not invent a jump.
    eli.provider.setAwarenessField("cursor", null);

    const visible = page.locator(".ub-peers > .ub-peer-control[data-peer-id]");
    const more = page.locator(".ub-peer-more");
    await expect(visible).toHaveCount(3);
    await expect(more).toHaveText("+2");
    await expect(more).toBeInViewport();
    // Four of the five peers are agents, so sorted client ids still guarantee
    // an agent before the last visible position: the overlap is real here.
    const visibleAgent = visible
      .filter({ has: page.locator(".ub-avatar-agent-badge") })
      .first();
    await expect(visibleAgent.locator(".ub-avatar-agent-badge")).toHaveText("🤖");
    const agentBadgePaint = await visibleAgent.evaluate((control) => {
        const badge = control.querySelector(".ub-avatar-agent-badge");
        if (!(badge instanceof HTMLElement)) return { owned: false };
        const box = badge.getBoundingClientRect();
        const top = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return {
          owned: top !== null && control.contains(top),
          top: top?.className ?? top?.nodeName ?? null,
          controlZ: getComputedStyle(control).zIndex,
        };
      });
    expect(agentBadgePaint.owned, JSON.stringify(agentBadgePaint)).toBe(true);
    const titleAfter = await page.locator(".ub-title").boundingBox();
    const editorAfter = await page.locator(".ub-editor").boundingBox();
    expect(titleAfter?.x).toBe(titleBefore?.x);
    expect(titleAfter?.y).toBe(titleBefore?.y);
    expect(titleAfter?.width).toBe(titleBefore?.width);
    expect(editorAfter?.x).toBe(editorBefore?.x);
    expect(editorAfter?.width).toBe(editorBefore?.width);
    // The row reserves its circle's height while it is empty, so the cap and
    // the overflow control beside it leave it exactly as tall. The
    // prose position that follows from it is proven at the transition that
    // would move it, in `collab.spec.ts`.
    expect((await status.boundingBox())?.height).toBe(rowBefore);

    const circles = await page.locator(".ub-peers > .ub-peer-control").evaluateAll((controls) =>
      controls.map((control) => {
        const avatar = control.querySelector<HTMLElement>(".ub-avatar");
        const box = control.getBoundingClientRect();
        const avatarBox = avatar?.getBoundingClientRect();
        const round = (element: Element, bounds: DOMRect): boolean => {
          const style = getComputedStyle(element);
          return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius].every((corner) => {
            const [horizontal = "0", vertical = horizontal] = corner.split(" ");
            const radius = (value: string, diameter: number) => value.endsWith("%")
              ? Number.parseFloat(value) * diameter / 100 : Number.parseFloat(value);
            return radius(horizontal, bounds.width) >= bounds.width / 2 && radius(vertical, bounds.height) >= bounds.height / 2;
          });
        };
        return {
          width: box.width,
          height: box.height,
          top: box.top,
          left: box.left,
          right: box.right,
          avatarWidth: avatarBox?.width,
          avatarHeight: avatarBox?.height,
          round: round(control, box) && (avatar === null || avatarBox === undefined || round(avatar, avatarBox)),
        };
      }),
    );
    const firstCircle = circles[0];
    if (firstCircle === undefined) throw new Error("e2e: no collaborator circles");
    for (const [index, circle] of circles.entries()) {
      expect(circle.width).toBeGreaterThanOrEqual(24);
      expect(circle.width).toBe(circle.height);
      expect(circle.width).toBe(firstCircle.width);
      expect(circle.top).toBe(firstCircle.top);
      expect(circle.round).toBe(true);
      if (circle.avatarWidth !== undefined) {
        expect(circle.avatarWidth).toBe(circle.width);
        expect(circle.avatarHeight).toBe(circle.height);
      }
      const previous = circles[index - 1];
      if (previous !== undefined) {
        const overlap = previous.right - circle.left;
        expect(overlap).toBeGreaterThan(0);
        expect(overlap).toBeLessThan(previous.width / 2);
      }
    }
    await visible.first().focus();
    await page.keyboard.press("ArrowRight");
    const tooltip = page.getByRole("tooltip");
    await expect(tooltip).toContainText(
      (await visible.first().getAttribute("aria-label"))?.split(" · ").slice(0, 2).join(" · ") ?? "",
    );
    await expect(page.locator('[data-slot="tooltip-content"]')).toBeVisible();
    await expectFocusIndicator(visible.first());

    const orderBefore = await visible.evaluateAll((controls) =>
      controls.map((control) => (control as HTMLElement).dataset.peerId),
    );
    dora.provider.setAwarenessField("user", { name: "Delta", color: "#e30c4e" });
    dora.provider.setAwarenessField("client", "web");
    dora.provider.setAwarenessField("cursor", caretAt(dora.doc, 0));
    await more.focus();
    await page.keyboard.press("Enter");
    const overflow = page.getByRole("dialog", { name: "More collaborators" });
    await expect(overflow).toBeVisible();
    const deltaPerson = page.getByRole("button", {
      name: /^Delta · person · .*editing block 1$/,
    }).or(overflow.locator('button[aria-description^="Delta · person ·"][aria-description$="editing block 1"]'));
    await expect(deltaPerson).toBeVisible();
    await expect(deltaPerson.locator(".ub-avatar-agent-badge")).toHaveCount(0);
    dora.provider.setAwarenessField("client", "agent");
    dora.provider.setAwarenessField("cursor", caretAt(dora.doc, 28));
    const deltaAgent = page.getByRole("button", {
      name: /^Delta · agent · .*editing block 29$/,
    }).or(overflow.locator('button[aria-description^="Delta · agent ·"][aria-description$="editing block 29"]'));
    await expect(deltaAgent).toBeVisible();
    await expect(deltaAgent.locator(".ub-avatar-agent-badge")).toHaveText("🤖");
    expect(await visible.evaluateAll((controls) =>
      controls.map((control) => (control as HTMLElement).dataset.peerId),
    )).toEqual(orderBefore);

    const deltaCursor = page.locator(".ProseMirror-yjs-cursor > div", {
      hasText: "Delta",
    });
    await expect(deltaCursor).toBeVisible();
    expect(await paintedIn(deltaAgent.locator(".ub-avatar"), "border-color")).toBe(
      await paintedIn(deltaCursor, "background-color"),
    );
    await page.keyboard.press("Escape");
    await more.click();
    await expect(overflow).toBeVisible();
    await page.locator(".ub-title").click();
    await expect(overflow).toHaveCount(0);
    await expect(page.locator(".ub-title")).toBeFocused();
    const pane = page.locator(".ub-pane");
    const waitForPaneScrollToSettle = async (): Promise<void> => {
      let previousScrollTop: number | null = null;
      let stableScrollReads = 0;
      await expect
        .poll(async () => {
          const scrollTop = await pane.evaluate((element) => element.scrollTop);
          stableScrollReads = scrollTop === previousScrollTop ? stableScrollReads + 1 : 0;
          previousScrollTop = scrollTop;
          return stableScrollReads;
        }, { intervals: [100, 100, 100, 100, 100, 100], timeout: 2_000 })
        .toBeGreaterThanOrEqual(5);
    };
    // The title's native focus scroll can outlive the focus transfer. Let the
    // pane settle before resetting it for the independent presence checks.
    await waitForPaneScrollToSettle();

    await placeCaretIn(firstBlock, { edge: "start" });
    for (let offset = 0; offset < "start".length; offset += 1) await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(() => editor(page).evaluate(element => {
      const root = element as HTMLElement & { editor: Editor };
      const selection = window.getSelection();
      const view = root.editor.view;
      return selection !== null && selection.anchorNode !== null && selection.focusNode !== null &&
        root.contains(selection.anchorNode) && root.contains(selection.focusNode) && selection.toString() === "start" &&
        view.state.selection.anchor === view.posAtDOM(selection.anchorNode, selection.anchorOffset) &&
        view.state.selection.head === view.posAtDOM(selection.focusNode, selection.focusOffset);
    }), { message: "The reader's native range has reached the editor before jumping to a collaborator" }).toBe(true);
    await page.evaluate(() => {
      const original = Element.prototype.scrollIntoView;
      (window as unknown as { peerScrollCalls: number }).peerScrollCalls = 0;
      Element.prototype.scrollIntoView = function scrollIntoView(options) {
        if (this.closest(".ub-editor") !== null) {
          (window as unknown as { peerScrollCalls: number }).peerScrollCalls += 1;
        }
        original.call(this, options);
      };
    });
    await pane.evaluate((element) => {
      element.scrollTop = 0;
    });

    const visibleJump = page.locator(
      '.ub-peers > .ub-peer-control[aria-label*="editing block 29"]',
    ).first();
    await visibleJump.click();
    await expect.poll(() => pane.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("start");
    expect(
      await page.evaluate(
        () => (window as unknown as { peerScrollCalls: number }).peerScrollCalls,
      ),
    ).toBe(1);
    await waitForPaneScrollToSettle();

    await pane.evaluate((element) => {
      element.scrollTop = 0;
    });
    await more.focus();
    await page.keyboard.press("Enter");
    // Keyboard activation in the overflow reaches the same current stable
    // block once and leaves the local range untouched.
    const jumpRow = page.locator(
      '.ub-peer-overflow-row[aria-description*="editing block 29"]',
    ).first();
    await expect(jumpRow).toBeVisible();
    await jumpRow.focus();
    await expectFocusIndicator(jumpRow);
    await page.keyboard.press("Enter");
    await expect.poll(() => pane.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("start");
    expect(
      await page.evaluate(
        () => (window as unknown as { peerScrollCalls: number }).peerScrollCalls,
      ),
    ).toBe(2);
    await expect(more).toBeFocused();
    await waitForPaneScrollToSettle();

    await pane.evaluate((element) => {
      element.scrollTop = 0;
    });
    await more.click();
    const noLocation = page.getByRole("button", { name: "Eli · person" })
      .or(overflow.getByRole("button", { name: "Eli person", exact: true }));
    await expect(noLocation).toBeVisible();
    await noLocation.click();
    await waitForPaneScrollToSettle();
    expect(await pane.evaluate((element) => element.scrollTop)).toBe(0);
    expect(
      await page.evaluate(
        () => (window as unknown as { peerScrollCalls: number }).peerScrollCalls,
      ),
    ).toBe(2);

    eli.provider.destroy();
    await expect(more).toHaveText("+1");
  } finally {
    for (const provider of providers) provider.destroy();
    for (const doc of documents) doc.destroy();
  }
});
}

/** One colour a surface paints, and the ground it lands on. */
type Reading = {
  where: string;
  kind: "stroke";
  colour: string;
  ground: string;
};

type GroundLayer = { colour: string; image: string; body: boolean };

/** Resolve raw ancestor paint in Node, through the shared colour module. */
function groundsFromLayers(layers: GroundLayer[]): string[] {
  const fills: string[] = [];
  const over = (ground: string): string => fills.toReversed().reduce(
    (under, fill) => composite(fill, under), ground,
  );
  for (const layer of layers) {
    if (layer.image !== "none") {
      if (!layer.body) throw new Error("cannot establish the ground through a painted image");
      return pageGrounds(layer.image, layer.colour).map(over);
    }
    const alpha = alphaOf(layer.colour);
    if (alpha === 1) return [over(layer.colour)];
    if (alpha > 0) fills.push(layer.colour);
  }
  throw new Error("nothing opaque under this surface");
}

/** Read visible strokes under a surface, excluding disabled controls. */
async function surface(page: Page, root: string): Promise<Reading[]> {
  const raw = await page.evaluate((selector) => {
    const start = document.querySelector(selector);
    if (start === null) throw new Error(`no surface for ${selector}`);
    const layers = (element: Element | null): GroundLayer[] => {
      const result: GroundLayer[] = [];
      for (let node = element; node !== null; node = node.parentElement) {
        const style = getComputedStyle(node);
        result.push({ colour: style.backgroundColor, image: style.backgroundImage, body: node === document.body });
      }
      return result;
    };
    const readings: Array<Omit<Reading, "ground"> & { layers: GroundLayer[] }> = [];
    for (const element of [start, ...start.querySelectorAll("*")]) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) continue;
      if (element.closest("[data-disabled], [aria-disabled='true'], :disabled") !== null) continue;
      const style = getComputedStyle(element);
      const where = `${selector} ${element.tagName.toLowerCase()}${element.getAttribute("class") === null ? "" : `.${element.getAttribute("class")?.trim().split(/\s+/).join(".")}`}`;
      for (const side of ["top", "right", "bottom", "left"] as const) {
        if (Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0) {
          readings.push({ where: `${where} border-${side}`, kind: "stroke", colour: style.getPropertyValue(`border-${side}-color`), layers: layers(element) });
        }
      }
      // The browser's automatic ring carries its own meaning; author outlines
      // are measured against the ground outside the element.
      if (Number.parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== "none" && style.outlineStyle !== "auto") {
        readings.push({ where: `${where} outline`, kind: "stroke", colour: style.outlineColor, layers: layers(element.parentElement) });
      }
      if (Math.min(box.width, box.height) <= 2 && Math.max(box.width, box.height) > 2) {
        readings.push({ where: `${where} fill`, kind: "stroke", colour: style.backgroundColor, layers: layers(element.parentElement) });
      }
    }
    return readings;
  }, root);
  return raw.flatMap(({ layers, ...reading }) => {
    if (reading.kind === "stroke" && alphaOf(reading.colour) === 0) return [];
    return groundsFromLayers(layers).map((ground) => ({ ...reading, ground }));
  });
}

const accentChroma = 0.05;

/** Resolve ancestor paint, including every stop of the page gradient. */
async function groundsUnder(_page: Page, locator: Locator): Promise<string[]> {
  const layers = await locator.evaluate((element) => {
    const result: GroundLayer[] = [];
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      const style = getComputedStyle(node);
      result.push({ colour: style.backgroundColor, image: style.backgroundImage, body: node === document.body });
    }
    return result;
  });
  return groundsFromLayers(layers);
}

test("the document title uses the bundled Fraunces while prose keeps its own face", async ({
  browser,
}) => {
  const page = await openAppearanceApp(browser, "light");
  await page.getByRole("button", { name: "+ New page" }).click();
  await expect(page.locator(".ub-editor .ub-paragraph")).toBeVisible();

  // A title that reaches into all three vendored cuts proves more than a
  // declared stack: the engine only
  // fetches a face whose characters it has to paint, so three `loaded` faces
  // is three files it found and used. Polish and Turkish are the latin-ext
  // cut, Vietnamese the third, and the rest of the line the first — a title
  // this face could not cover would be quietly half Georgia.
  await page.locator(".ub-title").fill("Łódź, Ağrı, Việt — a title");
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.fonts]
          .filter((face) => face.family === "Fraunces")
          .map((face) => face.status),
      ),
    )
    .toEqual(["loaded", "loaded", "loaded"]);

  const applied = await page.locator(".ub-title").evaluate((title) => {
    const firstFamily = getComputedStyle(title).fontFamily.split(",")[0]?.trim().replace(/^["']|["']$/g, "");
    const bundled = [...document.fonts].filter((face) => face.family === "Fraunces");
    return { firstFamily, bundledFamily: bundled[0]?.family };
  });
  expect(applied.firstFamily).toBe(applied.bundledFamily);

  // Title-only: prose and sidebar share their own face.
  const prose = await painted(page, ".ub-editor .ub-paragraph", "font-family");
  expect(prose).toBe(await painted(page, ".ub-list", "font-family"));
  expect(prose.split(",").map((family) => family.trim().replace(/^["']|["']$/g, ""))).not.toContain(applied.bundledFamily);

  // The title remains as wide as the editor, regardless of its type size.
  expect(await width(page, ".ub-title")).toBe(await width(page, ".ub-editor"));

  // No font file or Google Fonts stylesheet comes from outside the app.
  // Fraunces itself must be fetched.
  const fetched = await page.evaluate(() => {
    const resources = performance
      .getEntriesByType("resource")
      .map((entry) => entry.name);
    const fonts = resources.filter((url) => /\.(woff2?|otf|ttf)(\?|$)/i.test(url));
    return {
      googleStylesheets: resources.filter(
        (url) => new URL(url).hostname === "fonts.googleapis.com",
      ),
      offOrigin: fonts.filter((url) => new URL(url).origin !== location.origin),
      fraunces: fonts.filter((url) => /fraunces/i.test(url)).length,
    };
  });
  expect(fetched.googleStylesheets).toEqual([]);
  expect(fetched.offOrigin).toEqual([]);
  expect(fetched.fraunces).toBeGreaterThan(0);
});

for (const scheme of ["light"] as const) {
  test(`chrome uses Geist for readings and controls, reserving mono for copyable text — ${scheme} @webkit`, async ({ browser }, info) => {
    const hasTouch = info.project.name === "webkit-ipad";
    const viewport = { width: hasTouch ? 810 : 1280, height: 1080 };
    const page = await openAppearanceApp(browser, scheme, "", hasTouch, {
      viewport: { width: 1280, height: 1080 }, isMobile: hasTouch,
    });
    const uuid = await createDoc(page, `Typography ${scheme}`);
    const uiFace = await painted(page, ".ub-list", "font-family");
    expect(uiFace).toMatch(/^['"]?Geist['"]?,/);
    const monoFace = await painted(page, ".ub-doc-id", "font-family");
    expect(monoFace).toContain("Geist Mono");
    const ui = async (locator: Locator): Promise<void> => {
      await expect(locator).toHaveCSS("font-family", uiFace);
    };
    const mono = async (locator: Locator): Promise<void> => {
      await expect(locator).toHaveCSS("font-family", monoFace);
    };
    await ui(page.getByRole("button", { name: "+ New page", exact: true }));
    await page.setViewportSize(viewport);
    await expect(page.locator(".ub-last-updated time")).toBeVisible();
    for (const selector of [".ub-status", ".ub-status-word", ".ub-last-updated time", ".ub-doc-rev"]) {
      for (const element of await page.locator(selector).all()) await ui(element);
    }
    await expect(page.locator(".ub-doc-meta")).not.toContainText(uuid);
    for (const id of await page.locator(".ub-doc-id").all()) await mono(id);
    const revision = page.locator(".ub-doc-rev .ub-doc-id");
    await expect(revision).toHaveText(/^[0-9a-f]{8}$/);
    await page.evaluate(() => document.fonts.ready);
    const revisionWidths = await revision.evaluate((element) => {
      const original = element.textContent;
      const width = element.getBoundingClientRect().width;
      element.textContent = "········";
      const placeholder = element.getBoundingClientRect().width;
      element.textContent = original;
      const style = getComputedStyle(element);
      const canvas = document.createElement("canvas").getContext("2d");
      if (canvas === null) throw new Error("no canvas for font measurement");
      canvas.font = `${style.fontSize} ${style.fontFamily}`;
      return { width, placeholder, monoZeroEm: canvas.measureText("0").width / Number.parseFloat(style.fontSize) };
    });
    expect(revisionWidths.placeholder).toBeCloseTo(revisionWidths.width, 2);
    await info.attach("typography", { body: JSON.stringify(revisionWidths), contentType: "application/json" });
    for (const width of [767, 744]) {
      await page.setViewportSize({ width, height: viewport.height });
      await expect(page.locator(".ub-doc-rev")).toBeHidden();
      await expect(page.locator(".ub-last-updated")).toBeVisible();
    }
    await page.setViewportSize(viewport);
    await page.locator(".ub-status-sync").click();
    const sync = page.getByRole("dialog", { name: "Sync details" });
    await expect(sync).toBeVisible();
    for (const fact of await sync.locator(".ub-sync-fact").all()) {
      const identifier = ["Hub", "Room"].includes(await fact.locator("dt").textContent() ?? "");
      await (identifier ? mono : ui)(fact.locator("dd"));
    }
    await page.keyboard.press("Escape");

    if (!(await page.getByTestId("account-menu").isVisible())) {
      await page.getByRole("button", { name: "Show document list", exact: true }).click();
    }
    await page.getByTestId("account-menu").click();
    await page.getByRole("menuitem", { name: "Preferences", exact: true }).click();
    await ui(page.getByText("Saved in this browser only.", { exact: true }));
    await page.goBack();
    await placeCaret(page);
    await page.keyboard.type("/");
    const caret = page.getByRole("listbox", { name: "Block types" });
    await expect(caret).toBeVisible();
    for (const label of await caret.locator('p[role="presentation"], [role="option"] > span:last-child').all()) {
      await ui(label);
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("Backspace");

    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({
      url: harness().hubUrl, name: roomForDoc(harness().workspaceUuid, uuid), document: doc,
      token: async () => wrapToken(await mintToken(await importRootSecret(harness().authSecret), {
        typ: "room", sub: randomUUID(), workspace: harness().workspaceUuid,
        scope: "read-write", kid: null, lifetimeSeconds: MAX_TOKEN_LIFETIME_SECONDS,
      })),
    });
    try {
      await new Promise<void>((resolve) => provider.on("synced", resolve));
      appendBlock(doc, { type: "code", text: "const answer = 42;" });
      appendBlock(doc, { type: "chart", text: JSON.stringify({ version: 1, type: "table", collection: "missing", columns: [{ field: "value" }] }) });
      await expect(page.locator(".ub-code")).toBeVisible();
      await mono(page.locator(".ub-code > code"));
      await mono(page.locator(".ub-chart-source"));
      await ui(page.locator(".ub-chart-footer .ub-chart-open"));
      await ui(page.locator(".ub-chart-footer .ub-copy"));
    } finally {
      provider.destroy();
      doc.destroy();
    }

    await page.goto(new URL(`/${harness().workspace}/settings`, page.url()).href);
    await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Connection details", exact: true }).click();
    for (const fact of await page.locator("[data-settings-facts] > div").all()) {
      const label = await fact.locator("dt").textContent() ?? "";
      const value = fact.locator("dd");
      if (label === "Workspace ID") {
        await mono(value.locator("span > span"));
        await ui(value.getByRole("button", { name: "Copy workspace ID" }));
      } else await (label === "Address segment" ? mono : ui)(value);
      if (["Documents", "Tags", "Last edited", "MCP connections"].includes(label)) {
        await expect(fact.locator("dd")).toHaveCSS("font-variant-numeric", "tabular-nums");
      }
    }
  });
}

/**
 * The document header controls' targets.
 *
 * The control's own pointer-sized box must take clicks at rest and after scrolling.
 * An overhanging target could steal taps from `.ub-title` below or borrow
 * `.ub-pane` padding above that scrolls away while the control stays visible.
 * Only browser layout can prove the full target at both offsets.
 */
async function exerciseDocumentActions(browser: Browser, scheme: "light" | "dark", info: TestInfo): Promise<void> {
  const touch = info.project.name === "webkit-ipad";
  const page = await openApp(browser, `/${harness().workspace}/settings/tags`, {
    upstream: true,
    contextOptions: {
      colorScheme: scheme, reducedMotion: "reduce",
      ...(touch ? devices["iPad (gen 7)"]
        : { hasTouch: false, isMobile: false, viewport: { width: 1280, height: 620 } }),
    },
    readySelector: "[data-settings-page]",
  });
  expect(await page.evaluate(() => matchMedia("(any-pointer: coarse)").matches)).toBe(touch);
  const floor = touch ? 44 : 24;
  await expect(page.locator("[data-tag-list] tbody tr")).toHaveCount(EXAMPLE_TAGS.length);
  await page.goto(new URL(`/${harness().workspace}`, page.url()).href);
  await expect(page.locator(".ub-docs")).toBeVisible();
  const showSidebar = page.getByRole("button", { name: "Show document list", exact: true });
  if (await showSidebar.isVisible()) await showSidebar.click();
  await page.getByRole("button", { name: "+ New page" }).click();
  await expect(page.locator(".ub-editor .ub-paragraph")).toBeVisible();

  // Enough prose to scroll: a clipped target cannot be exposed in a short page.
  await placeCaret(page);
  await page.keyboard.type("a line of prose\n".repeat(24));
  await page.evaluate(() => document.fonts.ready);

  const editTags = page.getByRole("button", { name: /^Edit tags:/ });
  // The modal menu hides background controls from the accessibility tree;
  // their rendered boxes still anchor the open-menu geometry checks.
  const actions = page.locator('.ub-document-actions button[aria-label="Document actions"]');
  const copy = page.locator(".ub-copy-link-icon");
  const face = actions.locator(".ub-actions-face");
  await expect(actions).toHaveAccessibleName("Document actions");
  await expect(actions).toHaveAttribute("title", "Document actions");
  await expect(copy).toHaveAttribute("title", "Copy link");
  await expect(copy.locator("svg")).toHaveAttribute("aria-hidden", "true");

  /**
   * The live target, hit-tested rather than computed. Reading the rule's own
   * offsets back out only re-states what the stylesheet says, and the
   * arithmetic that turns them into a rectangle is wrong for any other way of
   * writing the same target — a wrong number there would look like a passing
   * measurement. `contains` answers what matters: does this control take the
   * click?
   */
  const probe = (
    toClipEdge: boolean,
    control: Locator,
  ): Promise<{
    liveHeight: number;
    liveWidth: number;
    takesTheRevision: boolean;
    takesTheTitle: boolean;
    takesOtherControl: boolean;
    scrolled: number;
  }> =>
    control.evaluate((control, flush) => {
      const revision = document.querySelector(".ub-doc-rev");
      const title = document.querySelector(".ub-title");
      const pane = document.querySelector(".ub-pane");
      if (control === null || revision === null || title === null || pane === null) {
        throw new Error("e2e: no document identity line");
      }
      if (flush) {
        // The last offset at which all of the control is still on screen: its
        // top edge resting on the pane's clip edge. A target spent in the
        // padding above the row is entirely gone here, while the control a
        // reader is aiming at has not moved a pixel.
        pane.scrollTop += Math.floor(
          control.getBoundingClientRect().top - pane.getBoundingClientRect().top,
        );
      }
      const box = control.getBoundingClientRect();
      const x = Math.round(box.x + box.width / 2);
      const y = Math.round(box.y + box.height / 2);
      const answers = (px: number, py: number): boolean =>
        control.contains(document.elementFromPoint(px, py));
      // Swept outward from the centre, the one point inside the target however
      // the target is drawn.
      let top = y;
      let bottom = y;
      let left = x;
      let right = x;
      while (answers(x, top - 1)) top -= 1;
      while (answers(x, bottom + 1)) bottom += 1;
      while (answers(left - 1, y)) left -= 1;
      while (answers(right + 1, y)) right += 1;
      const revisionBox = revision.getBoundingClientRect();
      return {
        liveHeight: bottom - top + 1,
        liveWidth: right - left + 1,
        takesTheRevision: answers(
          Math.round(revisionBox.x + revisionBox.width / 2),
          Math.round(revisionBox.y + revisionBox.height / 2),
        ),
        takesTheTitle: answers(x, title.getBoundingClientRect().top + 1),
        takesOtherControl: [...document.querySelectorAll('button[aria-label="Copy link"], button[aria-label="Document actions"]')].some((other) => {
          if (other === control) return false;
          const otherBox = other.getBoundingClientRect();
          return answers(otherBox.x + otherBox.width / 2, otherBox.y + otherBox.height / 2);
        }),
        scrolled: pane.scrollTop,
      };
    }, toClipEdge);

  const expectCompactPaint = async (): Promise<void> => {
    const geometry = await actions.evaluate((control) => {
      const row = control.closest(".ub-doc-meta");
      const face = control.querySelector(".ub-actions-face");
      const svg = control.querySelector("svg");
      const dots = svg?.querySelector("g");
      if (row === null || face === null || !(svg instanceof SVGSVGElement) ||
        !(dots instanceof SVGGraphicsElement)) throw new Error("e2e: incomplete document actions icon");
      const matrix = dots.getScreenCTM();
      if (matrix === null) throw new Error("e2e: document actions icon has no screen transform");
      const ink = dots.getBBox();
      const inkRight = Math.max(...[
        new DOMPoint(ink.x, ink.y), new DOMPoint(ink.x + ink.width, ink.y),
        new DOMPoint(ink.x, ink.y + ink.height), new DOMPoint(ink.x + ink.width, ink.y + ink.height),
      ].map((point) => point.matrixTransform(matrix).x));
      const box = control.getBoundingClientRect();
      const rowBox = row.getBoundingClientRect();
      const faceBox = face.getBoundingClientRect();
      const iconBox = svg.getBoundingClientRect();
      const revision = document.querySelector(".ub-doc-rev")?.getBoundingClientRect();
      return {
        faceWidth: faceBox.width, faceHeight: faceBox.height,
        iconWidth: iconBox.width, iconHeight: iconBox.height,
        faceInset: box.right - faceBox.right,
        triggerInset: rowBox.right - box.right,
        dotsInset: rowBox.right - inkRight,
        revisionInset: revision !== undefined && revision.width > 0 ? rowBox.right - revision.right : null,
      };
    });
    expect(geometry.iconWidth).toBe(16);
    expect(geometry.iconHeight).toBe(16);
    expect(geometry.faceWidth).toBeLessThanOrEqual(28);
    expect(geometry.faceHeight).toBeLessThanOrEqual(28);
    expect(geometry.faceInset).toBeCloseTo(0, 1);
    expect(geometry.triggerInset).toBeCloseTo(0, 1);
    expect(geometry.triggerInset).toBeGreaterThanOrEqual(0);
    expect(geometry.dotsInset).toBeGreaterThanOrEqual(0);
    expect(geometry.dotsInset).toBeLessThanOrEqual(6);
    if (geometry.revisionInset !== null) expect(geometry.revisionInset).toBeCloseTo(0, 1);
    expect(alphaOf(await paintedIn(actions, "background-color"))).toBe(0);
    expect(Number.parseFloat(await paintedIn(actions, "border-top-width"))).toBe(0);
    const copyGeometry = await copy.evaluate((control) => {
      const face = control.querySelector(".ub-actions-face");
      const svg = control.querySelector("svg");
      const actions = control.parentElement?.querySelector(".ub-document-actions");
      if (face === null || svg === null || actions == null) throw new Error("e2e: incomplete copy link control");
      const box = control.getBoundingClientRect();
      const faceBox = face.getBoundingClientRect();
      const svgBox = svg.getBoundingClientRect();
      const actionBox = actions.getBoundingClientRect();
      return {
        faceWidth: faceBox.width, faceHeight: faceBox.height,
        iconWidth: svgBox.width, iconHeight: svgBox.height,
        gap: actionBox.left - box.right,
        sameRow: box.top === actionBox.top && box.height === actionBox.height,
      };
    });
    expect(copyGeometry.faceWidth).toBe(geometry.faceWidth);
    expect(copyGeometry.faceHeight).toBe(geometry.faceHeight);
    expect(copyGeometry.iconWidth).toBe(16);
    expect(copyGeometry.iconHeight).toBe(16);
    expect(copyGeometry.gap).toBeGreaterThanOrEqual(0);
    expect(copyGeometry.gap).toBeLessThanOrEqual(8);
    expect(copyGeometry.sameRow).toBe(true);
    expect(alphaOf(await paintedIn(copy, "background-color"))).toBe(0);
    expect(Number.parseFloat(await paintedIn(copy, "border-top-width"))).toBe(0);
  };

  const attachHeader = async (state: string): Promise<void> => {
    const row = await page.locator(".ub-doc-meta").boundingBox();
    if (row === null) throw new Error("e2e: no document header for screenshot");
    const name = `document-actions-${scheme}-${touch ? "touch" : "fine"}-${state}`;
    const path = info.outputPath(`${name}.png`);
    await page.screenshot({ path, clip: { x: row.x, y: row.y, width: row.width, height: Math.min(240, 620 - row.y) } });
    await info.attach(name, { path, contentType: "image/png" });
  };

  // The target and alignment hold with no tags and with tags that push the row.
  for (const tagged of [false, true]) {
    if (tagged) {
      await page.evaluate(() => { document.querySelector(".ub-pane")?.scrollTo(0, 0); });
      await editTags.click();
      for (const { name: tag } of EXAMPLE_TAGS) {
        await page.getByRole("option", { name: tag, exact: true }).click();
      }
      await editTags.click();
    }
    // The target holds in one docked and one narrow layout.
    for (const width of [1280, 768, 744]) {
      await page.setViewportSize({ width, height: 620 });
      // Typing left the pane scrolled to the caret; the first reading is of the
      // header at rest.
      await page.evaluate(() => {
        const pane = document.querySelector(".ub-pane");
        if (pane !== null) pane.scrollTop = 0;
      });

      for (const control of [copy, actions]) {
        const selector = await control.getAttribute("aria-label") ?? "header action";
        const rest = await probe(false, control);
        expect(rest.liveHeight, selector).toBeGreaterThanOrEqual(floor);
        expect(rest.liveWidth, selector).toBeGreaterThanOrEqual(floor);
        expect(rest.takesTheRevision, selector).toBe(false);
        expect(rest.takesTheTitle, selector).toBe(false);
        expect(rest.takesOtherControl, selector).toBe(false);
      }
      const titleBefore = await page.locator(".ub-title").boundingBox();
      if (!tagged && !touch) expect((await page.locator(".ub-doc-meta").boundingBox())?.height).toBe(44);
      await expectCompactPaint();
      if (!tagged && width === 1280) await attachHeader("rest");
      if (!touch) {
        await actions.hover();
        await expectCompactPaint();
      }
      if (touch) await actions.tap();
      else await actions.click();
      await expect(actions).toHaveAttribute("data-state", "open");
      const menu = await page.getByRole("menu").boundingBox();
      const anchor = await actions.boundingBox();
      if (menu === null || anchor === null) throw new Error("e2e: no document actions menu placement");
      expect(menu.x + menu.width).toBeCloseTo(anchor.x + anchor.width, 1);
      expect(menu.y).toBeGreaterThanOrEqual(anchor.y + anchor.height);
      await expectCompactPaint();
      expect(alphaOf(await paintedIn(face, "background-color"))).toBeGreaterThan(0);
      if (!tagged && width === 1280) await attachHeader("open");
      await page.keyboard.press("Escape");
      await expect(actions).toBeFocused();
      if (!tagged && width === 1280) {
        await clipboardMode(page, "modern");
        if (touch) await copy.tap();
        else await copy.click();
        await expect(copyNotice(page, "Link copied")).toBeVisible();
        await expect(page.getByRole("menu")).toHaveCount(0);
        for (const key of ["Enter", "Space"] as const) {
          await page.keyboard.press("Tab");
          await copy.focus();
          await expectFocusIndicator(copy);
          await activateCopy(page, copy, key);
          await expect(copyNotice(page, "Link copied")).toBeVisible();
          await expect(copy).toBeFocused();
          await expect(page.getByRole("menu")).toHaveCount(0);
        }
        expect(await copiedTexts(page)).toEqual([page.url(), page.url(), page.url()]);
        for (const key of ["Enter", "Space"]) {
          await page.keyboard.press("Tab");
          await actions.focus();
          await expectFocusIndicator(actions);
          await actions.press(key);
          await expect(page.getByRole("menu")).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(actions).toBeFocused();
        }
      }
      expect(await page.locator(".ub-title").boundingBox()).toEqual(titleBefore);

      // Then again with the header scrolled up against the clip edge. A
      // measurement taken where the pane could not scroll proves nothing, so the
      // offset it reached is asserted too.
      for (const control of [copy, actions]) {
        const selector = await control.getAttribute("aria-label") ?? "header action";
        const scrolled = await probe(true, control);
        expect(scrolled.scrolled, selector).toBeGreaterThan(0);
        expect(scrolled.liveHeight, selector).toBeGreaterThanOrEqual(floor);
        expect(scrolled.liveWidth, selector).toBeGreaterThanOrEqual(floor);
        expect(scrolled.takesTheRevision, selector).toBe(false);
        expect(scrolled.takesTheTitle, selector).toBe(false);
        expect(scrolled.takesOtherControl, selector).toBe(false);
      }
    }
  }
}

for (const scheme of ["light", "dark"] as const) {
  test(`document header controls keep compact paint and pointer targets at rest and after scrolling — ${scheme}`, { tag: "@webkit" }, async ({
    browser,
  }, info) => {
    await exerciseDocumentActions(browser, scheme, info);
  });
}

function copyNotice(page: Page, message: string): Locator {
  return page.locator("[data-sonner-toast]:not([data-removed=true])").filter({
    has: page.getByText(message, { exact: true }),
  });
}

/** Publish through the control before inspecting its feedback. */
async function activateCopy(page: Page, control: Locator, key?: "Enter" | "Space"): Promise<void> {
  if (key !== undefined) await control.press(key);
  else await control.click();
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(1);
}

type ClipboardMode = "modern" | "missing" | "refused" | "failed";

/** Observe copied text at the browser APIs; the product keeps its real helper. */
async function clipboardMode(page: Page, mode: ClipboardMode): Promise<void> {
  await page.evaluate((mode) => {
    const writes: string[] = [];
    (window as unknown as { copiedTexts: string[] }).copiedTexts = writes;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: mode === "missing" ? undefined : {
        writeText: async (text: string) => {
          if (mode !== "modern") throw new Error("clipboard refused");
          writes.push(text);
        },
      },
    });
    document.execCommand = (command: string): boolean => {
      if (command !== "copy" || mode === "failed") return false;
      const selected = document.activeElement;
      if (!(selected instanceof HTMLTextAreaElement)) throw new Error("no fallback selection");
      writes.push(selected.value);
      return true;
    };
  }, mode);
}

function copiedTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { copiedTexts: string[] }).copiedTexts);
}

/** Both the native range and ProseMirror selection survive a source-copy click. */
function editorSelection(page: Page) {
  return editor(page).evaluate((element) => {
    const mounted = element as HTMLElement & { editor: { state: { selection: { from: number; to: number } } } };
    const selection = document.getSelection();
    return {
      focused: document.activeElement === element,
      from: mounted.editor.state.selection.from,
      to: mounted.editor.state.selection.to,
      anchor: selection?.anchorNode?.textContent,
      anchorOffset: selection?.anchorOffset,
      focus: selection?.focusNode?.textContent,
      focusOffset: selection?.focusOffset,
      text: selection?.toString(),
    };
  });
}

for (const scheme of ["light"] as const) {
  test(`copy consumers publish shared notices and preserve source selection — ${scheme} @webkit`, async ({ browser }) => {
    const page = await openAppearanceApp(browser, scheme, "", false, {
      viewport: { width: 1400, height: 1000 }, isMobile: false,
    });
    await page.setViewportSize({ width: 1400, height: 1000 });
    const uuid = await createDoc(page, `Copy notices ${scheme}`);
    const doc = new Y.Doc();
    const secret = await importRootSecret(harness().authSecret);
    const provider = new HocuspocusProvider({
      url: harness().hubUrl, name: roomForDoc(harness().workspaceUuid, uuid), document: doc,
      token: async () => wrapToken(await mintToken(secret, {
        typ: "room", sub: randomUUID(), workspace: harness().workspaceUuid,
        scope: "read-write", kid: null, lifetimeSeconds: MAX_TOKEN_LIFETIME_SECONDS,
      })),
    });
    try {
      await new Promise<void>((resolve) => provider.on("synced", resolve));
      const sources = [
        [".ub-code", "code", "const answer = 42;\nanswer;"],
        [".ub-terminal", "terminal", "$ ub init\nworkspace ready"],
        [".ub-chart[data-view=line]", "chart", JSON.stringify({ version: 1, type: "line", collection: "missing", x: { field: "day", type: "date" }, y: [{ field: "value" }] })],
        [".ub-chart[data-view=table]", "chart", JSON.stringify({ version: 1, type: "table", collection: "missing", columns: [{ field: "value" }] })],
      ] as const;
      for (const [, type, text] of sources) appendBlock(doc, { type, text });
      await expect(page.locator(".ub-copy")).toHaveCount(4);
      await clipboardMode(page, "modern");
      const link = page.getByRole("button", { name: "Copy link", exact: true });
      const canonicalUrl = new URL(`/${harness().workspace}/${uuid}`, page.url()).href;
      await expect(link).toHaveAccessibleName("Copy link");
      await expect(link).toHaveAttribute("title", "Copy link");
      await activateCopy(page, link);
      await expect(copyNotice(page, "Link copied")).toHaveAttribute("data-type", "success");
      await activateCopy(page, link, "Enter");
      await expect(copyNotice(page, "Link copied")).toHaveAttribute("data-type", "success");
      expect(await copiedTexts(page)).toEqual([canonicalUrl, canonicalUrl]);
      for (const mode of ["missing", "refused", "failed"] as const) {
        await clipboardMode(page, mode);
        await activateCopy(page, link);
        const message = mode === "failed" ? "Couldn't copy the link. Select it in the address bar instead." : "Link copied";
        await expect(copyNotice(page, message)).toHaveAttribute("data-type", mode === "failed" ? "error" : "success");
        expect(await copiedTexts(page)).toEqual(mode === "failed" ? [] : [canonicalUrl]);
        await expect(page.getByRole("menu")).toHaveCount(0);
      }
      await clipboardMode(page, "modern");

      // A showing notice leaves Document actions usable.
      const codeCopy = page.locator(".ub-code .ub-copy");
      const actions = page.getByRole("button", { name: "Document actions" });
      await activateCopy(page, codeCopy);
      await actions.click();
      await expect(page.getByRole("menuitem", { name: "Pin to sidebar" })).toBeVisible();
      await expect(copyNotice(page, "Source copied")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(actions).toBeFocused();

      await placeCaret(page);
      await page.keyboard.insertText("Keep caret selection");
      for (let step = 0; step < 4; step += 1) await page.keyboard.press("Shift+ArrowLeft");
      await expect.poll(async () => {
        const selection = await editorSelection(page);
        return selection.to - selection.from;
      }).toBe(4);
      const selected = await editorSelection(page);
      expect(selected.focused).toBe(true);
      expect(selected.from).not.toBe(selected.to);
      for (const [selector, , text] of sources) {
        const copyLabel = "Copy";
        const copy = page.locator(selector).getByRole("button", { name: copyLabel, exact: true });
        await activateCopy(page, copy);
        await expect(copyNotice(page, "Source copied")).toHaveAttribute("data-type", "success");
        await expect(copy).toHaveText(copyLabel);
        expect((await copiedTexts(page)).at(-1)).toBe(text);
        expect(await editorSelection(page)).toEqual(selected);
        await expect(page.locator("[data-sonner-toast]:not([data-removed=true])")).toHaveCount(1);
      }
      await activateCopy(page, codeCopy);
      await activateCopy(page, codeCopy);
      await expect(copyNotice(page, "Source copied")).toHaveAttribute("data-type", "success");
      expect(await editorSelection(page)).toEqual(selected);
      // Each missing or refused modern API still succeeds through selection,
      // without moving the editor's caret or keeping a second notice.
      for (const mode of ["missing", "refused", "failed"] as const) {
        await clipboardMode(page, mode);
        const copy = page.locator(".ub-code .ub-copy");
        await activateCopy(page, copy);
        await expect(copyNotice(page, mode === "failed" ? "Couldn't copy the source. Select the source text and copy it instead." : "Source copied")).toHaveAttribute("data-type", mode === "failed" ? "error" : "success");
        expect(await copiedTexts(page)).toEqual(mode === "failed" ? [] : [sources[0][2]]);
        expect(await editorSelection(page)).toEqual(selected);
        await expect(copy).toHaveText("Copy");
        await expect(page.locator("[data-sonner-toast]:not([data-removed=true])")).toHaveCount(1);
      }
    } finally {
      provider.destroy();
      doc.destroy();
    }

    const waitingId = randomUUID();
    const waiting = await openAppearanceApp(browser, scheme, `/${harness().workspace}/${waitingId}`, false, {
      viewport: { width: 1400, height: 1000 }, isMobile: false,
    });
    const waitingCopy = waiting.getByRole("button", { name: `Copy link — copies the canonical document URL for ${harness().workspace}/${waitingId}`, exact: true });
    await clipboardMode(waiting, "modern");
    const bounds = await waitingCopy.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
    await activateCopy(waiting, waitingCopy);
    await expect(copyNotice(waiting, "Link copied")).toHaveAttribute("data-type", "success");
    expect(await copiedTexts(waiting)).toEqual([new URL(`/${harness().workspace}/${waitingId}`, waiting.url()).href]);
    await clipboardMode(waiting, "failed");
    await activateCopy(waiting, waitingCopy, "Enter");
    await expect(copyNotice(waiting, "Couldn't copy the link. Select it in the address bar instead.")).toHaveAttribute("data-type", "error");
    await expect(waiting.locator("[data-sonner-toast]:not([data-removed=true])")).toHaveCount(1);
  });
}
for (const scheme of ["light", "dark"] as const) {
  test(`document tags occupy only their control, leaving blank header space inert — ${scheme} @webkit`, async ({ browser }, info) => {
    const touch = info.project.name === "webkit-ipad";
    const page = await openApp(browser, `/${harness().workspace}/settings/tags`, {
      upstream: true,
      contextOptions: {
        colorScheme: scheme,
        ...(touch ? devices["iPad (gen 7)"] : { viewport: { width: 1400, height: 1000 }, isMobile: false, hasTouch: false }),
      },
      readySelector: "[data-settings-page]",
    });
    expect(await page.evaluate(() => matchMedia("(any-pointer: coarse)").matches)).toBe(touch);
    await expect(page.locator("[data-tag-list] tbody tr")).toHaveCount(EXAMPLE_TAGS.length);
    await page.goto(new URL(`/${harness().workspace}`, page.url()).href);
    await expect(page.locator(".ub-docs")).toBeVisible();
    if (touch) await page.getByRole("button", { name: "Show document list", exact: true }).click();
    await page.getByRole("button", { name: "+ New page" }).click();
    await expect(page.locator(".ub-editor .ub-paragraph")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const trigger = page.getByRole("button", { name: /^Edit tags:/ });
    const empty = trigger.locator(".ub-tag-placeholder");
    await expect(empty).toHaveText("Add tags");
    await expect(empty).toHaveCSS("border-top-style", "dotted");
    expect(Number.parseFloat(await paintedIn(empty, "border-top-width"))).toBeGreaterThan(0);
    await expect(empty.locator("svg")).toHaveAttribute("aria-hidden", "true");
    await expect(trigger.locator(".ub-tag-chevron")).toHaveCount(0);
    const pillProperties = ["border-radius", "padding-top", "padding-right", "padding-bottom", "padding-left"];
    const emptyShape = await Promise.all(pillProperties.map((property) => paintedIn(empty, property)));
    const titleBefore = await page.locator(".ub-title").boundingBox();
    const rowBefore = await page.locator(".ub-doc-meta").boundingBox();
    const activate = async (control: Locator): Promise<void> => {
      if (touch) await control.tap();
      else await control.click();
    };
    const blankSpace = async (): Promise<void> => {
      const geometry = await trigger.evaluate((control) => {
        const row = control.closest(".ub-doc-meta");
        const actions = row?.querySelector(".ub-document-controls");
        const chevron = control.querySelector(".ub-tag-chevron");
        const visible = chevron ?? control.querySelector(".ub-tag-placeholder");
        if (row === null || actions == null || visible === null) throw new Error("e2e: incomplete tag header");
        const box = control.getBoundingClientRect();
        const actionBox = actions.getBoundingClientRect();
        const rowBox = row.getBoundingClientRect();
        const visibleBox = visible.getBoundingClientRect();
        const x = (box.right + actionBox.left) / 2;
        const y = box.top + box.height / 2;
        const minimum = matchMedia("(any-pointer: coarse)").matches ? 44 : 24;
        return {
          x, y, rowLeft: rowBox.left, rowTop: rowBox.top, width: box.width, height: box.height, minimum,
          trailing: box.right - visibleBox.right,
          chevronGap: chevron === null ? 0 : visibleBox.left - (control.querySelector(".ub-tag")?.getBoundingClientRect().right ?? 0),
          gap: actionBox.left - box.right,
          actionInset: rowBox.right - actionBox.right,
          takesBlank: control.contains(document.elementFromPoint(x, y)),
          controlsTakeBlank: actions.contains(document.elementFromPoint(x, y)),
          takesTop: control.contains(document.elementFromPoint(box.left + box.width / 2, box.top + 1)),
          takesBottom: control.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 1)),
        };
      });
      expect(geometry.width).toBeGreaterThanOrEqual(geometry.minimum);
      expect(geometry.height).toBeGreaterThanOrEqual(geometry.minimum);
      expect(geometry.takesTop).toBe(true);
      expect(geometry.takesBottom).toBe(true);
      expect(geometry.trailing).toBeLessThanOrEqual(8);
      expect(geometry.chevronGap).toBeLessThanOrEqual(8);
      expect(geometry.gap).toBeGreaterThan(24);
      expect(geometry.actionInset).toBeCloseTo(0, 1);
      expect(geometry.takesBlank).toBe(false);
      expect(geometry.controlsTakeBlank).toBe(false);
      // Locator input waits for stable layout before interacting with the
      // newly mounted popover's deferred outside-pointer listener.
      const position = { x: geometry.x - geometry.rowLeft, y: geometry.y - geometry.rowTop };
      if (touch) await page.locator(".ub-doc-meta").tap({ position });
      else await page.locator(".ub-doc-meta").click({ position });
      await expect(page.locator(".ub-tag-picker-panel")).toHaveCount(0);
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(copyNotice(page, "Link copied")).toHaveCount(0);
    };
    await blankSpace();
    // Both native activation keys keep the same focus entry and Escape return.
    for (const key of ["Enter", "Space"]) {
      await page.keyboard.press("Tab");
      await trigger.focus();
      await expectFocusIndicator(trigger);
      await trigger.press(key);
      await expect(page.getByRole("option").first()).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.locator(".ub-tag-picker-panel")).toHaveCount(0);
      await expect(trigger).toBeFocused();
    }
    await activate(trigger);
    await activate(page.getByRole("option", { name: EXAMPLE_TAGS[0].name, exact: true }));
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    const assigned = trigger.locator(".ub-tag");
    await expect(assigned).toHaveCount(1);
    await expect(assigned).toHaveCSS("border-top-style", "solid");
    expect(await Promise.all(pillProperties.map((property) => paintedIn(assigned, property)))).toEqual(emptyShape);
    await expect(trigger.locator(".ub-tag-chevron")).toHaveCount(1);
    await expect(trigger.locator(".ub-tag-chevron")).toHaveAttribute("aria-hidden", "true");
    expect(await page.locator(".ub-title").boundingBox()).toEqual(titleBefore);
    expect((await page.locator(".ub-doc-meta").boundingBox())?.height).toBe(rowBefore?.height);
    await blankSpace();
    await activate(trigger);
    await expect(page.locator(".ub-tag-picker-panel")).toBeVisible();
    await expect(page.getByRole("option").first()).toBeFocused();
    await blankSpace();
  });
}

/**
 * The document's tags read as tags rather than as a form field.
 *
 * The token table cannot see the tag field's cascade or focus state, and axe
 * cannot measure their separation. The browser also observes what
 * the trigger paints, whether pills wrap or scroll out of sight, where the
 * keyboard lands when the panel has no field to enter it through, and whether
 * the field — once ten entries earn one — steps down from the panel it sits on
 * or washes over it. Dark catches a field painted with `--input` as its
 * ground: its 15% white is only visible where `light-dark()` resolves.
 */
test("the document's tags are wrapping pills, and the panel earns its search field — dark", async ({
  browser,
}) => {
  const page = await openAppearanceApp(browser, "dark");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ensureExampleCatalog(page);
  await page.getByRole("button", { name: "+ New page" }).click();
  await expect(page.locator(".ub-editor .ub-paragraph")).toBeVisible();
  const documentUrl = page.url();
  const trigger = page.getByRole("button", { name: /^Edit tags:/ });

  // Nothing assigned: the fallback is a dotted pill without a chevron, and
  // the control itself draws no box around it.
  await expect(trigger).toContainText("Add tags");
  await expect(page.locator(".ub-tag-placeholder")).toHaveCSS("border-top-style", "dotted");
  await expect(page.locator(".ub-tag-chevron")).toHaveCount(0);
  expect(alphaOf(await paintedIn(trigger, "background-color"))).toBe(0);
  for (const edge of ["top", "right", "bottom", "left"]) {
    expect(Number.parseFloat(await paintedIn(trigger, `border-${edge}-width`))).toBe(0);
  }

  // The seeded catalog is under the threshold, so the panel is a list: no field, and
  // the keyboard enters the list itself.
  await trigger.focus();
  await trigger.press("Enter");
  await expect(page.getByRole("searchbox", { name: "Search tags" })).toHaveCount(0);
  const first = page.getByRole("option").first();
  await expect(first).toBeFocused();

  // That focus is the only thing saying the keyboard is in the list, so the
  // highlight has to step off the panel's own ground — `--accent` and
  // `--sidebar` are one value in dark, and a cue drawn in it shows nothing.
  const panelFill = await painted(page, ".ub-tag-picker-panel", "background-color");
  expect(
    separation(await paintedIn(first, "background-color"), panelFill),
  ).toBeGreaterThan(0.02);

  // A comfortable list rather than a narrow box. Each name fits its row even
  // when the panel scrolls to reach entries below its visible area.
  const comfortableList = () => page.locator(".ub-tag-picker-panel").evaluate((panel) => {
    const box = panel.getBoundingClientRect();
    return {
      inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
      names: [...panel.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => {
        const name = option.querySelector<HTMLElement>(":scope > span:nth-child(2)");
        if (name === null) throw new Error("e2e: tag option has no name");
        const range = document.createRange();
        range.selectNodeContents(name);
        const lines = [...range.getClientRects()];
        const row = option.getBoundingClientRect();
        return lines.length === 1 && lines.every((line) =>
          line.left >= Math.max(row.left, box.left) && line.right <= Math.min(row.right, box.right) &&
          line.top >= row.top && line.bottom <= row.bottom,
        ) && name.scrollWidth <= name.clientWidth;
      }),
    };
  });
  for (const viewport of [810, 1280]) {
    await page.setViewportSize({ width: viewport, height: 620 });
    await expect.poll(comfortableList).toEqual({ inside: true, names: EXAMPLE_TAGS.map(() => true) });
  }

  for (const { name: tag } of EXAMPLE_TAGS) {
    await page.getByRole("option", { name: tag, exact: true }).click();
  }
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  // Past ten entries the field appears — and it is a bordered field carrying a
  // search icon, on a ground no lighter than the panel under it.
  const added = ["design", "hub", "release", "schema", "storage"];
  await page.goto(
    new URL(`/${harness().workspace}/settings/tags`, page.url()).href,
  );
  for (const name of added) {
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.getByRole("button", { name: `Delete ${name}` })).toBeVisible();
  }
  await page.goto(documentUrl);

  const search = page.getByRole("searchbox", { name: "Search tags" });
  await trigger.click();
  await expect(search).toBeFocused();
  await expect(page.locator(".ub-tag-search-icon")).toHaveCount(1);
  const field = page.locator(".ub-tag-search-field");
  expect(Number.parseFloat(await paintedIn(field, "border-top-width"))).toBeGreaterThan(0);
  const fieldFill = await paintedIn(field, "background-color");
  const panel = await painted(page, ".ub-tag-picker-panel", "background-color");
  // Opaque *and* darker: the two halves of "no lighter than the panel". An
  // alpha wash reads a lightness of its own while painting the panel brighter,
  // so the opacity is what makes the lightness answer the question.
  expect(oklab(fieldFill).alpha).toBe(1);
  expect(oklab(fieldFill).L).toBeLessThanOrEqual(oklab(panel).L);
  expect(separation(fieldFill, panel)).toBeGreaterThan(0.02);

  // The selected pills cannot sit on one line at iPad mini portrait width. They take a
  // second line inside the row and the row grows to hold them, so nothing is
  // out of sight.
  for (const name of added) await page.getByRole("option", { name, exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Hide document list" }).click();
  await page.setViewportSize({ width: 744, height: 620 });
  const strip = await page.evaluate(() => {
    const selected = document.querySelector(".ub-tag-selected");
    const pill = document.querySelector(".ub-tag");
    const row = document.querySelector(".ub-doc-meta");
    if (selected === null || pill === null || row === null) {
      throw new Error("e2e: no tag strip in the identity line");
    }
    return {
      clipped: selected.scrollWidth - selected.clientWidth,
      height: selected.getBoundingClientRect().height,
      pill: pill.getBoundingClientRect().height,
      row: row.getBoundingClientRect().height,
    };
  });
  expect(strip.height).toBeGreaterThan(strip.pill * 1.5);
  expect(strip.clipped).toBeLessThanOrEqual(1);
  expect(strip.row).toBeGreaterThanOrEqual(strip.height);
  await page.setViewportSize({ width: 1280, height: 620 });

  // The wrap between pills cannot answer a single legal name. The catalog
  // allows 30 characters and a name is one unbroken token of letters, digits
  // and hyphens, so `aaa…` offers the line breaker nothing and is wider on its
  // own than the width this row can spare. Criterion 3 rules out both other
  // ways to contain it, so what has to happen is that the name wraps inside its
  // own pill.
  const longest = "a".repeat(MAX_TAG_NAME_LENGTH);
  await page.goto(
    new URL(`/${harness().workspace}/settings/tags`, page.url()).href,
  );
  await page.getByLabel("Name", { exact: true }).fill(longest);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByRole("button", { name: `Delete ${longest}` })).toBeVisible();
  // On its own, because one name is the case: with the seeded short ones beside
  // it the oversized pill is carried onto a line of its own below the machine
  // facts, and misses them without being any better contained.
  await page.goto(documentUrl);
  await trigger.click();
  await page.getByRole("option", { name: longest, exact: true }).click();
  for (const tag of [...EXAMPLE_TAGS.map(({ name }) => name), ...added]) {
    await page.getByRole("option", { name: tag, exact: true }).click();
  }
  await page.keyboard.press("Escape");
  await expect(trigger).toContainText(longest);
  await expect(page.locator(".ub-tag")).toHaveCount(1);

  // The document list is still hidden from the wrap check above, so this is
  // the pane width the reader actually gets.
  for (const viewport of [810]) {
    await page.setViewportSize({ width: viewport, height: 620 });
    const geometry = await tagStripGeometry(page);
    expect(geometry.overlaps, `writable header at ${viewport}px`).toEqual([]);
    expect(geometry.clipped, `writable header at ${viewport}px`).toBeLessThanOrEqual(1);
    expect(geometry.row).toBeGreaterThanOrEqual(geometry.strip);
  }

  // The read-only header keeps both document controls beside the same pills.
  // An archived document is how a reader reaches it.
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.getByRole("button", { name: "Document actions" }).click();
  await page.getByRole("menuitem", { name: "Archive document" }).click();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.getByRole("button", { name: "Restore" })).toBeVisible();
  await expect(page.locator(".ub-tags-readonly")).toContainText(longest);
  for (const viewport of [810]) {
    await page.setViewportSize({ width: viewport, height: 620 });
    const geometry = await tagStripGeometry(page);
    expect(geometry.overlaps, `read-only header at ${viewport}px`).toEqual([]);
    expect(geometry.clipped, `read-only header at ${viewport}px`).toBeLessThanOrEqual(1);
    expect(geometry.row).toBeGreaterThanOrEqual(geometry.strip);
  }

  // Leave the seeded catalog as this file's other tests expect to find it.
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(
    new URL(`/${harness().workspace}/settings/tags`, page.url()).href,
  );
  for (const name of [...added, longest]) {
    await page.getByRole("button", { name: `Delete ${name}` }).click();
    await page.getByRole("alertdialog", { name: `Delete “${name}”?` }).getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("button", { name: `Delete ${name}` })).toHaveCount(0);
  }
  await expect(
    page.locator("[data-tag-list] tbody tr"),
  ).toHaveCount(EXAMPLE_TAGS.length);
});

/** Real document, catalog and presence state; all peers end with the proof. */
async function contrastDocument(
  page: Page,
  scheme: "light" | "dark",
  prove: (doc: Y.Doc) => Promise<void>,
  preserveViewport = false,
): Promise<void> {
  if (!preserveViewport) await page.setViewportSize({ width: 1400, height: 1000 });
  else if ((page.viewportSize()?.width ?? 1280) < 1280) {
    await page.getByRole("button", { name: "Show document list", exact: true }).click();
  }
  await page.getByRole("button", { name: "+ New page" }).click();
  await page.locator(".ub-title").fill(`Contrast ${scheme}`);
  const uuid = new URL(page.url()).pathname.split("/")[2];
  const secret = await importRootSecret(harness().authSecret);
  const peers: Array<{ doc: Y.Doc; provider: HocuspocusProvider }> = [];
  const peer = async (room: string) => {
    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({
      url: harness().hubUrl,
      name: room,
      document: doc,
      token: async () => wrapToken(await mintToken(secret, {
        typ: "room", sub: randomUUID(), workspace: harness().workspaceUuid,
        scope: "read-write", kid: null, lifetimeSeconds: MAX_TOKEN_LIFETIME_SECONDS,
      })),
    });
    peers.push({ doc, provider });
    await new Promise<void>((resolve) => provider.on("synced", resolve));
    return { doc, provider };
  };
  try {
    const { doc } = await peer(`${harness().workspaceUuid}/${uuid}`);
    appendBlock(doc, { type: "heading", level: 1, text: "Overview" });
    appendBlock(doc, { type: "heading", level: 2, text: "Details" });
    const resolved = appendBlock(doc, { type: "paragraph", text: "resolved range" });
    const thread = createAnnotation(doc, resolved, 0, 8, "Reviewer", "Resolved conversation");
    setAnnotationResolved(doc, thread.id, true);
    const orphan = appendBlock(doc, { type: "paragraph", text: "deleted range" });
    createAnnotation(doc, orphan, 0, 7, "Reviewer", "Orphaned conversation");
    deleteBlock(doc, orphan);
    appendBlock(doc, { type: "paragraph", inline: [
      { text: "waiting reference", marks: { docLink: randomUUID() } },
      { text: " on the page", marks: {} },
    ] });
    appendBlock(doc, { type: "code", language: "ts", text: "const answer = 42;" });
    appendBlock(doc, { type: "terminal", text: "$ ub init\nworkspace ready" });
    await expect(page.locator(".ub-terminal-screen")).toBeVisible();
    if ((page.viewportSize()?.width ?? 1280) >= 1280) {
      await expect(page.locator(".ub-thread")).toHaveCount(1);
    }
    const catalog = (await peer(settingsRoom(harness().workspaceUuid))).doc;
    seedTagCatalog(catalog);
    for (let index = 0; index < 6; index += 1) createTagCatalogEntry(catalog, `contrast-${index}`);
    const existing = createTagCatalogEntry(catalog, "contrast-0");
    const deleted = createTagCatalogEntry(catalog, `deleted-${scheme}-${randomUUID().slice(0, 8)}`);
    assignDocumentTags(doc, catalog, [existing.id, deleted.id]);
    deleteTagCatalogEntry(catalog, deleted.id);
    await expect(page.locator(".ub-tag-name")).toHaveText("contrast-0");
    for (let index = 0; index < 4; index += 1) {
      const { provider } = await peer(`${harness().workspaceUuid}/${uuid}`);
      provider.setAwarenessField("user", { name: `Contrast peer ${index}`, color: "#0675c9" });
      provider.setAwarenessField("client", "agent");
    }
    await expect(page.locator(".ub-peer-more")).toBeVisible();
    await page.mouse.move(1399, 999);
    await prove(doc);
  } finally {
    for (const { provider, doc } of peers) {
      provider.destroy();
      doc.destroy();
    }
  }
}

/** Compare states against their own rendering, without pinning theme values. */
function controlPaint(control: Locator): Promise<Record<string, string>> {
  return control.evaluate((element) => {
    const style = getComputedStyle(element);
    return Object.fromEntries([
      "background-color", "color", "border-color", "text-decoration-line",
      "opacity", "z-index", "outline-color", "outline-style", "outline-width",
    ].map((property) => [property, style.getPropertyValue(property)]));
  });
}

/** A touch engine need not synthesize :hover for a tap. Check its active rules too. */
function activeHoverRules(control: Locator): Promise<string[]> {
  return control.evaluate((element) => {
    const found: string[] = [];
    const inspect = (rules: CSSRuleList, parent?: string): void => {
      for (const rule of rules) {
        if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) continue;
        if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) continue;
        if (rule instanceof CSSStyleRule) {
          const selector = parent === undefined ? rule.selectorText
            : rule.selectorText.replace(/&/g, `:is(${parent})`);
          if (rule.style.length > 0 && /(?<!\\):hover\b/.test(selector) &&
            element.matches(selector.replace(/(?<!\\):hover\b/g, ""))) {
            found.push(selector);
          }
          inspect(rule.cssRules, selector);
        } else if ("cssRules" in rule) inspect((rule as CSSGroupingRule).cssRules, parent);
      }
    };
    for (const sheet of document.styleSheets) inspect(sheet.cssRules);
    return found;
  });
}

for (const scheme of ["light", "dark"] as const) {
  test(`links, kind badges and reversible document actions use neutral ink — ${scheme}`, {
    tag: "@webkit",
  }, async ({ browser }, info) => {
    const touch = info.project.use.hasTouch === true;
    const page = await openApp(browser, "/", {
      upstream: true, contextOptions: { colorScheme: scheme, hasTouch: touch }, readySelector: ".ub-pane",
    });
    await contrastDocument(page, scheme, async (doc) => {
      await page.addStyleTag({ content: "* { transition: none !important; }" });
      const uuid = new URL(page.url()).pathname.split("/")[2];
      if (uuid === undefined) throw new Error("e2e: no current document UUID");
      const target = "https://example.invalid/neutral-link";
      const annotated = appendBlock(doc, { type: "paragraph", inline: [
        { text: "External", marks: { link: target } }, { text: " and ", marks: {} },
        { text: "reference", marks: { docLink: uuid } }, { text: " with ", marks: {} },
        { text: "code link", marks: { link: target, inlineCode: true } },
      ] });
      createAnnotation(doc, annotated, 0, 37, "Reader", "Linked text stays readable.");
      appendBlock(doc, { type: "paragraph", inline: [
        { text: "External on the page", marks: { link: target } },
        { text: " and a code reference", marks: { docLink: uuid, inlineCode: true } },
      ] });
      appendBlock(doc, { type: "card", text: `title: Linked card\n\n[External](${target}) and [reference](${uuid}) with [\`code link\`](${target}).` });
      const directory = new Y.Doc();
      try {
        applyDocData(doc, directory, [{ collection: "evidence", schema: { version: 1, schema: { type: "object" } },
          replaceRecords: [{ id: "one", value: { url: target } }],
        }]);
      } finally { directory.destroy(); }
      appendBlock(doc, { type: "chart", text: JSON.stringify({ version: 1, type: "table", collection: "evidence",
        columns: [{ field: "url", format: "link" }],
      }) });
      const ink = await painted(page, ".ub-title", "color");
      const neutralText = async (root: string) => {
        let readings: Awaited<ReturnType<typeof renderedText>> = [];
        await expect.poll(async () => {
          await page.locator(root).scrollIntoViewIfNeeded();
          readings = await renderedText(page, root);
          return readings.length;
        }, { message: `Rendered text must be inside the viewport: ${root}` }).toBeGreaterThan(0);
        for (const reading of readings) expect(reading.ratio, JSON.stringify(reading)).toBeGreaterThanOrEqual(4.5);
      };
      await expect(page.locator(".ub-data-link")).toBeVisible();
      for (const selector of [
        '.ub-editor a.ub-link[href="https://example.invalid/neutral-link"]',
        `.ub-editor a.ub-doclink[data-doc-id="${uuid}"]`, ".ub-data-link",
      ]) {
        const links = page.locator(selector);
        expect(await links.count()).toBeGreaterThan(0);
        for (const link of await links.all()) {
          await link.scrollIntoViewIfNeeded();
          await expect(link).toHaveCSS("color", ink);
          await expect(link).toHaveCSS("text-decoration-line", "underline");
          await expect(link).toHaveCSS("text-decoration-style", selector.includes("ub-doclink") ? "dotted" : "solid");
          await link.evaluate((element) => element.setAttribute("data-neutral-link-proof", ""));
          await neutralText("[data-neutral-link-proof]");
          await link.evaluate((element) => element.removeAttribute("data-neutral-link-proof"));
        }
      }
      const unresolved = page.locator('.ub-doclink[data-doc-link-state="unresolved"]');
      await expect(unresolved).toHaveCSS("text-decoration-style", "wavy");
      expect(await paintedIn(unresolved, "color")).not.toBe(ink);

      setKind(doc, "decision");
      setStatus(doc, "open");
      const badge = page.locator(".ub-doc-meta .ub-lifecycle-badge");
      await expect(badge).toHaveText("Decision");
      await badge.scrollIntoViewIfNeeded();
      expect(oklab(await paintedIn(badge, "color")).chroma).toBeLessThan(accentChroma);
      expect(oklab(await paintedIn(badge, "border-top-color")).chroma).toBeLessThan(accentChroma);
      await neutralText(".ub-doc-meta .ub-lifecycle-badge");
      const trigger = page.getByRole("button", { name: "Document actions" });
      await trigger.click();
      await page.getByRole("menuitem", { name: "Pin to sidebar" }).click();
      await trigger.click();
      const copy = page.getByRole("menuitem", { name: "Copy document id", exact: true });
      const unpin = page.getByRole("menuitem", { name: "Unpin from sidebar" });
      const archive = page.getByRole("menuitem", { name: "Archive topic", exact: true });
      const restingInk = await paintedIn(copy, "color");
      const highlightedInk = await page.evaluate(() => {
        const probe = document.createElement("span");
        probe.style.color = "var(--accent-foreground)";
        document.body.append(probe);
        const colour = getComputedStyle(probe).color;
        probe.remove();
        return colour;
      });
      const checkActions = async () => {
        for (const item of [unpin, archive]) {
          expect(await paintedIn(item, "color")).toBe(await item.getAttribute("data-highlighted") === null ? restingInk : highlightedInk);
          expect(oklab(await paintedIn(item, "color")).chroma).toBeLessThan(accentChroma);
        }
        await neutralText("[data-slot=dropdown-menu-content]");
      };
      await checkActions();
      if (!touch) for (const item of [unpin, archive]) {
        await item.hover();
        await expect(item).toHaveAttribute("data-highlighted", "");
        await checkActions();
      }
      await page.keyboard.press("Escape");
      await trigger.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("End");
      await expect(archive).toBeFocused();
      await checkActions();
      await page.keyboard.press("ArrowUp");
      await expect(unpin).toBeFocused();
      await checkActions();
      await page.keyboard.press("ArrowDown");
      await expect(archive).toBeFocused();
      await page.keyboard.press("Enter");
      const confirmation = page.getByRole("alertdialog");
      await expect(confirmation).toContainText("The topic and all its records leave the decision list and search. You can restore it later.");
      const cancel = confirmation.getByRole("button", { name: "Cancel", exact: true });
      const primary = confirmation.getByRole("button", { name: "Archive", exact: true });
      await expect(cancel).toBeFocused();
      expect(await cancel.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe("none");
      expect(await cancel.evaluate((element) => Number.parseFloat(getComputedStyle(element).outlineWidth))).toBeGreaterThan(0);
      const primaryFill = await paintedIn(primary, "background-color");
      expect(oklab(primaryFill).chroma).toBeLessThan(accentChroma);
      expect(contrast(await paintedIn(primary, "color"), primaryFill)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(primaryFill, await paintedIn(confirmation, "background-color"))).toBeGreaterThan(
        contrast(await paintedIn(cancel, "background-color"), await paintedIn(confirmation, "background-color")),
      );
      await primary.focus();
      await expect(primary).toBeFocused();
      await expect(cancel).not.toBeFocused();
      await expect(cancel).toHaveCSS("border-top-width", "0px");
      await cancel.click();
      await expect(trigger).toBeFocused();
      if (touch) await trigger.tap();
      else await trigger.click();
      if (touch) await archive.tap();
      else await archive.click();
      await expect(confirmation).toBeVisible();
      await confirmation.getByRole("button", { name: "Archive", exact: true }).click();
      const banner = page.locator(".ub-archived-banner");
      await expect(banner).toBeVisible();
      expect(oklab(await paintedIn(banner, "border-left-color")).chroma).toBeLessThan(accentChroma);
    }, true);
  });
}

for (const scheme of ["light"] as const) {
  test(`document and document-list controls keep resting paint after a touch tap — ${scheme}`, { tag: "@webkit-touch" }, async ({ browser }, info) => {
    const input = info.project.name === "chromium"
      ? { hasTouch: true, viewport: { width: 810, height: 1080 } }
      : {};
    const page = await openApp(browser, "/", {
      upstream: true, contextOptions: { colorScheme: scheme, ...input }, readySelector: ".ub-docs",
    });
    expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(true);
    if (info.project.name !== "chromium") expect(page.viewportSize()).toEqual(info.project.use.viewport);
    await contrastDocument(page, scheme, async () => {
      await page.addStyleTag({ content: "* { transition: none !important; }" });
      const check = async (tap: Locator, paint = tap): Promise<void> => {
        await tap.scrollIntoViewIfNeeded();
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        const before = await controlPaint(paint);
        const beforeFocus = await controlPaint(tap);
        // Keep this stylesheet proof independent of navigation, copy feedback,
        // pressed modes and open-menu paint. The input remains a real touch tap.
        await tap.evaluate((element) => {
          // DropdownMenu activates on pointerdown, Tabs on mousedown or focus.
          // Leave native defaults intact while isolating primitive activation.
          for (const type of ["pointerdown", "mousedown", "focusin"]) {
            element.addEventListener(type, (event) => event.stopImmediatePropagation(), { capture: true, once: true });
          }
          element.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
          }, { capture: true, once: true });
        });
        await tap.tap();
        await tap.evaluate((element) => (element as HTMLElement).blur());
        await expect.poll(() => controlPaint(paint)).toEqual(before);
        expect(await activeHoverRules(paint)).toEqual([]);
        // Keyboard focus remains visible on the same touch-capable context.
        await page.keyboard.press("ArrowRight");
        await tap.focus();
        expect(await tap.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
        expect(await controlPaint(tap)).not.toEqual(beforeFocus);
        if (await tap.evaluate((element) => element.matches(".ub-copy, .ub-terminal-toggle"))) {
          expect((await controlPaint(tap)).color).not.toBe(beforeFocus.color);
        }
      };
      for (const selector of [".ub-sync-toggle", ".ub-doc-rev"]) {
        await check(page.locator(selector));
      }
      for (const actions of await page.getByRole("button", { name: "Copy link", exact: true }).or(page.getByRole("button", { name: "Document actions", exact: true })).or(page.locator(".ub-pane-sidebar-toggle")).all()) {
        await check(actions, actions.locator(".ub-actions-face"));
      }
      await check(page.getByRole("button", { name: /^Edit tags:/ }), page.locator(".ub-tag-chevron"));
      for (const peer of await page.locator(".ub-peer-control").all()) await check(peer);
      await page.locator(".ub-peer-more").tap();
      await check(page.locator(".ub-peer-overflow-row").first());
      await page.keyboard.press("Escape");
      for (const selector of [".ub-code .ub-copy", ".ub-terminal .ub-copy", ".ub-terminal-toggle"]) {
        await check(page.locator(selector));
      }
      if ((page.viewportSize()?.width ?? 1280) < 1280) {
        await page.getByRole("button", { name: "Show document list", exact: true }).click();
      }
      await page.getByRole("button", { name: "All documents", exact: true }).click();
      for (const control of await page.locator(".ub-docs-tab").all()) await check(control);
      await page.getByRole("tab", { name: /^Documents/ }).click();
      for (const control of await page.locator(".ub-docs-sort").all()) await check(control);
      const row = page.locator(".ub-docs-row").first();
      // The pin's hover/reveal treatment is outside this sample.
      await check(row.locator(".ub-docs-open"), row);
    }, true);
    const waiting = await openApp(browser, `/${harness().workspace}/${randomUUID()}`, {
      upstream: true, contextOptions: { colorScheme: scheme, ...input }, readySelector: ".ub-notice",
    });
    expect(await waiting.evaluate(() => matchMedia("(hover: none)").matches)).toBe(true);
    const copy = waiting.getByRole("button", { name: /^Copy link/ });
    const before = await controlPaint(copy);
    await copy.tap();
    await expect(copyNotice(waiting, "Link copied")).toBeVisible();
    await copy.evaluate((element) => (element as HTMLElement).blur());
    await expect.poll(() => controlPaint(copy)).toEqual(before);
    expect(await activeHoverRules(copy)).toEqual([]);
  });

  test(`document hover cues still respond to a pointer — ${scheme}`, async ({ browser }) => {
    const page = await openAppearanceApp(browser, scheme);
    await contrastDocument(page, scheme, async () => {
      expect(await page.evaluate(() => matchMedia("(hover: hover)").matches)).toBe(true);
      await page.addStyleTag({ content: "* { transition: none !important; }" });
      for (const control of await page.locator(".ub-sync-toggle, .ub-doc-rev, .ub-tag-chevron, .ub-pane-sidebar-toggle").or(page.getByRole("button", { name: "Copy link", exact: true })).or(page.getByRole("button", { name: "Document actions", exact: true })).all()) {
        await page.mouse.move(1399, 999);
        const before = await controlPaint(control);
        await control.hover();
        expect(await controlPaint(control)).not.toEqual(before);
      }
      const actions = page.locator('.ub-document-actions button[aria-label="Document actions"]');
      const face = actions.locator(".ub-actions-face");
      await page.mouse.move(1399, 999);
      const restingFace = await controlPaint(face);
      const copy = page.getByRole("button", { name: "Copy link", exact: true });
      const copyFace = copy.locator(".ub-actions-face");
      expect(await controlPaint(copyFace)).toEqual(restingFace);
      const sidebarToggle = page.locator(".ub-pane-sidebar-toggle");
      const sidebarFace = sidebarToggle.locator(".ub-actions-face");
      expect(await controlPaint(sidebarFace)).toEqual(restingFace);
      await expect(sidebarToggle).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(sidebarToggle).toHaveCSS("border-width", "0px");
      const panel = await sidebarToggle.locator("svg").evaluate((icon) => {
        const outer = icon.querySelector("rect")?.getBBox();
        const divider = icon.querySelector("path")?.getBBox();
        return { width: icon.getBoundingClientRect().width, height: icon.getBoundingClientRect().height,
          outer: outer === undefined ? null : { left: outer.x, top: outer.y, width: outer.width, height: outer.height },
          divider: divider === undefined ? null : { left: divider.x, top: divider.y, width: divider.width, height: divider.height } };
      });
      expect(panel.width).toBe(16);
      expect(panel.height).toBe(16);
      if (panel.outer === null || panel.divider === null) throw new Error("e2e: sidebar panel icon has no frame or divider");
      expect(panel.divider.left).toBeGreaterThan(panel.outer.left);
      expect(panel.divider.left).toBeLessThan(panel.outer.left + panel.outer.width / 2);
      expect(panel.divider.top).toBe(panel.outer.top);
      expect(panel.divider.height).toBe(panel.outer.height);
      expect(panel.divider.width).toBe(0);
      await copy.hover();
      const hoveredCopyFace = await controlPaint(copyFace);
      expect(hoveredCopyFace).not.toEqual(restingFace);
      await sidebarToggle.hover();
      expect(await controlPaint(sidebarFace)).toEqual(hoveredCopyFace);
      await actions.hover();
      const hoveredAction = await controlPaint(face);
      expect(hoveredAction).not.toEqual(restingFace);
      expect(hoveredCopyFace).toEqual(hoveredAction);
      await actions.click();
      await expect(actions).toHaveAttribute("data-state", "open");
      await page.mouse.move(1399, 999);
      expect(await controlPaint(face)).toEqual(hoveredAction);
      await page.keyboard.press("Escape");
      await actions.evaluate((element) => (element as HTMLElement).blur());
      const peers = page.locator(".ub-peer-control");
      await page.mouse.move(1399, 999);
      const stacking = await peers.evaluateAll((elements) => elements.slice(0, 3).map((element) => Number(getComputedStyle(element).zIndex)));
      expect(stacking[0]).toBeGreaterThan(stacking[1] ?? Infinity);
      expect(stacking[1]).toBeGreaterThan(stacking[2] ?? Infinity);
      const second = peers.nth(1);
      await second.hover();
      expect(Number(await paintedIn(second, "z-index"))).toBeGreaterThan(Math.max(...stacking));
      await page.mouse.move(1399, 999);
      await second.focus();
      await page.keyboard.press("ArrowRight");
      expect(Number(await paintedIn(second, "z-index"))).toBeGreaterThan(Math.max(...stacking));
      await second.evaluate((element) => (element as HTMLElement).blur());
      for (const selector of [".ub-code", ".ub-terminal"]) {
        const block = page.locator(selector);
        const copy = block.locator(".ub-copy");
        await page.mouse.move(1399, 999);
        const before = await controlPaint(copy);
        await block.hover();
        const revealed = await controlPaint(copy);
        expect(revealed).not.toEqual(before);
        await copy.hover();
        expect(await controlPaint(copy)).toEqual(revealed);
      }
      await page.getByRole("button", { name: "All documents", exact: true }).click();
      const selected = page.locator(".ub-docs-tab[aria-selected=true]");
      await page.mouse.move(1399, 999);
      const selectedPaint = await controlPaint(selected);
      await selected.hover();
      expect(await controlPaint(selected)).toEqual(selectedPaint);
      for (const selector of [".ub-docs-tab[aria-selected=false]", ".ub-docs-sort", ".ub-docs-row"]) {
        const control = page.locator(selector).first();
        await page.mouse.move(1399, 999);
        const before = await controlPaint(control);
        await control.hover();
        expect(await controlPaint(control)).not.toEqual(before);
      }
    });
  });
}

/**
 * The table holds token floors. Only rendered state can show the one card fill
 * reaching every consumer, or a later rule changing a chip's focused ground.
 * Seed both thread states through schema operations for deterministic orphaning
 * without a reload or key deletion.
 */
for (const scheme of ["light", "dark"] as const) {
  test(`card highlights share one fill and keep their rendered floors — ${scheme}`, async ({ browser }) => {
    const page = await openAppearanceApp(browser, scheme);
    await page.setViewportSize({ width: 1000, height: 1000 });
    await contrastDocument(page, scheme, async () => {
      await page.addStyleTag({ content: "* { transition: none !important; }" });
      const tokens = await page.evaluate(() => {
        const probe = document.createElement("span");
        document.body.append(probe);
        probe.style.backgroundColor = "var(--card)";
        const card = getComputedStyle(probe).backgroundColor;
        probe.style.backgroundColor = "var(--card-accent)";
        const accent = getComputedStyle(probe).backgroundColor;
        probe.style.borderColor = "var(--brand)";
        const selectedEdge = getComputedStyle(probe).borderColor;
        probe.style.backgroundColor = "var(--brand-subtle)";
        const selectedFill = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return { card, accent, selectedEdge, selectedFill };
      });
      const check = async (control: Locator, ground = tokens.card) => {
        await expect(control).toBeVisible();
        const fill = await paintedIn(control, "background-color");
        expect(fill, "one card-accent fill").toBe(tokens.accent);
        expect(separation(fill, ground)).toBeGreaterThanOrEqual(cardHighlightFloor[scheme]);
        const text = await renderedText(page, await control.evaluate((element) => {
          element.setAttribute("data-contrast-highlight", "");
          return "[data-contrast-highlight]";
        }));
        await control.evaluate((element) => element.removeAttribute("data-contrast-highlight"));
        expect(text.length).toBeGreaterThan(0);
        for (const reading of text) expect(reading.ratio, JSON.stringify(reading)).toBeGreaterThanOrEqual(4.5);
      };
      const handle = page.locator(".ub-threads-toggle");
      await expect(handle).toBeVisible();
      await expect(handle).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(handle).toHaveCSS("border-width", "0px");
      await handle.click();
      await page.getByRole("button", { name: "1 resolved", exact: true }).click();
      const resolved = page.locator(".ub-thread-resolved");
      await expect(resolved).toBeVisible();
      const orphan = page.locator(".ub-thread-orphaned");
      await expect(orphan.locator(".ub-thread-gone")).toContainText("text removed");
      await expect(orphan.locator(".ub-chip")).toHaveCount(0);
      await orphan.locator(".ub-thread-select").click();
      await expect(orphan).toHaveAttribute("aria-current", "true");
      expect(await paintedIn(orphan, "background-color")).toBe(tokens.card);
      await page.getByRole("button", { name: "Close comments", exact: true }).click();
      await expect(handle).toBeFocused();

      await page.locator(".ub-editor .ub-paragraph").first().click();
      await placeCaret(page);
      await page.keyboard.type("/");
      const menu = page.getByRole("listbox", { name: "Block types" });
      await expect(menu).toBeVisible();
      const menuGround = await paintedIn(page.locator('[data-slot="caret-menu-content"]').filter({ has: menu }), "background-color");
      expect(menuGround).toBe(tokens.card);
      await check(menu.getByRole("option", { selected: true }), menuGround);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Backspace");
      await page.keyboard.type("highlight range");
      for (let index = 0; index < "highlight range".length; index += 1) await page.keyboard.press("Shift+ArrowLeft");
      const bold = page.getByRole("button", { name: "Bold", exact: true });
      await bold.click();
      await page.mouse.move(999, 999);
      await expect(bold).toHaveAttribute("data-state", "on");
      await expect(bold).toHaveCSS("border-color", tokens.selectedEdge);
      await expect(bold).toHaveCSS("background-color", tokens.selectedFill);
      await page.getByRole("button", { name: "External link", exact: true }).click();
      await page.getByRole("textbox", { name: "External link URL", exact: true }).fill("https://example.invalid/contrast");
      await expectNeutralEmphasis(page.getByRole("button", { name: "Apply", exact: true }));
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await page.getByRole("button", { name: "Comment", exact: true }).and(page.locator("[data-selection-tool], .ub-composer button")).click();
      const composer = page.locator('[data-slot="selection-composer"]');
      await expect(composer).toBeVisible();
      const composerGround = await paintedIn(composer, "background-color");
      expect(composerGround).toBe(tokens.card);
      await check(composer.getByRole("button", { name: "Cancel", exact: true }), composerGround);
      await composer.getByRole("textbox").fill("A comment with neutral submit emphasis.");
      await check(composer.getByRole("button", { name: "Comment", exact: true }), composerGround);
      await expectNeutralEmphasis(composer.getByRole("button", { name: "Comment", exact: true }));
      await composer.getByRole("button", { name: "Cancel", exact: true }).click();
    }, true);
  });
}

for (const scheme of ["light"] as const) {
  // Tokens cannot observe later panel overrides; axe omits strokes, placeholders and highlight steps.
  test(`document menus keep sidebar contrast — ${scheme}`, async ({ browser }) => {
    const page = await openAppearanceApp(browser, scheme);
    await contrastDocument(page, scheme, async () => {
      const ground = await painted(page, ".ub-list", "background-color");
      const edge = await painted(page, ".ub-list", "border-right-color");
      const floor = scheme === "light" ? separation(edge, ground) : contrast(edge, ground);
      const check = async (root: string) => {
        expect(await painted(page, root, "background-color")).toBe(ground);
        // The cascade constraint is stronger than today's colour ratios: no
        // unlayered product paint may override a vendored panel state later.
        const overrides = await page.locator(root).evaluate((panel) => {
          const elements = [panel, ...panel.querySelectorAll("*")];
          const found: string[] = [];
          const inspect = (rules: CSSRuleList): void => {
            for (const rule of rules) {
              if (rule.cssText.startsWith("@layer")) continue;
              if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) continue;
              if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) continue;
              if (rule instanceof CSSStyleRule) {
                const selector = rule.selectorText.replace(/::(?:before|after|placeholder|marker)\b/g, "");
                if (!elements.some((element) => element.matches(selector))) continue;
                const paint = [...rule.style].filter((property) =>
                  property === "color" || property === "fill" || property === "stroke" ||
                  property.startsWith("background") || property.startsWith("border") ||
                  property.startsWith("outline"),
                );
                if (paint.length > 0) found.push(`${rule.selectorText}: ${paint.join(", ")}`);
              } else if ("cssRules" in rule) {
                inspect((rule as CSSGroupingRule).cssRules);
              }
            }
          };
          for (const sheet of document.styleSheets) inspect(sheet.cssRules);
          return found;
        });
        expect(overrides, "unlayered paint inside the panel").toEqual([]);
        const text = await renderedText(page, root);
        expect(text.length).toBeGreaterThan(0);
        for (const reading of text) expect(reading.ratio, JSON.stringify(reading)).toBeGreaterThanOrEqual(4.5);
        for (const reading of (await surface(page, root)).filter((one) => one.kind === "stroke")) {
          if (oklab(reading.colour).chroma > accentChroma || reading.where.endsWith(" outline")) continue;
          const strength = scheme === "light"
            ? await strokeSeparation(page, reading.colour, reading.ground) : contrast(reading.colour, reading.ground);
          expect(strength, JSON.stringify(reading)).toBeGreaterThanOrEqual(floor);
        }
        // Borders alone miss the search icon's neutral SVG strokes.
        for (const shape of await page.locator(`${root} svg [stroke]`).all()) {
          const ink = await paintedIn(shape, "stroke");
          if (ink === "none" || oklab(ink).chroma > accentChroma) continue;
          for (const under of await groundsUnder(page, shape)) {
            const strength = scheme === "light"
              ? await strokeSeparation(page, ink, under) : contrast(ink, under);
            expect(strength, `SVG ${ink} on ${under}`).toBeGreaterThanOrEqual(floor);
          }
        }
      };
      await page.getByRole("button", { name: "Document actions" }).click();
      await page.getByRole("menuitem", { name: "Pin to sidebar" }).click();
      await page.getByRole("button", { name: "Document actions" }).click();
      const actions = "[data-slot=dropdown-menu-content]";
      await check(actions);
      for (const item of await page.locator(`${actions} [role=menuitem]`).all()) {
        await item.hover();
        await check(actions);
      }
      const archive = page.getByRole("menuitem", { name: "Archive document", exact: true });
      expect(oklab(await paintedIn(archive, "color")).chroma).toBeLessThan(accentChroma);
      await page.keyboard.press("Escape");
      await page.locator(".ub-tags").click();
      const picker = ".ub-tag-picker-panel";
      await expect(page.getByPlaceholder("Search tags")).toBeVisible();
      await check(picker);
      // Include every option's neutral check box over the highlighted ground,
      // rather than only reading a panel at rest.
      for (const option of await page.locator(`${picker} [role=option]`).all()) {
        await option.hover();
        await check(picker);
      }
      await page.getByPlaceholder("Search tags").fill("no matching tag");
      await expect(page.locator(".ub-tag-empty")).toBeVisible();
      await check(picker);
    });
  });

  // Actual grounds and CSS opacity can change without any token changing; axe omits gradient/pseudo text.
  test(`muted text and enabled dimmed consumers meet their rendered floors — ${scheme}`, async ({ browser }, testInfo) => {
    const page = await openAppearanceApp(browser, scheme);
    await contrastDocument(page, scheme, async () => {
      await page.addStyleTag({ content: "* { transition: none !important; }" });
      const readings: Awaited<ReturnType<typeof renderedText>> = [];
      const collect = async (root = "body") => readings.push(...await renderedText(page, root, { mutedOnly: true }));
      await collect();
      await page.locator(".ub-sync-toggle").click();
      await collect();
      await page.locator(".ub-sync-toggle").click();
      await page.locator(".ub-peer-more").click();
      await collect();
      for (const row of await page.locator(".ub-peer-overflow-row").all()) {
        await row.hover();
        await collect();
      }
      await page.keyboard.press("Escape");
      await page.locator(".ub-editor .ub-paragraph").first().hover();
      await page.getByRole("button", { name: "Insert block below" }).click();
      await collect();
      for (const option of await page.locator(".ub-blockmenu [role=option]").all()) {
        await option.hover();
        await collect();
      }
      await page.keyboard.press("Escape");
      const enabled: Awaited<ReturnType<typeof renderedText>> = [];
      for (const kind of ["code", "terminal"]) {
        const copy = `.ub-${kind} .ub-copy`;
        await page.mouse.move(1399, 999);
        enabled.push(...await renderedText(page, copy));
      }
      await page.getByRole("button", { name: "1 resolved", exact: true }).click();
      for (const state of ["resolved", "orphaned"]) {
        const root = `.ub-thread-card:has(.ub-thread-${state})`;
        const card = page.locator(`.ub-thread-${state}`);
        await page.mouse.move(1399, 999);
        enabled.push(...await renderedText(page, root));
        await card.hover();
        enabled.push(...await renderedText(page, root));
        await card.locator(".ub-thread-select").click();
        await card.locator(".ub-thread-select").focus();
        await expect(card).toHaveAttribute("aria-current", "true");
        enabled.push(...await renderedText(page, root));
        await collect();
        if (state === "resolved") {
          // Keep the conversation expanded while removing its selected ground,
          // so enabled author/time/body text is also read at rest and hovered.
          await page.locator(".ub-thread-orphaned .ub-thread-select").click();
          await page.mouse.move(1399, 999);
          enabled.push(...await renderedText(page, root));
          await card.hover();
          enabled.push(...await renderedText(page, root));
        }
      }
      await page.getByRole("button", { name: "All documents", exact: true }).click();
      await collect();
      for (const row of await page.locator(".ub-docs-row").all()) {
        await row.hover();
        await collect();
      }
      await testInfo.attach(`rendered-${scheme}`, { body: JSON.stringify({ muted: readings, enabled }, null, 2), contentType: "application/json" });
      const minima = new Map<string, (typeof readings)[number]>();
      for (const reading of readings) {
        const key = `${reading.ground} / ${reading.opacity}`;
        if ((minima.get(key)?.ratio ?? Infinity) > reading.ratio) minima.set(key, reading);
      }
      console.log(`Rendered ${scheme} minima: ${JSON.stringify([...minima.values()])}`);
      if (scheme === "light") {
        const fullStrength = readings.filter((one) => one.opacity === 1 &&
          (legacySrgb(one.ground) ?? []).every((channel) => channel > 0.7));
        const limits = fullStrength.map((reading) => {
          return { where: reading.where, ground: reading.ground, lightness: lightnessLimit(reading.ground) };
        }).sort((one, two) => one.lightness - two.lightness);
        console.log(`Rendered light limiting reading: ${JSON.stringify(limits[0])}`);
        const current = fullStrength[0];
        if (current === undefined || limits[0] === undefined) throw new Error("no full-strength light muted reading");
        // Choose only the darkening the rendered grounds require, at the
        // token's thousandth precision. Consumer opacity cannot choose it.
        const extra = limits[0].lightness - oklab(current.colour).L;
        expect(extra).toBeGreaterThanOrEqual(0);
        expect(extra).toBeLessThan(0.001);
      }
      expect(readings.length).toBeGreaterThan(0);
      expect(enabled.length).toBeGreaterThan(0);
      // Dark global ink is intentionally unchanged; its enabled opacity
      // consumers still have the same AA requirement as light's.
      for (const reading of [...(scheme === "light" ? readings : []), ...enabled]) {
        if (reading.opacity === 0) continue;
        expect(reading.ratio, JSON.stringify(reading)).toBeGreaterThanOrEqual(4.5);
      }
    });
  });
}

// Tokens and axe cannot establish the controls' opacity/focus cascade.
test("terminal caption controls keep AA contrast on the appearance-aware tint", async ({ browser }, testInfo) => {
  const page = await openAppearanceApp(browser, "dark");
  await contrastDocument(page, "dark", async () => {
    await page.addStyleTag({ content: "* { transition: none !important; }" });
    const readings: Record<string, Awaited<ReturnType<typeof renderedText>>> = {};
    for (const scheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const selector of [".ub-terminal-toggle", ".ub-terminal .ub-copy"]) {
        const control = page.locator(selector);
        for (const state of ["rest", "hover", "focus"] as const) {
          await page.mouse.move(1399, 999);
          await page.locator(".ub-title").focus();
          if (state === "hover") await control.hover();
          if (state === "focus") {
            await control.focus();
            await page.keyboard.press("ArrowRight");
            expect(await control.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
          }
          readings[`${scheme} ${selector} ${state}`] = await renderedText(page, selector);
        }
      }
    }
    console.log(`Terminal readings: ${JSON.stringify(readings)}`);
    await testInfo.attach("terminal-controls", { body: JSON.stringify(readings, null, 2), contentType: "application/json" });
    for (const [key, values] of Object.entries(readings)) {
      expect(values.length, key).toBeGreaterThan(0);
      for (const reading of values) expect(reading.ratio, `${key} ${JSON.stringify(reading)}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(legacySrgb(readings["light .ub-terminal-toggle rest"]?.[0]?.ground ?? ""))
      .not.toEqual(legacySrgb(readings["dark .ub-terminal-toggle rest"]?.[0]?.ground ?? ""));
  });
});

/** Touch paths for information also available on hover. */
const LONG_NAME = "Alexandria Montgomery · Engineering collaboration session on the production workspace";

for (const [device, width, hasTouch] of [
  ["iPad", 810, true],
  ["MacBook", 1366, false],
] as const) {
  test(`hover information has a ${device} path`, async ({ browser }) => {
    const page = await openApp(browser, "/", {
      upstream: true,
      contextOptions: { viewport: { width, height: 900 }, hasTouch },
    });
    expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(hasTouch);
    if (width < 1280) {
      await page.getByRole("button", { name: "Show document list", exact: true }).click();
    }
    for (const destination of ["Dashboard"]) {
      const row = page.getByRole("button", { name: destination, exact: true });
      await expect(row).toBeVisible();
      await expect(row).toHaveAttribute("aria-disabled", "true");
      await expect(row).toHaveAttribute("title", "Coming soon");
    }
    const uuid = await createDoc(page, `Hover paths ${device}`);
    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({
      url: harness().hubUrl,
      name: `${harness().workspaceUuid}/${uuid}`,
      document: doc,
      token: async () => wrapToken(await mintToken(await importRootSecret(harness().authSecret), {
        typ: "room",
        sub: "hover-proof-agent",
        workspace: harness().workspaceUuid,
        scope: "read-write",
        kid: null,
        lifetimeSeconds: MAX_TOKEN_LIFETIME_SECONDS,
      })),
    });
    try {
      await new Promise<void>((resolve) => provider.on("synced", resolve));
      for (let index = 0; index < 28; index += 1) {
        appendBlock(doc, { type: "paragraph", text: `Collaboration paragraph ${index}` });
      }
      await expect(page.locator(".ub-editor .ProseMirror > *")).toHaveCount(29);
      provider.setAwarenessField("user", { name: LONG_NAME, color: "#0675c9" });
      provider.setAwarenessField("client", "agent");
      const block = getBlocksFragment(doc).get(28);
      if (!(block instanceof Y.XmlElement) || !(block.firstChild instanceof Y.XmlText)) {
        throw new Error("last block has no text");
      }
      const anchor = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(block.firstChild, 1));
      provider.setAwarenessField("cursor", { anchor, head: anchor });
      // Match the product's complete label without depending on punctuation.
      const peer = page.locator(".ub-peer-control[data-peer-id]").filter({ has: page.locator(".ub-avatar-agent-badge") });
      await expect(peer).toHaveCount(1);
      await expect(peer).toHaveAccessibleName(/Alexandria Montgomery.*agent.*29/);
      if (hasTouch) {
        await peer.tap();
        await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCount(0);
        await expect.poll(() => page.locator(".ub-pane").evaluate((pane) => pane.scrollTop)).toBeGreaterThan(0);
        await page.locator(".ub-pane").evaluate((pane) => { pane.scrollTop = 0; });
      }
      const updated = page.locator(".ub-last-updated time");
      await expect(updated).toBeVisible();
      const exact = await updated.getAttribute("title");
      const stamp = await updated.getAttribute("datetime");
      const sync = page.locator(".ub-status-sync");
      if (hasTouch) await sync.tap();
      else { await sync.focus(); await page.keyboard.press("Enter"); }
      const panel = page.getByRole("dialog", { name: "Sync details" });
      await expect(panel).toBeVisible();
      await expect(panel.locator("dt", { hasText: "Last updated" }).locator("..").locator("time")).toHaveText(exact ?? "");
      await expect(panel.locator("time")).toHaveAttribute("datetime", stamp ?? "");
      await expect(panel.getByRole("heading", { name: "Present now", exact: true })).toHaveCount(0);
      await expect(panel.getByText(LONG_NAME, { exact: true })).toHaveCount(0);
      await expect(peer).toHaveAccessibleName(/Alexandria Montgomery.*agent.*29/);
      // Sync facts stay contained at each supported width and reduced height.
      for (const height of [900, 430]) {
        await page.setViewportSize({ width, height });
        await expect.poll(async () => {
          const box = await panel.boundingBox();
          return box !== null && box.x >= 0 && box.y >= 0 &&
            box.x + box.width <= width && box.y + box.height <= height;
        }).toBe(true);
      }
    } finally {
      provider.destroy();
      doc.destroy();
    }
  });
}

test("decision archive and restore follow the whole topic and its first record", async ({ browser }) => {
  const first = randomUUID();
  const successor = randomUUID();
  const running = harness();
  const secret = await importRootSecret(running.authSecret);
  const peers: Array<{ doc: Y.Doc; provider: HocuspocusProvider }> = [];
  async function peer(room: string): Promise<Y.Doc> {
    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({
      url: running.hubUrl,
      name: room,
      document: doc,
      token: async () => wrapToken(await mintToken(secret, {
        typ: "room", sub: randomUUID(), workspace: running.workspaceUuid,
        scope: "read-write", kid: null, lifetimeSeconds: MAX_TOKEN_LIFETIME_SECONDS,
      })),
    });
    peers.push({ doc, provider });
    await new Promise<void>((resolve) => provider.on("synced", resolve));
    return doc;
  }
  try {
    const directory = await peer(directoryRoom(running.workspaceUuid));
    const sidebar = await peer(sidebarRoom(running.workspaceUuid));
    for (const uuid of [first, successor]) {
      const doc = await peer(roomForDoc(running.workspaceUuid, uuid));
      initDoc(doc, {
        uuid, title: uuid === first ? "Original lease" : "Proposed lease",
        topic: first,
        ...(uuid === successor ? { supersedes: first } : {}),
      });
      setKind(doc, "decision");
      appendBlock(doc, { type: "paragraph", text: "Lease reasoning stays readable." });
      upsertDirectoryEntry(directory, {
        uuid, title: uuid === first ? "Original lease" : "Proposed lease",
        kind: "decision", status: "open", ...decisionDirectoryFields(doc),
      });
    }
    const group = createGroup(sidebar, "Reading");
    pinDoc(sidebar, group, first);
    pinDoc(sidebar, group, successor);
    const page = await openApp(browser, `/${running.workspace}/${successor}`);
    const earlier = await openApp(browser, `/${running.workspace}/${first}`);
    const map = getDirectoryMap(directory);

    // A mirror-only tombstone leaves the topic live and archivable.
    map.set(successor, { ...(map.get(successor) as object), deleted: true });
    await expect(page.getByRole("button", { name: "Document actions" })).toBeVisible();
    await expect(page.locator(".ub-archived-banner")).toHaveCount(0);
    await expect(editor(page)).toHaveAttribute("contenteditable", "false");
    await page.getByRole("button", { name: "Document actions" }).click();
    await page.getByRole("menuitem", { name: "Archive topic", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Archive", exact: true }).click();
    await expect(page.getByRole("button", { name: "Restore", exact: true })).toBeVisible();
    await expect(earlier.getByRole("button", { name: "Restore", exact: true })).toBeVisible();
    await expect.poll(() => readSidebar(sidebar).find((entry) => entry.id === group)?.docs).toEqual([]);
    await expect.poll(() => getDirectoryEntry(directory, first)?.deleted).toBe(true);
    await expect.poll(() => getDirectoryEntry(directory, successor)?.deleted).toBe(true);
    await expect(editor(page)).toHaveAttribute("contenteditable", "false");

    await page.getByRole("button", { name: "Restore", exact: true }).click();
    await expect(editor(page)).toHaveAttribute("contenteditable", "false");
    await expect(editor(earlier)).toHaveAttribute("contenteditable", "false");
    await expect(page.locator(".ub-archived-banner")).toHaveCount(0);
    await expect(earlier.locator(".ub-archived-banner")).toHaveCount(0);
    await expect.poll(() => getDirectoryEntry(directory, first)?.deleted).toBeUndefined();
    await expect.poll(() => getDirectoryEntry(directory, successor)?.deleted).toBeUndefined();

    // A partial archive's first tombstone alone archives the whole topic.
    map.set(first, { ...(map.get(first) as object), deleted: true });
    await expect(page.getByRole("button", { name: "Restore", exact: true })).toBeVisible();
    await expect(editor(page)).toHaveAttribute("contenteditable", "false");
    await expect(page.getByRole("textbox", { name: "Document title" })).not.toBeEditable();
    expect(getDirectoryEntry(directory, successor)?.deleted).toBeUndefined();
    await page.getByRole("button", { name: "Restore", exact: true }).click();
    await expect(editor(page)).toHaveAttribute("contenteditable", "false");
    await expect(editor(earlier)).toHaveAttribute("contenteditable", "false");
    await expect(page.locator(".ub-archived-banner")).toHaveCount(0);
    await expect(earlier.locator(".ub-archived-banner")).toHaveCount(0);
  } finally {
    for (const { provider, doc } of peers.reverse()) {
      provider.destroy();
      doc.destroy();
    }
  }
});

test("the document and comments rail stay left-anchored as the viewport changes", async ({
  browser,
}) => {
  const page = await openAppearanceApp(browser, "light");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.getByRole("button", { name: "+ New page" }).click();
  await expect(page.locator(".ub-editor .ub-paragraph")).toBeVisible();

  await page.evaluate(() => document.fonts.ready);

  type Layout = {
    body: { left: number; right: number };
    sidebar: { right: number } | null;
    pane: { left: number; right: number; width: number };
    column: { left: number; right: number; width: number; maxWidth: number };
    editor: { left: number };
    rail: { left: number; right: number } | null;
    commentsColumn: { left: number; width: number };
    paneClientWidth: number;
    paneScrollWidth: number;
    bodyClientWidth: number;
    bodyScrollWidth: number;
  };
  const layout = (): Promise<Layout> =>
    page.evaluate(() => {
      const body = document.querySelector<HTMLElement>(".ub-body");
      const sidebar = document.querySelector<HTMLElement>(".ub-list:not([inert])");
      const pane = document.querySelector<HTMLElement>(".ub-document-pane");
      const rail = document.querySelector<HTMLElement>(".ub-rail");
      const commentsColumn = document.querySelector<HTMLElement>(".ub-document-rail");
      if (body === null || pane === null || commentsColumn === null) {
        throw new Error("e2e: document composition is incomplete");
      }
      const column = pane.querySelector<HTMLElement>(":scope > .ub-column");
      const editor = pane.querySelector<HTMLElement>(".ub-editor");
      if (column === null || editor === null) {
        throw new Error("e2e: document composition is incomplete");
      }
      const bodyBox = body.getBoundingClientRect();
      const paneBox = pane.getBoundingClientRect();
      const columnBox = column.getBoundingClientRect();
      const editorBox = editor.getBoundingClientRect();
      const commentsBox = commentsColumn.getBoundingClientRect();
      const sidebarBox = sidebar?.getBoundingClientRect() ?? null;
      const railBox =
        rail === null || getComputedStyle(rail).display === "none"
          ? null
          : rail.getBoundingClientRect();
      return {
        body: { left: bodyBox.left, right: bodyBox.right },
        sidebar: sidebarBox === null ? null : { right: sidebarBox.right },
        pane: { left: paneBox.left, right: paneBox.right, width: paneBox.width },
        column: {
          left: columnBox.left,
          right: columnBox.right,
          width: columnBox.width,
          maxWidth: Number.parseFloat(getComputedStyle(column).maxWidth),
        },
        editor: { left: editorBox.left },
        commentsColumn: { left: commentsBox.left, width: commentsBox.width },
        rail:
          railBox === null ? null : { left: railBox.left, right: railBox.right },
        paneClientWidth: pane.clientWidth,
        paneScrollWidth: pane.scrollWidth,
        bodyClientWidth: body.clientWidth,
        bodyScrollWidth: body.scrollWidth,
      };
    });
  const atWidths = async (widths: number[]): Promise<Layout[]> => {
    const readings: Layout[] = [];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      readings.push(await layout());
    }
    return readings;
  };
  const firstTwo = (readings: Layout[]): [Layout, Layout] => {
    const [first, second] = readings;
    if (first === undefined || second === undefined) {
      throw new Error("e2e: two viewport readings required");
    }
    return [first, second];
  };
  const shownRail = (reading: Layout): { left: number; right: number } => {
    if (reading.rail === null) throw new Error("e2e: comments rail is hidden");
    return reading.rail;
  };
  const expectFixedOrigins = (
    readings: Layout[],
    edge: (reading: Layout) => number,
  ): void => {
    const [first, second] = firstTwo(readings);
    expect(first.column.left - edge(first)).toBeCloseTo(
      second.column.left - edge(second),
      1,
    );
    expect(first.column.width).toBeLessThanOrEqual(second.column.width);
    expect(second.column.width).toBeCloseTo(second.column.maxWidth, 1);
  };

  // With no heading or thread the rail is genuinely absent, but the document
  // origin is already fixed and does not spend a wider viewport on centring.
  const expandedEmpty = await atWidths([1400, 1600]);
  expect(expandedEmpty.every((reading) => reading.rail === null)).toBe(true);
  expectFixedOrigins(expandedEmpty, (reading) => reading.sidebar?.right ?? 0);

  await page.getByRole("button", { name: "Hide document list" }).click();
  await expect(page.locator(".ub-list")).toHaveAttribute("inert", "");
  await expect(page.locator(".ub-list")).toHaveAttribute("aria-hidden", "true");
  const collapsedEmpty = await atWidths([1400, 1600]);
  expectFixedOrigins(collapsedEmpty, (reading) => reading.body.left);

  await page.getByRole("button", { name: "Show document list" }).click();
  await expect.poll(async () => (await page.locator(".ub-list").boundingBox())?.x).toBe(0);
  await expect(page.locator(".ub-list")).toBeVisible();
  await page.setViewportSize({ width: 1400, height: 800 });
  await placeCaret(page);
  await page.keyboard.type("annotate me", { delay: 15 });
  await page.keyboard.press("Shift+Home");
  await page.getByRole("button", { name: "Comment", exact: true }).and(page.locator("[data-selection-tool], .ub-composer button")).click();
  await page.keyboard.type("keep this beside the prose", { delay: 15 });
  await page.keyboard.press("Enter");
  await expect(page.locator(".ub-thread")).toBeVisible();

  const expandedPopulated = await atWidths([1400, 1600]);
  expectFixedOrigins(expandedPopulated, (reading) => reading.sidebar?.right ?? 0);
  const constrained = await atWidths([1280]);
  for (const reading of [...expandedPopulated, ...constrained]) {
    if (reading.sidebar === null) throw new Error("e2e: docked sidebar is missing");
    const leftGap = reading.editor.left - reading.sidebar.right;
    const rightGap = reading.commentsColumn.left - reading.column.right;
    expect(Math.abs(leftGap - 44)).toBeLessThanOrEqual(1);
    expect(Math.abs(rightGap - 44)).toBeLessThanOrEqual(1);
    expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(1);
    expect(reading.commentsColumn.width).toBe(352);
  }
  await page.setViewportSize({ width: 1600, height: 800 });
  for (let index = 0; index < expandedPopulated.length; index += 1) {
    const reading = expandedPopulated[index];
    const empty = expandedEmpty[index];
    if (reading === undefined || empty === undefined) {
      throw new Error("e2e: viewport readings do not line up");
    }
    expect(reading.column.left).toBeCloseTo(empty.column.left, 1);
    expect(reading.rail).not.toBeNull();
  }
  const [firstPopulated, secondPopulated] = firstTwo(expandedPopulated);
  expect(firstPopulated.column.width).toBeLessThan(firstPopulated.column.maxWidth);
  expect(secondPopulated.column.width).toBeCloseTo(secondPopulated.column.maxWidth, 1);
  expect(constrained[0]?.column.width).toBeLessThan(firstPopulated.column.width);
  const firstGap = shownRail(firstPopulated).left - firstPopulated.column.right;
  const secondGap = shownRail(secondPopulated).left - secondPopulated.column.right;
  expect(firstGap).toBeGreaterThan(0);
  expect(firstGap).toBeCloseTo(secondGap, 1);
  const firstTail = firstPopulated.body.right - shownRail(firstPopulated).right;
  const secondTail = secondPopulated.body.right - shownRail(secondPopulated).right;
  expect(secondTail - firstTail).toBeCloseTo(200 - (secondPopulated.column.width - firstPopulated.column.width), 1);

  const highlight = page.locator("[data-comment-thread]").first();
  await highlight.click();
  await expect(page.locator('.ub-thread[aria-current="true"]')).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Comments", exact: true })).toHaveCount(0);
  await expect(page.locator('[data-slot="sheet-overlay"]')).toHaveCount(0);

  await page.getByRole("button", { name: "Hide document list" }).click();
  await expect(page.locator('[data-slot="sidebar-gap"]')).toHaveCSS("width", "0px");
  const collapsedPopulated = await atWidths([1400, 1600]);
  expectFixedOrigins(collapsedPopulated, (reading) => reading.body.left);
  for (let index = 0; index < collapsedPopulated.length; index += 1) {
    const reading = collapsedPopulated[index];
    const empty = collapsedEmpty[index];
    if (reading === undefined || empty === undefined) {
      throw new Error("e2e: viewport readings do not line up");
    }
    expect(reading.column.left).toBeCloseTo(empty.column.left, 1);
  }

  // At the existing breakpoint the same pane shrinks without horizontal
  // overflow. The drawer overlays it, and a keyboard activation still opens
  // and targets the right card without changing document geometry.
  await page.getByRole("button", { name: "Show document list" }).click();
  await expect.poll(async () => (await page.locator(".ub-list").boundingBox())?.x).toBe(0);
  await page.setViewportSize({ width: 768, height: 720 });
  await page.getByRole("button", { name: "Close comments" }).click();
  await expect(page.locator(".ub-rail")).not.toBeVisible();
  await expect(page.locator(".ub-threads-toggle")).toBeFocused();
  const narrow = await layout();
  expect(narrow.column.width).toBeLessThan(secondPopulated.column.width);
  expect(narrow.column.left).toBeGreaterThanOrEqual(narrow.pane.left);
  expect(narrow.column.right).toBeLessThanOrEqual(narrow.pane.right);
  expect(narrow.editor.left - narrow.column.left).toBeGreaterThan(20);
  expect(narrow.paneScrollWidth).toBe(narrow.paneClientWidth);
  expect(narrow.bodyScrollWidth).toBe(narrow.bodyClientWidth);

  await highlight.focus();
  await page.keyboard.press("Enter");
  const selected = page.locator('.ub-thread[aria-current="true"]');
  await expect(page.locator(".ub-rail")).toBeVisible();
  await expect(selected.getByRole("button").first()).toBeFocused();
  const withDrawer = await layout();
  expect(withDrawer.column.left).toBeCloseTo(narrow.column.left, 1);
  expect(withDrawer.column.right).toBeCloseTo(narrow.column.right, 1);
  expect(shownRail(withDrawer).right).toBeCloseTo(withDrawer.body.right, 1);
  await page.getByRole("button", { name: "Close comments" }).click();
  await expect(highlight).toBeFocused();
});
