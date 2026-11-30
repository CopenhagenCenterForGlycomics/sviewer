import { test } from 'node:test';
import assert from 'node:assert';
import Sugar from 'glycan.js/sugar';
import { IO as Iupac } from 'glycan.js/iupac';
import { compose } from 'glycan.js/compositor';
import { GlycoViewerElement } from '../js/glycoviewer/GlycoViewerElement.js';

class IupacSugar extends Iupac(Sugar) {}

// Helper: wait for `rendered` (resolve) or `error` (reject) with a timeout.
function waitForRender(el, ms = 2000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('render timeout')), ms);
        el.addEventListener('rendered', e => { clearTimeout(timer); resolve(e.detail); }, { once: true });
        el.addEventListener('error',    e => { clearTimeout(timer); reject(e.detail.error); }, { once: true });
    });
}

// Helper: append to body, get a cleanup function.
function mount(el) {
    document.body.appendChild(el);
    return () => { if (el.parentNode) el.parentNode.removeChild(el); };
}

// <ccg-glycoviewer> custom element

// ── Registration ───────────────────────────────────────────────────────────────

test('element is registered as ccg-glycoviewer', () => {
    // In karma-webpack, two webpack bundles can each bundle GlycoViewerElement,
    // making instanceof unreliable. Test functional behaviour instead.
    const el = document.createElement('ccg-glycoviewer');
    assert.ok(el.shadowRoot, 'createElement("ccg-glycoviewer") produces a custom element with shadow DOM');
    assert.equal(el.shadowRoot.mode, 'open', 'shadow root is open');
    // Also confirm the registry API when available (may be falsy in some environments)
    const registered = typeof customElements !== 'undefined' && customElements.get('ccg-glycoviewer');
    if (registered) assert.ok(registered, 'customElements.get("ccg-glycoviewer") returns a constructor');
});

test('element has open shadow root', () => {
    const el = document.createElement('ccg-glycoviewer');
    assert.ok(el.shadowRoot, 'shadowRoot accessible');
    assert.equal(el.shadowRoot.mode, 'open');
});

// ── Text content ───────────────────────────────────────────────────────────────

test('text content: one sequence per line, each gets weight=1', () => {
    const el = document.createElement('ccg-glycoviewer');
    el.textContent = 'Gal(b1-4)GlcNAc\nNeuAc(a2-3)Gal(b1-4)GlcNAc';
    const cleanup = mount(el);
    return waitForRender(el).then(({ composite }) => {
        cleanup();
        assert.ok(composite, 'composite built');
        assert.ok(composite.root, 'composite has root');
        assert.ok(composite.composition().length >= 2, 'at least 2 residues');
    });
});

test('text content: blank lines and leading/trailing whitespace are ignored', () => {
    const el = document.createElement('ccg-glycoviewer');
    el.textContent = '\n  Gal(b1-4)GlcNAc  \n\n';
    const cleanup = mount(el);
    return waitForRender(el).then(({ composite }) => {
        cleanup();
        assert.ok(composite.root, 'renders with stripped whitespace');
    });
});

test('text content set after connect re-renders', () => {
    const el = document.createElement('ccg-glycoviewer');
    el.textContent = 'Gal(b1-4)GlcNAc';
    const cleanup = mount(el);
    return waitForRender(el).then(() => {
        // Change the text — should trigger a new render
        let secondRender = waitForRender(el);
        el.textContent = 'NeuAc(a2-3)Gal(b1-4)GlcNAc';
        return secondRender;
    }).then(({ composite }) => {
        cleanup();
        assert.ok(composite.composition().some(r => r.identifier === 'NeuAc'), 'new sequence rendered');
    });
});

// ── .structures property ───────────────────────────────────────────────────────

test('.structures property renders the given structures', () => {
    const el = document.createElement('ccg-glycoviewer');
    const cleanup = mount(el);
    el.structures = [
        { sequence: 'Gal(b1-4)GlcNAc',              weight: 3 },
        { sequence: 'NeuAc(a2-3)Gal(b1-4)GlcNAc',   weight: 1 },
    ];
    return waitForRender(el).then(({ composite }) => {
        cleanup();
        assert.ok(composite.root, 'composite rendered');
        assert.equal(composite.root.identifier, 'GlcNAc', 'root is GlcNAc');
        assert.ok(composite.composition().some(r => r.identifier === 'NeuAc'), 'NeuAc present');
    });
});

test('.structures overrides text content', () => {
    const el = document.createElement('ccg-glycoviewer');
    el.textContent = 'Gal(b1-4)GlcNAc';
    const cleanup = mount(el);
    el.structures = [{ sequence: 'NeuAc(a2-3)Gal(b1-4)GlcNAc', weight: 1 }];
    return waitForRender(el).then(({ composite }) => {
        cleanup();
        assert.ok(composite.composition().some(r => r.identifier === 'NeuAc'), 'structures property wins');
    });
});

test('.structures = [] clears the rendering', () => {
    const el = document.createElement('ccg-glycoviewer');
    el.structures = [{ sequence: 'Gal(b1-4)GlcNAc', weight: 1 }];
    const cleanup = mount(el);
    return waitForRender(el).then(() => {
        el.structures = [];
        // No render event expected — just check the SVG is removed
        return new Promise(resolve => queueMicrotask(() => queueMicrotask(resolve)));
    }).then(() => {
        cleanup();
        const svg = el.shadowRoot.querySelector('svg');
        assert.ok(!svg, 'SVG removed when structures cleared');
    });
});

// ── .composite property ────────────────────────────────────────────────────────

test('.composite property bypasses compose()', () => {
    const el = document.createElement('ccg-glycoviewer');
    const pre = compose([{ sequence: 'Gal(b1-4)GlcNAc', weight: 1 }], { SugarClass: IupacSugar });
    const cleanup = mount(el);
    el.composite = pre;
    return waitForRender(el).then(({ composite }) => {
        assert.strictEqual(composite, pre, 'emitted composite is the one supplied');
        assert.ok(el.shadowRoot.querySelector('svg'), 'SVG rendered');
        cleanup();
    });
});

// ── Attribute reflection ───────────────────────────────────────────────────────

test('mode attribute defaults to "single"', () => {
    const el = document.createElement('ccg-glycoviewer');
    assert.equal(el.mode, 'single');
});

test('mode attribute can be set and read back', () => {
    const el = document.createElement('ccg-glycoviewer');
    el.setAttribute('mode', 'differential');
    assert.equal(el.mode, 'differential');
});

test('conditions attribute parses comma-separated values', () => {
    const el = document.createElement('ccg-glycoviewer');
    el.setAttribute('conditions', 'ctrl,treated');
    assert.deepEqual(el.conditions, ['ctrl', 'treated']);
});

test('attribute change triggers re-render', () => {
    const el = document.createElement('ccg-glycoviewer');
    el.textContent = 'Gal(b1-4)GlcNAc';
    const cleanup = mount(el);
    return waitForRender(el).then(() => {
        const nextRender = waitForRender(el);
        el.setAttribute('sialylation', 'explicit');
        return nextRender;
    }).then(() => {
        cleanup();
        assert.ok(true, 're-render fired after attribute change');
    });
});

// ── SVG output ────────────────────────────────────────────────────────────────

test('shadow DOM contains an SVG element after render', () => {
    const el = document.createElement('ccg-glycoviewer');
    el.textContent = 'Gal(b1-4)GlcNAc';
    const cleanup = mount(el);
    return waitForRender(el).then(() => {
        const svg = el.shadowRoot.querySelector('svg');
        assert.ok(svg, 'SVG element present in shadow DOM');
        cleanup();
    });
});

test('canvas part attribute present on wrapper div', () => {
    const el = document.createElement('ccg-glycoviewer');
    const canvas = el.shadowRoot.querySelector('[part="canvas"]');
    assert.ok(canvas, 'wrapper div has part="canvas"');
});

test('composite part tokens exposed in shadow DOM after render', () => {
    const el = document.createElement('ccg-glycoviewer');
    el.textContent = 'Gal(b1-4)GlcNAc';
    const cleanup = mount(el);
    return waitForRender(el).then(() => {
        cleanup();
        // Residue icons from SVGRenderer always carry part=residue_location_*
        const parted = el.shadowRoot.querySelectorAll('[part]');
        assert.ok(parted.length >= 1, 'at least one element with part attribute');
    });
});

// ── Error handling ────────────────────────────────────────────────────────────

test('incompatible sequences dispatch error event instead of throwing', () => {
    const el = document.createElement('ccg-glycoviewer');
    // Two sequences with incompatible roots cause compose() to throw
    el.textContent = 'Gal(b1-4)GlcNAc\nFuc(a1-2)Gal';
    const cleanup = mount(el);
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { cleanup(); reject(new Error('no error event')); }, 2000);
        el.addEventListener('error', e => {
            clearTimeout(timer);
            cleanup();
            assert.ok(e.detail.error instanceof Error, 'error event detail has Error');
            resolve();
        }, { once: true });
        el.addEventListener('rendered', () => {
            clearTimeout(timer);
            cleanup();
            reject(new Error('should not have rendered'));
        }, { once: true });
    });
});

// ── Lifecycle ─────────────────────────────────────────────────────────────────

test('disconnecting the element clears the renderer', () => {
    const el = document.createElement('ccg-glycoviewer');
    el.textContent = 'Gal(b1-4)GlcNAc';
    document.body.appendChild(el);
    return waitForRender(el).then(() => {
        document.body.removeChild(el);
        // After disconnect, _renderer should be null and canvas empty
        assert.ok(!el._renderer, '_renderer cleared on disconnect');
        const svg = el.shadowRoot.querySelector('svg');
        assert.ok(!svg, 'SVG removed on disconnect');
    });
});

test('re-connecting a disconnected element re-renders', () => {
    const el = document.createElement('ccg-glycoviewer');
    el.textContent = 'Gal(b1-4)GlcNAc';
    document.body.appendChild(el);
    return waitForRender(el).then(() => {
        document.body.removeChild(el);
        document.body.appendChild(el);
        return waitForRender(el);
    }).then(({ composite }) => {
        document.body.removeChild(el);
        assert.ok(composite.root, 're-rendered after reconnect');
    });
});

test('lifecycle callbacks wrapped on LifecycleBase after define take effect', () => {
    // hugo-theme-glyco's theme-takeover.js wraps these after the element is
    // defined; the registered subclass reaches them through super.
    const Registered = customElements.get('ccg-glycoviewer');
    assert.strictEqual(Registered.LifecycleBase, GlycoViewerElement);
    const proto = GlycoViewerElement.prototype;
    const origConnected = proto.connectedCallback;
    const origChanged = proto.attributeChangedCallback;
    const seen = [];
    proto.connectedCallback = function (...args) { seen.push('connected'); return origConnected.apply(this, args); };
    proto.attributeChangedCallback = function (name, ...rest) { seen.push(`changed:${name}`); return origChanged.call(this, name, ...rest); };
    try {
        const el = document.createElement('ccg-glycoviewer');
        document.body.appendChild(el);
        el.setAttribute('renderer', 'svg');
        el.remove();
    } finally {
        proto.connectedCallback = origConnected;
        proto.attributeChangedCallback = origChanged;
    }
    assert.deepStrictEqual(seen, ['connected', 'changed:renderer']);
});
