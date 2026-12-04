/**
 * Phase 46.2 — accessibility audit (CI gate).
 *
 * axe-core ke baghair deterministic checks: alt text, heading tarteeb,
 * khaali link/button, duplicate id aur lang attribute.
 */

export type A11yIssue = {
  rule: "img-alt" | "h1-missing" | "heading-order" | "link-text" | "button-text" | "duplicate-id" | "html-lang";
  detail: string;
};

const IMG_TAG = /<img\b([^>]*)>/gi;
const HEADING_TAG = /<h([1-6])\b/gi;
const ANCHOR_TAG = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
const BUTTON_TAG = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
const ID_ATTR = /\bid="([^"]+)"/gi;

function attribute(attrs: string, name: string): string | null {
  const match = new RegExp(`\\b${name}="([^"]*)"`, "i").exec(attrs);
  return match ? match[1] : null;
}

function hasAttribute(attrs: string, name: string): boolean {
  return new RegExp(`\\b${name}\\b`, "i").test(attrs);
}

function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function auditMarkup(html: string): A11yIssue[] {
  const issues: A11yIssue[] = [];

  for (const match of html.matchAll(IMG_TAG)) {
    const attrs = match[1] ?? "";
    if (!hasAttribute(attrs, "alt")) issues.push({ rule: "img-alt", detail: match[0].slice(0, 80) });
  }

  const headings: number[] = [];
  for (const match of html.matchAll(HEADING_TAG)) headings.push(Number(match[1]));

  if (!headings.includes(1)) issues.push({ rule: "h1-missing", detail: "page has no h1" });

  let previous = 0;
  for (const level of headings) {
    if (previous > 0 && level > previous + 1) {
      issues.push({ rule: "heading-order", detail: `h${level} follows h${previous}` });
      break;
    }
    previous = level;
  }

  for (const match of html.matchAll(ANCHOR_TAG)) {
    const attrs = match[1] ?? "";
    const label = textOf(match[2] ?? "");
    const hasIconLabel = hasAttribute(attrs, "aria-label") || hasAttribute(attrs, "title");

    if (!label && !hasIconLabel) issues.push({ rule: "link-text", detail: match[0].slice(0, 80) });
    if (!hasAttribute(attrs, "href")) issues.push({ rule: "link-text", detail: "anchor without href" });
  }

  for (const match of html.matchAll(BUTTON_TAG)) {
    const attrs = match[1] ?? "";
    const label = textOf(match[2] ?? "");
    const hasIconLabel = hasAttribute(attrs, "aria-label") || hasAttribute(attrs, "title");

    if (!label && !hasIconLabel) issues.push({ rule: "button-text", detail: match[0].slice(0, 80) });
  }

  const seen = new Set<string>();
  for (const match of html.matchAll(ID_ATTR)) {
    const id = match[1];
    if (seen.has(id)) issues.push({ rule: "duplicate-id", detail: id });
    seen.add(id);
  }

  if (!/<html[^>]*\blang="/i.test(html) && /<html/i.test(html)) {
    issues.push({ rule: "html-lang", detail: "html tag has no lang" });
  }

  return issues;
}

export function a11yScore(issues: readonly A11yIssue[]): number {
  return Math.max(0, 100 - issues.length * 10);
}
