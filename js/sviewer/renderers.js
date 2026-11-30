// The one registry of renderer names, shared by every element that takes a
// `renderer` attribute (ccg-sviewer-lite, ccg-sviewer and ccg-glycoviewer), so
// a renderer registered once is usable from all of them.
//
// Sites register only the names they want, via registerRenderer(), from
// their own renderers.js (e.g. glycome's src/js/renderers.js). sviewer
// itself registers just the two glycan.js built-ins, so it doesn't depend on
// every *-glycan.js renderer package (see
// workbench/plans/theme-takeover-architecture.md, Phase 5).
import { SVGRenderer, CanvasRenderer } from 'glycan.js';

// An entry is either the renderer class itself, or (for renderers that pull
// in a whole extra library, e.g. the sketch/legra modes' roughjs/legra) a
// function returning a dynamic import() promise for it, so that library
// only loads the first time it's selected.
export const renderers = new Map(Object.entries({
    svg: SVGRenderer,
    canvas: CanvasRenderer,
}));

// The guard exists because registration is spread across independent call
// sites, so two unrelated callers claiming the same name would otherwise be
// easy to miss.
export function registerRenderer(name, loader) {
    if (renderers.has(name)) {
        console.warn(`sviewer: overwriting renderer registration for "${name}"`);
    }
    renderers.set(name, loader);
}

// The renderer class registered as `name`, loading it first if it's a lazy
// entry. No name, or an unknown one, gives plain SVGRenderer; an unknown
// name also warns, since it usually means whatever registers it isn't
// imported on the page.
export async function resolveRenderer(name, registry = renderers, elementName = 'sviewer') {
    const entry = name ? registry.get(name) : null;
    if (!entry) {
        if (name) {
            console.warn(`${elementName}: unknown renderer "${name}", falling back to plain SVGRenderer - is whatever registers it imported on this page?`);
        }
        return SVGRenderer;
    }
    return typeof entry === 'function' && !entry.prototype ? await entry() : entry;
}
