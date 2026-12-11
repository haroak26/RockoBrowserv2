/** Cheap shape check so the heavy OpenUI renderer only loads when needed. */

const OPENUI_FENCE = /```(?:openui(?:-lang)?)?[ \t]*\r?\n([\s\S]*?)```/i;

/**
 * Models sometimes wrap OpenUI Lang in a Markdown fence even when asked not to.
 * Passing the fence to the renderer breaks it, so unwrap the source first.
 */
export function adaptiveUiSource(text: string): string {
  const trimmed = text.trim();
  const fenced = OPENUI_FENCE.exec(trimmed);
  return (fenced ? fenced[1] : trimmed).trim();
}

export function looksLikeAdaptiveUi(text: string): boolean {
  return /(^|\n)\s*root\s*=\s*[A-Za-z_]\w*\s*\(/.test(adaptiveUiSource(text));
}
