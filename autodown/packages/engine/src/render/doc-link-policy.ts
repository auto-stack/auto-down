// Document link policy seam (auto-jade PLAN-046): read-only renders
// (StreamingRenderer) have no per-node context, so the document format and
// the app-facing standard-link handler register here once per mounted
// document — the same shape as the wikilink opener seam, scoped by identity
// so unmounting one document never clears another's policy.
//
// - format 'ad'  : `[[Target]]` / `[[Target#anchor]]` are wiki links
//                  (unchanged behavior).
// - format 'md'  : Markdown keeps `[[..]]` LITERAL — the wikilink node
//                  renders as its source text and emits nothing. Library
//                  extensions must be chosen explicitly; they are not on
//                  by default for Markdown.
// - openDocLink  : when set, a standard `[text](href)` link whose href is a
//                  relative document target is handed to the app instead of
//                  navigating; the raw href is passed through untouched
//                  (path, query and #anchor) so the host resolves it against
//                  the source file's directory.
// - openWikiLink : when set, a wiki link click is handed to the app as
//                  (title, blockId) — read-only navigation for AutoDown
//                  documents. Without it the label stays inert.

export type DocFormat = 'ad' | 'md'

export type DocLinkPolicy = {
  format: DocFormat
  openDocLink?: (href: string) => void
  openWikiLink?: (title: string, blockId?: string) => void
}

let policy: DocLinkPolicy | null = null

/** Register (or clear with null) the active document's link policy. */
export function setDocLinkPolicy(p: DocLinkPolicy | null): void {
  policy = p
}

/** The currently registered policy (identity checks on unmount). */
export function currentDocLinkPolicy(): DocLinkPolicy | null {
  return policy
}

/** No registered policy = legacy behavior (wiki links), so plain renders are unchanged. */
export function wikilinksAreLinks(): boolean {
  return policy == null || policy.format === 'ad'
}

/** External targets never go through the document link handler. */
export function isExternalHref(href: string): boolean {
  if (href.startsWith('//')) return true // protocol-relative
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) return true // http:, https:, mailto:, ...
  if (href.startsWith('#')) return false // same-document anchor
  if (href.startsWith('/')) return false // workspace-root relative
  return false
}

/** Whether the active policy routes standard document links to the app. */
export function hasDocLinkHandler(): boolean {
  return policy != null && policy.openDocLink != null
}

/** Hand a wiki link click to the app as (title, blockId). */
export function openPolicyWikilink(title: string, blockId?: string): void {
  policy?.openWikiLink?.(title, blockId)
}

/** Hand a standard link's raw href to the app; false = not intercepted. */
export function openDocLink(href: string): boolean {
  if (!policy || !policy.openDocLink) return false
  if (isExternalHref(href)) return false
  policy.openDocLink(href)
  return true
}
