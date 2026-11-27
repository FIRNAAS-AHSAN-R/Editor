'use client';
// ─────────────────────────────────────────────────────────────────────────────
// Web-font loading for text clips. Canvas drawing silently falls back to a
// default face while a web font is still downloading, so every family used by
// a text clip must be preloaded via document.fonts.load() before the preview
// can render it — and the engine invalidated once the bytes arrive.
// ─────────────────────────────────────────────────────────────────────────────

const settled = new Set<string>();
const inFlight = new Map<string, Promise<void>>();

function loadFace(spec: string): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.load) return Promise.resolve();
  if (settled.has(spec)) return Promise.resolve();
  let p = inFlight.get(spec);
  if (!p) {
    p = document.fonts
      .load(spec, 'ABCabc123')
      .then(() => {
        settled.add(spec);
      })
      .catch(() => {})
      .finally(() => {
        inFlight.delete(spec);
      });
    inFlight.set(spec, p);
  }
  return p;
}

/** Load both weights of a family (system fonts resolve instantly). */
export function ensureTextFontLoaded(family: string): Promise<void> {
  return Promise.all([loadFace(`400 48px "${family}"`), loadFace(`700 48px "${family}"`)]).then(() => undefined);
}

/** Load every family used by the given text-clip contents. */
export function ensureTextFontsFor(families: string[]): Promise<void> {
  return Promise.all(families.map((f) => ensureTextFontLoaded(f))).then(() => undefined);
}
