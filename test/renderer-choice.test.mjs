import { test } from 'node:test';
import assert from 'node:assert';
import { SVGRenderer, CanvasRenderer } from 'glycan.js';
import {
    withComposite, SVGCompositeRenderer, CanvasCompositeRenderer,
} from '../js/glycoviewer/CompositeRenderer.js';
import { registerRenderer } from '../js/sviewer/renderers.js';
import '../js/glycoviewer/GlycoViewerElement.js';

const SEQUENCES = 'Gal(b1-3)GalNAc\nNeuAc(a2-6)[Gal(b1-3)]GalNAc';

function waitForRender(el, ms = 2000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('render timeout')), ms);
        el.addEventListener('rendered', e => { clearTimeout(timer); resolve(e.detail); }, { once: true });
        el.addEventListener('error', e => { clearTimeout(timer); reject(e.detail.error); }, { once: true });
    });
}

function viewer(attrs = {}) {
    const el = document.createElement('ccg-glycoviewer');
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.textContent = SEQUENCES;
    return el;
}

async function renderedWith(el) {
    const done = waitForRender(el);
    document.body.appendChild(el);
    try {
        await done;
        return el._renderer;
    } finally {
        el.remove();
    }
}

// ── withComposite ─────────────────────────────────────────────────────────────

test('withComposite gives the built-in composite classes for SVGRenderer and CanvasRenderer', () => {
    assert.strictEqual(withComposite(SVGRenderer), SVGCompositeRenderer);
    assert.strictEqual(withComposite(CanvasRenderer), CanvasCompositeRenderer);
});

test('withComposite gives an SVGRenderer subclass the SVG hooks, once per class', () => {
    class MySVG extends SVGRenderer {}
    const Composite = withComposite(MySVG);
    assert.strictEqual(withComposite(MySVG), Composite, 'cached per class');
    assert.ok(Composite.prototype instanceof MySVG, 'extends the given class');
    assert.strictEqual(typeof Composite.prototype._addTooltip, 'function', 'has the SVG-only hooks');
    assert.ok(Object.hasOwn(Object.getPrototypeOf(Composite.prototype), 'highlightShapeFor'), 'has the composite mixin');
});

test('withComposite gives a CanvasRenderer subclass the Canvas hooks', () => {
    class MyCanvas extends CanvasRenderer {}
    const Composite = withComposite(MyCanvas);
    assert.ok(Composite.prototype instanceof MyCanvas);
    assert.strictEqual(Composite.prototype._addTooltip, undefined, 'no SVG-only hooks');
    assert.notStrictEqual(Composite.prototype.renderArc, SVGCompositeRenderer.prototype.renderArc);
});

// ── <ccg-glycoviewer> renderer selection ────────────────────────────────────────

test('no renderer attribute renders with the SVG composite renderer', async () => {
    const renderer = await renderedWith(viewer());
    assert.ok(renderer instanceof SVGCompositeRenderer);
});

test('renderer attribute picks a registered renderer, with the composite mixed in', async () => {
    class TestSVG extends SVGRenderer {}
    registerRenderer('test-svg', TestSVG);
    const renderer = await renderedWith(viewer({ renderer: 'test-svg' }));
    assert.ok(renderer instanceof TestSVG, 'is the registered class');
    assert.ok(renderer instanceof withComposite(TestSVG), 'has the composite mixed in');
    assert.ok(renderer.theme, 'composite options applied');
});

test('renderer attribute resolves a lazily loaded registry entry', async () => {
    class LazySVG extends SVGRenderer {}
    registerRenderer('test-lazy', () => Promise.resolve(LazySVG));
    const renderer = await renderedWith(viewer({ renderer: 'test-lazy' }));
    assert.ok(renderer instanceof LazySVG);
});

test('an unknown renderer name warns and falls back to SVG', async () => {
    const warnings = [];
    const warn = console.warn;
    console.warn = msg => warnings.push(msg);
    try {
        const renderer = await renderedWith(viewer({ renderer: 'no-such-renderer' }));
        assert.ok(renderer instanceof SVGCompositeRenderer);
    } finally {
        console.warn = warn;
    }
    assert.ok(warnings.some(w => w.includes('no-such-renderer')), 'warned about the name');
});

test('rendererClass property takes priority over the renderer attribute', async () => {
    class Direct extends SVGRenderer {}
    class Registered extends SVGRenderer {}
    registerRenderer('test-registered', Registered);
    const el = viewer({ renderer: 'test-registered' });
    el.rendererClass = Direct;
    const renderer = await renderedWith(el);
    assert.ok(renderer instanceof Direct);
});

test('changing the renderer attribute re-renders with the new class', async () => {
    class First extends SVGRenderer {}
    class Second extends SVGRenderer {}
    registerRenderer('test-first', First);
    registerRenderer('test-second', Second);
    const el = viewer({ renderer: 'test-first' });
    let done = waitForRender(el);
    document.body.appendChild(el);
    try {
        await done;
        assert.ok(el._renderer instanceof First);
        done = waitForRender(el);
        el.renderer = 'test-second';
        await done;
        assert.ok(el._renderer instanceof Second);
    } finally {
        el.remove();
    }
});

test('a lazy loader that fails dispatches an error event', async () => {
    registerRenderer('test-broken', () => Promise.reject(new Error('load failed')));
    const el = viewer({ renderer: 'test-broken' });
    const done = waitForRender(el);
    document.body.appendChild(el);
    try {
        await assert.rejects(done, /load failed/);
    } finally {
        el.remove();
    }
});
