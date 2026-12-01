import { test } from 'node:test';
import assert from 'node:assert';
import SViewer from '../js/sviewer/lite.js';

test('ccg-sviewer-lite: lifecycle callbacks wrapped on LifecycleBase after define take effect', () => {
    // hugo-theme-glyco's theme-takeover.js wraps these after the element is
    // defined, to re-target elements that connect while a theme is on; the
    // registered subclass reaches them through super. (The wrappers here
    // don't call the originals, so nothing has to draw in jsdom.)
    const Registered = customElements.get('ccg-sviewer-lite');
    assert.strictEqual(Registered.LifecycleBase, SViewer);
    assert.ok(document.createElement('ccg-sviewer-lite') instanceof SViewer);
    const proto = SViewer.prototype;
    const origConnected = proto.connectedCallback;
    const origChanged = proto.attributeChangedCallback;
    const seen = [];
    proto.connectedCallback = function () { seen.push('connected'); };
    proto.attributeChangedCallback = function (name) { seen.push(`changed:${name}`); };
    try {
        const el = document.createElement('ccg-sviewer-lite');
        document.body.appendChild(el);
        el.setAttribute('renderer', 'svg');
        el.remove();
    } finally {
        proto.connectedCallback = origConnected;
        proto.attributeChangedCallback = origChanged;
    }
    assert.deepStrictEqual(seen, ['connected', 'changed:renderer']);
});
