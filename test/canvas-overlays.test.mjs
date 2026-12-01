import { test } from 'node:test';
import assert from 'node:assert';
import Canvas from 'glycan.js/canvascanvas';
import Sugar from 'glycan.js/sugar';
import { IO as Iupac } from 'glycan.js/iupac';
import { compose } from 'glycan.js/compositor';
import { CanvasCompositeRenderer } from '../js/glycoviewer/CompositeRenderer.js';
import { DEFAULT_THEME } from '../js/glycoviewer/CompositeTheme.js';

class IupacSugar extends Iupac(Sugar) {}

// jsdom has no Path2D; the highlight drawing only builds and fills one.
globalThis.Path2D ??= class { addPath() {} };

// The canvas hooks only need the theme and the drawing tree, so skip
// CanvasRenderer's constructor (it wants a real 2D canvas, which jsdom lacks).
function renderer() {
    const r = Object.create(CanvasCompositeRenderer.prototype);
    r.theme = { ...DEFAULT_THEME };
    r.compositeOptions = { mode: 'single', sialylation: 'collapsed', fucosylation: 'collapsed' };
    return r;
}

// A stand-in canvas whose 2D context records the calls made on it.
function recordingCanvas() {
    const calls = [];
    const ctx = new Proxy({}, {
        get: (target, prop) => prop in target ? target[prop] : (...args) => calls.push(prop),
        set: (target, prop, value) => { target[prop] = value; return true; },
    });
    return { canvas: { getContext: () => ctx }, calls };
}

const POS = { x: 0, y: 0, width: 100, height: 100 };
const ITEMS = [{ type: 'rect', x: 0, y: 0, width: 100, height: 100 }];

test('canvas overlays are nodes in the sugar container, not one-off drawing', () => {
    const r = renderer();
    const container = new Canvas();
    const icon = { render() {} };
    container.appendChild(icon);

    r.renderWedge(container, POS, { linkage: 3, fillFraction: 1, color: 'red' });
    r.renderArcThickness(container, POS, { fillFraction: 0.5, color: 'purple' });
    r.renderResidueBadge(container, POS, 'X', 'top-right', {});

    assert.strictEqual(container.torender.length, 4, 'three overlay nodes added');
    assert.strictEqual(container.torender[0], icon, 'overlays go after the icons');
    assert.ok(container.torender.slice(1).every(n => typeof n.render === 'function'));
});

test('a highlight node goes behind the icons', () => {
    const r = renderer();
    const container = new Canvas();
    const icon = { render() {} };
    container.appendChild(icon);

    r.renderHighlightBackground(container, ITEMS, { color: 'blue', opacity: 0.3 });

    assert.strictEqual(container.torender.length, 2);
    assert.notStrictEqual(container.torender[0], icon, 'highlight is first in paint order');
    assert.strictEqual(container.torender[1], icon);
});

test('overlay nodes draw every time they are painted', async () => {
    const r = renderer();
    const container = new Canvas();
    r.renderWedge(container, POS, { linkage: 3, fillFraction: 1, color: 'red' });
    const [node] = container.torender;
    const { canvas, calls } = recordingCanvas();

    node.render(canvas);
    await new Promise(resolve => setTimeout(resolve)); // let the icons-ready wait resolve
    const once = calls.filter(c => c === 'fill').length;
    assert.ok(once > 0, 'drew the wedge');

    node.render(canvas);
    await new Promise(resolve => setTimeout(resolve));
    assert.strictEqual(calls.filter(c => c === 'fill').length, 2 * once, 'drew it again on the next paint');
});

test('highlights draw during the paint walk, other overlays after the icons', async () => {
    const r = renderer();
    const container = new Canvas();
    r.renderHighlightBackground(container, ITEMS, { color: 'blue', opacity: 0.3 });
    r.renderWedge(container, POS, { linkage: 3, fillFraction: 1, color: 'red' });
    const [highlight, wedge] = container.torender;
    const { canvas, calls } = recordingCanvas();

    highlight.render(canvas);
    assert.ok(calls.includes('fill'), 'highlight drew synchronously');

    calls.length = 0;
    wedge.render(canvas);
    assert.strictEqual(calls.length, 0, 'wedge waits for the icons');
    await new Promise(resolve => setTimeout(resolve));
    assert.ok(calls.includes('fill'), 'wedge drew once the icons were done');
});

test('rendering decorations again replaces the overlays instead of adding more', () => {
    const r = renderer();
    const container = new Canvas();
    const sugar = compose([{ sequence: 'Gal(b1-3)GalNAc', weight: 1 }], { SugarClass: IupacSugar });

    r._addOverlay(container, () => {});
    r._addOverlay(container, () => {});
    assert.strictEqual(container.torender.length, 2);

    r.renderDecorations(container, sugar, 100);
    assert.strictEqual(container.torender.length, 0, 'earlier overlays removed');
});

test('on a canvas that keeps its text apart (knit, legra), a badge is just a text() label', async () => {
    // knit-glycan.js and legra-glycan.js override text() to keep labels out
    // of their knitting / bricks and redraw them crisp in their own style.
    class TextApartCanvas extends Canvas {
        text(x, y, text, options) {
            (this.labels ??= []).push({ x, y, text, options });
            return { render() {} };
        }
    }
    const r = renderer();
    const container = new TextApartCanvas();
    r.renderResidueBadge(container, POS, 'V 100%', 'top-right', { kind: 'branch-label', fontSize: 20 });
    assert.deepStrictEqual(container.labels.map(l => l.text), ['V 100%']);
    assert.strictEqual(container.labels[0].options['font-size'], 20);
    assert.strictEqual(container.torender.length, 0, 'no pill drawn into the canvas');

    // glycan.js's own canvas: the pill and its text, as before.
    const { canvas, calls } = recordingCanvas();
    const plain = new Canvas();
    r.renderResidueBadge(plain, POS, 'V 100%', 'top-right', { kind: 'branch-label', fontSize: 20 });
    calls.length = 0;
    plain.torender.at(-1).render(canvas);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.ok(calls.includes('roundRect') && calls.includes('fillText'));
});
