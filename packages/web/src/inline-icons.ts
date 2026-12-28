import { INLINE_ICONS } from "@uberblick/schema";
import type { InlineIconName } from "@uberblick/schema";
import { createHTMLPolicy } from "./html-policy.js";

export interface InlineIconToken {
  from: number;
  to: number;
  name: InlineIconName;
}

export function inlineIconTokens(text: string): InlineIconToken[] {
  return [...text.matchAll(/:([a-z][a-z0-9]*(?:-[a-z0-9]+)*):/g)].flatMap((match) => {
    const name = match[1];
    return name !== undefined && Object.hasOwn(INLINE_ICONS, name)
      ? [{ from: match.index, to: match.index + match[0].length, name: name as InlineIconName }]
      : [];
  });
}

const iconPolicy = createHTMLPolicy("uberblick-icons", (name: string, prefix: string): string => {
  if (!Object.hasOwn(INLINE_ICONS, name) || !/^[a-zA-Z0-9_:-]+$/.test(prefix)) throw new Error("Invalid inline icon");
  const icon = INLINE_ICONS[name as InlineIconName];
  return icon.svg
    .replace(/id="([^"]+)"/g, `id="${prefix}-$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${prefix}-$1)`);
});

/** The policy generates bundled artwork from a catalog key, never HTML input. */
export function inlineIconSvg(name: InlineIconName, prefix: string): string {
  return iconPolicy.createHTML(name, prefix);
}

/** Read rendered text without inheriting nested comment controls' accessible names. */
export function inlineIconAnchorLabel(anchor: HTMLElement): string | null {
  if (anchor.querySelector(".ub-inline-icon-text, .ub-inline-icon, .ub-person-mention-text, .ub-person-pill") === null) return null;
  const visibleText = (node: Node): string => {
    if (node instanceof Element && node.getAttribute("aria-hidden") === "true") return "";
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (node instanceof Element && node.getAttribute("role") === "img") return node.getAttribute("aria-label") ?? "";
    return [...node.childNodes].map(visibleText).join("");
  };
  return [...anchor.childNodes].map(visibleText).join("").replace(/\s+/g, " ").trim();
}
