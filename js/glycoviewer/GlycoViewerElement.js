'use strict';
import Sugar from 'glycan.js/sugar';
import { IO as Iupac } from 'glycan.js/iupac';
import { SugarAwareLayout } from 'glycan.js';
import { composeAsync } from 'glycan.js/compositor';
import { BRANCH, SOURCES } from 'glycan.js/composite';
import { withComposite } from './CompositeRenderer.js';
import { renderers, resolveRenderer } from '../sviewer/renderers.js';

class IupacSugar extends Iupac(Sugar) {}

// Margin around the drawing, in residue widths (SVGRenderer.scaleToFit).
const FIT_PADDING = { side: 0.25, top: 0.25 };

// Shadow-DOM stylesheet: the default --gjs-composite-* variables plus theme
// variants. Page styles can override the variables on the element, and
// style its internals through ::part().
const SHADOW_CSS = `
:host {
    /* Colours are light-dark(light, dark) pairs, so they follow the page's
       colour scheme (the site sets color-scheme). The motif opacity can't
       switch with it (light-dark() only takes colours), so the dark motif
       colours are brighter than they'd look: at 0.3 opacity on a dark page
       (about #1e1b24) they show like a 0.45 tint of the deeper colour. */
    display: block;
    position: relative;
    --gjs-composite-arc-neuac-color:           light-dark(#a64d79, #e091b8);
    --gjs-composite-arc-neugc-color:           light-dark(#7daad8, #93c5f0);
    --gjs-composite-arc-stroke-width:          3px;
    --gjs-composite-wedge-fuc-color:           light-dark(#e74c3c, #f87171);
    --gjs-composite-motif-opacity:             0.3;
    --gjs-composite-motif-type-1-chain:        light-dark(#fde68a, #a57600);
    --gjs-composite-motif-type-2-chain:        light-dark(#bae6fd, #065e87);
    --gjs-composite-motif-lacdinac:            light-dark(#fecaca, #92100c);
    --gjs-composite-motif-polylactosamine:     light-dark(#7dd3fc, #004e78);
    --gjs-composite-motif-matriglycan:         light-dark(#d8b4fe, #4c1e8e);
    --gjs-composite-motif-heparan-repeat:      light-dark(#a7f3d0, #085236);
    --gjs-composite-motif-chondroitin-repeat:  light-dark(#86efac, #084e15);
    --gjs-composite-motif-keratan-repeat:      light-dark(#fbbf24, #7b4e00);
    /* Branch-label pills take the site's button styling (glycosuite.css
       button.glyco): its background, the darker active/hover colour, its
       border and shadow size. sviewer's --button-default-background-color
       still overrides the background, as on its palette buttons. */
    --gjs-composite-branch-pill-background:    var(--button-default-background-color, var(--darker-medium-main-color, #555));
    --gjs-composite-branch-pill-selected-background: var(--darker-main-color, var(--selection-color, grey));
    --gjs-composite-branch-pill-border:        var(--main-border-color, rgba(0, 0, 0, 0.35));
    --gjs-composite-branch-pill-shadow-size:   3px;
    --gjs-composite-branch-label-font-size:    26px;
    --gjs-composite-branch-label-font-family:  sans-serif;
    --gjs-composite-branch-label-font-weight:  bold;
    --gjs-composite-count-badge-color:         light-dark(#0066cc, #60a5fa);
    --gjs-composite-count-badge-font-size:     22px;
    --gjs-composite-sig-stroke-color:          light-dark(#222, #ffffff);
    --gjs-composite-sig-stroke-width:          2px;
    --gjs-composite-nonsig-stroke-color:       light-dark(#999, #888888);
    --gjs-composite-residue-opacity:           1;
}

/* Theme variants: add the class to the element, e.g.
   <ccg-glycoviewer class="theme-dark">. Page styles on ccg-glycoviewer itself
   still win over these. */

/* Deuteranopia-safe palette */
:host(.theme-cb-safe) {
    --gjs-composite-arc-neuac-color:           #882255;
    --gjs-composite-arc-neugc-color:           #004488;
    --gjs-composite-wedge-fuc-color:           #cc6677;
    --gjs-composite-motif-type-1-chain:        #eecc66;
    --gjs-composite-motif-type-2-chain:        #99ddff;
    --gjs-composite-motif-lacdinac:            #ee99aa;
    --gjs-composite-motif-polylactosamine:     #44bbff;
    --gjs-composite-motif-matriglycan:         #bb99ff;
    --gjs-composite-motif-heparan-repeat:      #77ccaa;
    --gjs-composite-motif-chondroitin-repeat:  #66bb66;
    --gjs-composite-motif-keratan-repeat:      #ddaa33;
    --gjs-composite-sig-stroke-color:          #000000;
}

/* High-contrast greys for printing */
:host(.theme-print) {
    --gjs-composite-arc-neuac-color:           #000000;
    --gjs-composite-arc-neugc-color:           #444444;
    --gjs-composite-wedge-fuc-color:           #000000;
    --gjs-composite-motif-opacity:             0.15;
    --gjs-composite-residue-opacity:           1;
    --gjs-composite-diverging-fill:            #cccccc;
    --gjs-composite-motif-type-1-chain:        #dddddd;
    --gjs-composite-motif-type-2-chain:        #bbbbbb;
    --gjs-composite-motif-lacdinac:            #eeeeee;
    --gjs-composite-motif-polylactosamine:     #aaaaaa;
    --gjs-composite-motif-matriglycan:         #cccccc;
    --gjs-composite-motif-heparan-repeat:      #dddddd;
    --gjs-composite-motif-chondroitin-repeat:  #cccccc;
    --gjs-composite-motif-keratan-repeat:      #eeeeee;
    --gjs-composite-branch-label-color:        #000000;
    --gjs-composite-branch-pill-background:    #ffffff;
    --gjs-composite-sig-stroke-color:          #000000;
    --gjs-composite-sig-stroke-width:          2px;
    --gjs-composite-nonsig-stroke-color:       #666666;
}

/* Fainter highlights on paper, whatever the theme */
@media print {
    :host {
        --gjs-composite-motif-opacity:         0.15;
        --gjs-composite-residue-opacity:       1;
    }
}

/* The dark colours on any page, whatever its colour scheme. */
:host(.theme-dark) {
    color-scheme: dark;
}

/* Text follows the page's colour scheme (the site sets color-scheme, which
   light-dark() reads). Labels drawn without their own fill (linkage labels)
   default to black in SVG: give them the page's text colour in a dark
   scheme, as ccg-sviewer-lite does. Renderers that set a fill keep theirs. */
svg text:not([fill]) {
    fill: light-dark(black, var(--text-color, #e6e3ec));
}

/* Branch labels sit on pills. Their text is the site's button text colour
   (--foreground-color); without one, black or white by the pill's
   lightness, as on sviewer's palette buttons, worked out on the text itself
   so it follows hover and selection. --gjs-composite-branch-label-color
   still overrides both. */
[data-branch] text {
    fill: var(--gjs-composite-branch-label-color, var(--foreground-color, white)) !important;
}
@supports (color: oklch(from red l c h)) {
    [data-branch] text {
        fill: var(--gjs-composite-branch-label-color, var(--foreground-color,
            oklch(from var(--gjs-composite-branch-pill-background) clamp(0, (0.7 / l - 1) * infinity, 1) 0 h))) !important;
    }
}
[data-branch]:hover {
    --gjs-composite-branch-pill-background: var(--gjs-composite-branch-pill-selected-background);
}

.canvas {
    width: 100%;
    height: 100%;
}
/* The renderer's SVG fills the box exactly, so the drawing is fitted to the
   element's size (scaleToFit's viewBox, "meet") instead of growing past it
   with the drawing's own aspect ratio. */
.canvas > svg {
    display: block;
    width: 100%;
    height: 100%;
}
/* A canvas renderer's canvas too, shown at the box's size whatever its
   pixel size (knit renders up to 3x finer than its drawing), as in
   ccg-sviewer-lite. */
.canvas > canvas {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
}
`;

let _template = null;
function getTemplate() {
    if (!_template) {
        _template = document.createElement('template');
        _template.innerHTML = `<style>${SHADOW_CSS}</style><div class="canvas gjs-composite-renderer" part="canvas"></div>`;
    }
    return _template;
}

export class GlycoViewerElement extends HTMLElement {
    static get observedAttributes() {
        return [
            'mode', 'conditions', 'colormap',
            'significance-threshold', 'significance-field',
            'sialylation', 'fucosylation', 'badges', 'renderer',
        ];
    }

    /** The shared name → renderer registry (see ../sviewer/renderers.js). */
    static get RegisteredRenderers() {
        return renderers;
    }

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this.shadowRoot.appendChild(getTemplate().content.cloneNode(true));
        this._canvas   = this.shadowRoot.querySelector('.canvas');
        this._renderer = null;
        this._renderScheduled = false;

        // _explicitStructures: set via .structures property; takes priority over text content
        this._explicitStructures = null;
        // _explicitComposite: set via .composite property; bypasses compose() entirely
        this._explicitComposite  = null;
        this._theme              = undefined;
        // _rendererClass: set via .rendererClass; takes priority over the renderer attribute
        this._rendererClass      = null;
        // Bumped on every render, so a render still waiting on its renderer
        // class can tell a later one has started and give up.
        this._renderCount        = 0;
        // The selected branch labels (e.g. ['V', 'Y']): only glycans carrying
        // all of them are counted. Cleared whenever the glycans change, since
        // the letters can then mean different branches.
        this._selectedBranches   = [];

        // Keeps --gjs-px (drawing units per screen pixel) current as the
        // element resizes, for things drawn in true screen pixels (the
        // branch pills' shadows).
        this._resizeObserver = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(() => this._updatePixelScale())
            : null;

        // Watch for text-content changes on the light-DOM side
        this._observer = new MutationObserver(() => {
            this._selectedBranches = [];
            this._scheduleRender();
        });

        // Click a branch label to select just that branch (again to clear
        // it); shift-click to add it to, or take it out of, the selection.
        // A click anywhere else clears the selection.
        this._canvas.addEventListener('click', (ev) => {
            const label = ev.composedPath().find(node => node.getAttribute && node.hasAttribute('data-branch'));
            const current = this._selectedBranches;
            if (!label) {
                if (current.length) this.selectedBranches = [];
                return;
            }
            const branch = label.getAttribute('data-branch');
            if (ev.shiftKey) {
                this.selectedBranches = current.includes(branch)
                    ? current.filter(b => b !== branch)
                    : [...current, branch];
            } else {
                this.selectedBranches = (current.length === 1 && current[0] === branch) ? [] : [branch];
            }
        });
    }

    // ── Property API ────────────────────────────────────────────────────────────

    /** Set an array of {sequence, weight} or {sequence, weights, stats} objects. */
    set structures(value) {
        this._explicitStructures = (value && value.length > 0) ? value : null;
        this._explicitComposite  = null;
        this._selectedBranches   = [];
        this._scheduleRender();
    }
    get structures() { return this._explicitStructures; }

    /** Bypass compose() and supply a pre-built CompositeSugar directly. */
    set composite(value) {
        this._explicitComposite  = value || null;
        this._explicitStructures = null;
        this._selectedBranches   = [];
        this._scheduleRender();
    }
    get composite() { return this._explicitComposite; }

    /**
     * Any glycan.js renderer class (SVGRenderer, CanvasRenderer or a subclass
     * such as a *-glycan.js renderer). It gets the composite overlays mixed in.
     * Takes priority over the `renderer` attribute; set null to go back to it.
     */
    set rendererClass(value) {
        this._rendererClass = value || null;
        this._scheduleRender();
    }
    get rendererClass() { return this._rendererClass; }

    /** Registered renderer name, as for ccg-sviewer-lite (e.g. "svg", "canvas"). */
    get renderer()  { return this.getAttribute('renderer'); }
    set renderer(v) {
        if (v) this.setAttribute('renderer', v);
        else this.removeAttribute('renderer');
    }

    async getRendererClass() {
        if (this._rendererClass) return this._rendererClass;
        return resolveRenderer(this.renderer, this.constructor.RegisteredRenderers, 'ccg-glycoviewer');
    }

    /**
     * The selected branch labels (e.g. ['V', 'Y']): only glycans carrying all
     * of them are counted; [] counts all. The drawing keeps its layout:
     * residues the selected glycans lack are faded in place, and percentages
     * are of the selected glycans. Fires `branchselect` with { branches }.
     */
    set selectedBranches(value) {
        const branches = [...new Set(value || [])];
        const current = this._selectedBranches;
        if (branches.length === current.length && branches.every((b, i) => b === current[i])) return;
        this._selectedBranches = branches;
        this.dispatchEvent(new CustomEvent('branchselect', {
            detail: { branches },
            bubbles: true, composed: true,
        }));
        this._scheduleRender();
    }
    get selectedBranches() { return [...this._selectedBranches]; }

    /** Partial theme override merged on top of DEFAULT_THEME at construction time. */
    set theme(value) {
        this._theme = value;
        this._scheduleRender();
    }

    // ── Attribute reflection ─────────────────────────────────────────────────────

    attributeChangedCallback(name, oldVal, newVal) {
        if (oldVal !== newVal) this._scheduleRender();
    }

    get mode()       { return this.getAttribute('mode') || 'single'; }
    set mode(v)      { this.setAttribute('mode', v); }

    get sialylation()  { return this.getAttribute('sialylation')  || 'collapsed'; }
    set sialylation(v) { this.setAttribute('sialylation', v); }

    get fucosylation()  { return this.getAttribute('fucosylation')  || 'collapsed'; }
    set fucosylation(v) { this.setAttribute('fucosylation', v); }

    get conditions() {
        const attr = this.getAttribute('conditions');
        return attr ? attr.split(/[,\s]+/).filter(Boolean) : null;
    }
    set conditions(v) {
        this.setAttribute('conditions', Array.isArray(v) ? v.join(',') : String(v));
    }

    // ── Lifecycle ────────────────────────────────────────────────────────────────

    connectedCallback() {
        this._observer.observe(this, { childList: true, characterData: true, subtree: true });
        if (this._resizeObserver) this._resizeObserver.observe(this);
        this._scheduleRender();
    }

    disconnectedCallback() {
        this._observer.disconnect();
        if (this._resizeObserver) this._resizeObserver.disconnect();
        this._destroyRenderer();
    }

    // ── Text-content parsing ─────────────────────────────────────────────────────

    /**
      * Read whitespace-separated sequences from the element's text content.
      * Each non-empty line becomes {sequence, weight: 1}.
      */
    _parseTextStructures() {
        const text = this.textContent || '';
        return text
            .split(/\n/)
            .map(line => line.trim())
            .filter(Boolean)
            .map(sequence => ({ sequence, weight: 1 }));
    }

    // ── Render scheduling ────────────────────────────────────────────────────────

    _scheduleRender() {
        if (this._renderScheduled) return;
        this._renderScheduled = true;
        queueMicrotask(() => {
            this._renderScheduled = false;
            if (this.isConnected) this._render();
        });
    }

    async _render() {
        const renderCount = ++this._renderCount;

        // Resolve composite
        let composite = this._explicitComposite;
        // Each input glycan's weights, by compose() index, for counting a
        // selection. Unknown for a pre-built composite (each counts as 1).
        let sourceWeights = null;

        // Set when this render composed glycans: progress reports go on
        // through drawing, and 'done' comes once it's drawn.
        let progress = null;
        let composedTotal = 0;

        if (!composite) {
            const structures = this._explicitStructures || this._parseTextStructures();
            sourceWeights = structures.map(s => s.weights || { default: s.weight ?? 1 });
            if (!structures || structures.length === 0) {
                this._destroyRenderer();
                return;
            }
            // The same glycans as last time (a selection, theme or size
            // change): reuse the composite rather than compose them again.
            const key = this._explicitStructures || this.textContent;
            const report = detail => {
                this._progressOpen = detail.phase !== 'done';
                this.dispatchEvent(new CustomEvent('composeprogress', {
                    detail, bubbles: true, composed: true,
                }));
            };
            if (this._composed && this._composed.key === key) {
                composite = this._composed.composite;
                // A render superseded after composing left its report open:
                // this one draws, so it finishes the report.
                if (this._progressOpen) {
                    progress = report;
                    composedTotal = structures.length;
                }
            } else {
                // Composed a slice at a time, so the page can redraw and show
                // progress: 'composeprogress' events, { phase, step, total },
                // phases parse, merge, finish, draw, then done (once drawn).
                // A newer render stops this one between slices.
                const total = structures.length;
                composedTotal = total;
                progress = report;
                progress({ phase: 'parse', step: 0, total });
                try {
                    composite = await composeAsync(structures, {
                        SugarClass: IupacSugar,
                        onProgress: progress,
                        cancelled: () => renderCount !== this._renderCount,
                    });
                } catch (err) {
                    progress({ phase: 'done', step: total, total, failed: true });
                    this._dispatchError(err);
                    return;
                }
                if (!composite) return; // superseded by a later render
                this._composed = { key, composite };
            }
        }

        let RendererClass;
        try {
            RendererClass = withComposite(await this.getRendererClass());
        } catch (err) {
            if (progress) progress({ phase: 'done', step: composedTotal, total: composedTotal, failed: true });
            this._dispatchError(err);
            return;
        }
        if (renderCount !== this._renderCount) return; // superseded by a later render

        if (progress) {
            // Drawing a large composite takes a while in one go: say so, and
            // let the page paint that before it starts.
            progress({ phase: 'draw', step: 0, total: 1 });
            await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
            if (renderCount !== this._renderCount) return;
        }

        this._destroyRenderer();

        // The selected branches' glycans: those containing every selected
        // branch's residue. Letters not in this composite are ignored.
        // Cost: one pass over the residues, plus one per selected branch.
        let selection = null;
        const selectedBranches = [];
        for (const branch of this._selectedBranches) {
            const branchResidue = composite.composition().find(res => res.getTag(BRANCH) === branch);
            if (!branchResidue) continue;
            selectedBranches.push(branch);
            const sources = branchResidue.getTag(SOURCES) || new Set();
            selection = selection
                ? new Set([...selection].filter(i => sources.has(i)))
                : new Set(sources);
        }

        const options = {
            selection,
            sourceWeights,
            selectedBranches,
            mode:                  this.mode,
            conditions:            this.conditions,
            colormap:              this.getAttribute('colormap')               || undefined,
            significanceThreshold: parseFloat(this.getAttribute('significance-threshold')) || 0.05,
            significanceField:     this.getAttribute('significance-field')     || 'qvalue',
            sialylation:           this.sialylation,
            fucosylation:          this.fucosylation,
            badges:                this.hasAttribute('badges'),
            theme:                 this._theme,
            emitParts:             true,
            useCssVariables:       true,
        };

        const renderer = new RendererClass(this._canvas, SugarAwareLayout, options);
        renderer.LayoutEngine = SugarAwareLayout;
        this._renderer = renderer;
        renderer.addSugar(composite);

        await renderer.constructor.SYMBOLS;

        await renderer.appendSymbols();

        const refreshP = renderer.refresh();

        refreshP.then(() => {
            if (this._renderer !== renderer) return; // superseded by a later render
            // Fit once the overlays (labels, arcs) are drawn too, so they're
            // inside the view, with a quarter-residue margin.
            try {
                renderer.scaleToFit(FIT_PADDING);
                this._updatePixelScale();
            } catch (_) {
                // scaleToFit() reads the rendered SVG's getBBox(), which some minimal
                // SVG environments (e.g. jsdom) don't implement. It's cosmetic viewBox
                // autosizing, so skip it rather than fail the whole render.
            }
            this.dispatchEvent(new CustomEvent('rendered', {
                detail: { composite },
                bubbles: true, composed: true,
            }));
            if (progress) progress({ phase: 'done', step: composedTotal, total: composedTotal });
        }).catch(err => {
            if (progress) progress({ phase: 'done', step: composedTotal, total: composedTotal, failed: true });
            this._dispatchError(err);
        });
    }

    // Drawing units per screen pixel: the viewBox scaled into the SVG's box
    // ("meet", so the larger ratio wins). Cost: two layout reads.
    _updatePixelScale() {
        const svg = this._canvas.querySelector('svg');
        const viewBox = svg && svg.viewBox && svg.viewBox.baseVal;
        if (!viewBox || !viewBox.width || !svg.clientWidth || !svg.clientHeight) return;
        const scale = Math.max(viewBox.width / svg.clientWidth, viewBox.height / svg.clientHeight);
        this._canvas.style.setProperty('--gjs-px', String(scale));
    }

    _destroyRenderer() {
        if (this._renderer) {
            this._renderer.removeAllSugars();
            this._renderer = null;
        }
        // Remove the SVG the renderer appended to _canvas
        while (this._canvas.firstChild) {
            this._canvas.removeChild(this._canvas.firstChild);
        }
    }

    _dispatchError(err) {
        // error events on media/resource elements don't bubble (matches <img>, <video> convention)
        this.dispatchEvent(new CustomEvent('error', {
            detail: { error: err },
            bubbles: false, composed: false,
        }));
    }
}

// The tag is registered as a thin subclass whose lifecycle callbacks call
// super. customElements.define() captures a class's callbacks once, so
// wrapping them on a prototype afterwards normally has no effect. Going
// through super looks GlycoViewerElement's up at call time instead, so code
// that wraps them on LifecycleBase after the element is defined (e.g.
// hugo-theme-glyco's theme-takeover.js) does take effect. This mirrors
// ccg-sviewer and its siblings, which reach ccg-sviewer-lite's class
// through super.
class RegisteredGlycoViewer extends GlycoViewerElement {
    static get LifecycleBase() { return GlycoViewerElement; }
    connectedCallback() { return super.connectedCallback(); }
    disconnectedCallback() { return super.disconnectedCallback(); }
    attributeChangedCallback(...args) { return super.attributeChangedCallback(...args); }
}

try {
    const _registry = (typeof window !== 'undefined' && window.customElements) || customElements;
    if (!_registry.get('ccg-glycoviewer')) {
        _registry.define('ccg-glycoviewer', RegisteredGlycoViewer);
    }
} catch (_) {}

export default GlycoViewerElement;
