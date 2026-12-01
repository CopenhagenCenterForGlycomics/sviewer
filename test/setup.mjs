// Loaded with `node --import ./test/setup.mjs --test 'test/*.test.mjs'` (see package.json).
// 1. glycan.js's renderers do `import SYMBOLS_DEF from '../sugars.svg'`,
//    which plain node can't load, so .svg files load as a text default export.
// 2. A jsdom window supplies the DOM globals (document, HTMLElement,
//    customElements, MutationObserver, ...) that the element and renderers use.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

registerHooks({
    // Some modules import without an extension ('../imagesaver',
    // './sviewer'), as the bundlers allow: try .js, then /index.js.
    resolve(specifier, context, nextResolve) {
        try {
            return nextResolve(specifier, context);
        } catch (err) {
            if (!/^\.\.?\//.test(specifier) || !['ERR_MODULE_NOT_FOUND', 'ERR_UNSUPPORTED_DIR_IMPORT'].includes(err.code)) throw err;
            for (const suffix of ['.js', '/index.js']) {
                try {
                    return nextResolve(specifier + suffix, context);
                } catch {
                    // try the next
                }
            }
            throw err;
        }
    },
    load(url, context, nextLoad) {
        if (url.endsWith('.svg')) {
            const text = readFileSync(fileURLToPath(url), 'utf8');
            return {
                format: 'module',
                source: `export default ${JSON.stringify(text)};`,
                shortCircuit: true,
            };
        }
        return nextLoad(url, context);
    },
});

const { window } = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
});

globalThis.window = window;
// Node has its own Event classes; jsdom's EventTarget only accepts jsdom's.
for (const key of ['Event', 'CustomEvent', 'EventTarget']) {
    globalThis[key] = window[key];
}
for (const key of Object.getOwnPropertyNames(window)) {
    if (!(key in globalThis)) {
        globalThis[key] = window[key];
    }
}
