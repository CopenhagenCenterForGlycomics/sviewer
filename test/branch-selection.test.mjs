import { test } from 'node:test';
import assert from 'node:assert';
import '../js/glycoviewer/GlycoViewerElement.js';

// Six N-glycans: V/W on the core mannoses, X/Z on the a3 arm's GlcNAcs,
// Y/AA on the a6 arm's.
const GLYCANS = `Man(a1-3)[Man(a1-6)]Man(b1-4)GlcNAc(b1-4)GlcNAc
GlcNAc(b1-2)Man(a1-3)[Man(a1-6)]Man(b1-4)GlcNAc(b1-4)GlcNAc
Gal(b1-4)GlcNAc(b1-2)Man(a1-3)[Gal(b1-4)GlcNAc(b1-2)Man(a1-6)]Man(b1-4)GlcNAc(b1-4)GlcNAc
NeuAc(a2-6)Gal(b1-4)GlcNAc(b1-2)Man(a1-3)[Gal(b1-4)GlcNAc(b1-2)Man(a1-6)]Man(b1-4)GlcNAc(b1-4)[Fuc(a1-6)]GlcNAc
NeuAc(a2-3)Gal(b1-4)GlcNAc(b1-2)Man(a1-3)[NeuAc(a2-3)Gal(b1-4)GlcNAc(b1-2)[Gal(b1-4)GlcNAc(b1-6)]Man(a1-6)]Man(b1-4)GlcNAc(b1-4)GlcNAc
Gal(b1-4)GlcNAc(b1-2)[Gal(b1-4)GlcNAc(b1-4)]Man(a1-3)[Gal(b1-4)GlcNAc(b1-2)Man(a1-6)]Man(b1-4)GlcNAc(b1-4)GlcNAc`;

function waitForRender(el, ms = 3000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('render timeout')), ms);
        el.addEventListener('rendered', () => { clearTimeout(timer); resolve(); }, { once: true });
        el.addEventListener('error', e => { clearTimeout(timer); reject(e.detail.error); }, { once: true });
    });
}

async function viewer() {
    const el = document.createElement('ccg-glycoviewer');
    el.textContent = GLYCANS;
    const done = waitForRender(el);
    document.body.appendChild(el);
    await done;
    return el;
}

// { V: 100, X: 83, ... } from the drawn pills.
const percentages = el => Object.fromEntries(
    [...el.shadowRoot.querySelectorAll('[data-branch]')].map(g => {
        const [, percent] = g.querySelector('text').textContent.split(' ');
        return [g.getAttribute('data-branch'), parseInt(percent, 10)];
    }));

async function click(el, target, { shiftKey = false } = {}) {
    const done = waitForRender(el);
    target.dispatchEvent(new window.MouseEvent('click', { bubbles: true, composed: true, shiftKey }));
    await done;
}

const pill = (el, branch) => el.shadowRoot.querySelector(`[data-branch="${branch}"]`);

test('each branch label shows the percentage of glycans with that branch', async () => {
    const el = await viewer();
    try {
        assert.deepStrictEqual(percentages(el), { V: 100, W: 100, X: 83, Y: 67, Z: 17, AA: 17 });
        const group = pill(el, 'X');
        assert.ok(group.querySelector('rect'), 'label sits on a pill');
    } finally {
        el.remove();
    }
});

test('clicking a label counts only its glycans, without moving anything', async () => {
    const el = await viewer();
    try {
        const positions = () => [...el.shadowRoot.querySelectorAll('use')].map(u => `${u.getAttribute('x')},${u.getAttribute('y')}`).join(' ');
        const before = positions();
        await click(el, pill(el, 'AA'));
        assert.deepStrictEqual(el.selectedBranches, ['AA']);
        assert.deepStrictEqual(percentages(el), { V: 100, W: 100, X: 100, Y: 100, Z: 0, AA: 100 });
        assert.ok(el.shadowRoot.querySelectorAll('[part~="residue-absent"]').length > 0, 'residues the glycan lacks are marked absent');
        assert.ok(pill(el, 'AA').hasAttribute('data-selected'));
        assert.strictEqual(positions(), before, 'layout unchanged');

        await click(el, pill(el, 'AA'));
        assert.deepStrictEqual(el.selectedBranches, [], 'clicking it again clears');
    } finally {
        el.remove();
    }
});

test('shift-click adds a branch: glycans with all selected branches count', async () => {
    const el = await viewer();
    try {
        await click(el, pill(el, 'X'));
        assert.strictEqual(percentages(el).Y, 80);
        await click(el, pill(el, 'Y'), { shiftKey: true });
        assert.deepStrictEqual(el.selectedBranches, ['X', 'Y']);
        assert.deepStrictEqual(percentages(el), { V: 100, W: 100, X: 100, Y: 100, Z: 25, AA: 25 });

        await click(el, pill(el, 'X'), { shiftKey: true });
        assert.deepStrictEqual(el.selectedBranches, ['Y'], 'shift-click on a selected branch takes it out');
    } finally {
        el.remove();
    }
});

test('a click off the labels clears the selection', async () => {
    const el = await viewer();
    try {
        await click(el, pill(el, 'Z'));
        assert.deepStrictEqual(el.selectedBranches, ['Z']);
        await click(el, el.shadowRoot.querySelector('svg'));
        assert.deepStrictEqual(el.selectedBranches, []);
        assert.strictEqual(percentages(el).X, 83);
    } finally {
        el.remove();
    }
});

test('changing the glycans clears the selection', async () => {
    const el = await viewer();
    try {
        await click(el, pill(el, 'X'));
        const done = waitForRender(el);
        el.structures = [{ sequence: 'Gal(b1-3)GalNAc', weight: 1 }];
        await done;
        assert.deepStrictEqual(el.selectedBranches, []);
    } finally {
        el.remove();
    }
});

test('composing reports progress, and a selection redraws without composing again', async () => {
    const el = document.createElement('ccg-glycoviewer');
    el.textContent = GLYCANS;
    const events = [];
    el.addEventListener('composeprogress', e => events.push(e.detail));
    const done = waitForRender(el);
    document.body.appendChild(el);
    await done;
    try {
        const phases = [...new Set(events.map(e => e.phase))];
        assert.deepStrictEqual(phases, ['parse', 'merge', 'finish', 'draw', 'done']);
        assert.deepStrictEqual(events.at(-1), { phase: 'done', step: 6, total: 6 });

        events.length = 0;
        await click(el, pill(el, 'X'));
        assert.deepStrictEqual(events, [], 'the same glycans: the composite is reused');

        const recomposed = waitForRender(el);
        el.structures = [{ sequence: 'Gal(b1-3)GalNAc', weight: 1 }];
        await recomposed;
        assert.ok(events.some(e => e.phase === 'done'), 'new glycans: composed again');
    } finally {
        el.remove();
    }
});
