/* globals document,Blob,URL,HTMLElement,HTMLLabelElement,MutationObserver,Event,customElements,window,requestAnimationFrame,cancelAnimationFrame,ShadyCSS,Node,ResizeObserver */
'use strict';

import debug from '../Debug.js';

import {CondensedIupac, Mass, Sugar, Monosaccharide, LinkageLayoutFishEye, SugarAwareLayoutFishEye, SVGRenderer, CanvasRenderer, Repeat, Reaction } from 'glycan.js';

// Fix this to properly import from Renderer
const LINKAGE_STROKE_DEFAULT_COLOR = 'rgba(125,125,125,1)';

import { default as ImageSaver, prepare as prepareImage, download } from '../imagesaver';

import Highlighter from '../highlighter';

import { default as repeatCallback, ModifiableRepeat } from '../autorepeat';

const module_string='sviewer:sviewer';

const log = debug(module_string);

const Iupac = CondensedIupac.IO;

const IupacSugar = Mass(Iupac(Sugar));

const ReactionMass = Mass(Reaction);

const sequence_symbol = Symbol('sequence');

const donors_symbol = Symbol('donors');

const repeats_symbol = Symbol('repeats');

const highlighter_symbol = Symbol('highlighter');

const scale_timeout_symbol = Symbol('scale_timeout');

const RESIDUE_SELECTION_TIMEOUT = 500;

function ensureSelectionColorProperty() {
  if (typeof document === 'undefined') return;
  if (typeof CSS !== 'undefined' && CSS.registerProperty) {
    try {
      CSS.registerProperty({
        name: '--selection-color',
        syntax: '<color>',
        inherits: true,
        initialValue: 'grey',
      });
    } catch (_) {
      // Already registered — nothing to do.
    }
    return;
  }
  if (document.querySelector('style[data-selection-color-prop]')) return;
  const style = document.createElement('style');
  style.setAttribute('data-selection-color-prop', '');
  style.textContent = `@property --selection-color { syntax: '<color>'; inherits: true; initial-value: grey; }`;
  document.head.appendChild(style);
}

ensureSelectionColorProperty();

const tmpl = document.createElement('template');

tmpl.innerHTML = `
<style>
  @namespace glycanjs "https://glycocode.com/glycanjs";

  :host {
    display: block;
    position: relative;
    --_button-color:             var(--button-color,             #000);
    --_drop-shadow-color:        var(--drop-shadow-color,        rgba(50, 50, 0, 0.5));
    --_drop-shadow-offset:       var(--drop-shadow-offset,       2px);
    --_drop-shadow-size:         var(--drop-shadow-size,         1px);
    --_palette-background-color: var(--palette-background-color, light-dark(#eee, var(--surface-color, #211e2a)));
    --_palette-icon-size:        var(--palette-icon-size,        32px);
    --_demoted-opacity:          var(--demoted-opacity,          0.5);
    --_sugars-url:               var(--sugars-url,               inherit);
    --_selection-color:          var(--selection-color,          grey);
    --_button-default-background-color: var(--button-default-background-color, black);
  }

  /* Labels (linkages, residue names) drawn without their own fill default
     to black in SVG: give them the page's text colour in a dark scheme.
     Renderers that set a fill (ukiyoe, haeckel, neon) keep theirs. */
  svg text:not([fill]) {
    fill: light-dark(black, var(--text-color, #e6e3ec));
  }

  :host([resizeable]) {
    resize: both;
    overflow: auto;
  }

  :host([resizeable]) .widget_contents {
    width: calc(100% - 1em);
    height: calc(100% - 5px);
  }

  :host #output {
    display: flex;
    justify-content: center;
  }

  /* Residues currently marked as valid drop targets by the 'available'
     Highlighter (see highlighter.js's updatePartTokens, builder.js's
     dashed-circle highlighter) - [part~=] rather than ::part() since this
     is the component's OWN internal stylesheet, not a consumer styling it
     from outside the shadow root. */
  :host [part~="available"] {
    cursor: pointer;
  }

  /* Text-renderer-only: turn the residue's own label red while it's an
     available drop target, on top of the cursor rule above (which applies
     to every renderer, icons included). Overrides SugarTextRenderer's
     renderIcon() fill="..." presentation attribute, which always loses to
     any stylesheet rule regardless of specificity. */
  :host([renderer="text"]) [part~="available"] {
    fill: red;
  }

  :host .widget_contents > div > svg {
    width: 100%;
    height: 100%;
    pointer-events: auto;
    font-family: Helvetica, sans-serif;
  }

  :host .widget_contents > div > canvas {
    object-fit: contain;
    width: 100%;
    height: 100%;
  }

  :host .widget_contents > div > svg * {
    -moz-transition: all 0.1s ease-in-out;
    -o-transition: all 0.1s ease-in-out;
    -webkit-transition: all 0.1s ease-in-out;
    transition: all 0.1s ease-in-out;
  }

  :host .widget_contents > div > svg {
    -moz-transition: all 0.5s ease-in-out;
    -o-transition: all 0.5s ease-in-out;
    -webkit-transition: all 0.5s ease-in-out;
    transition: all 0.5s ease-in-out;
  }

  :host .widget_contents > div > svg [glycanjs|sequence] > [glycanjs|location]:hover, :host .widget_contents > div > svg [*|sequence] > [*|location]:hover {
    --stroke-color: var(--linkage-hover-color, ${LINKAGE_STROKE_DEFAULT_COLOR});
  }

  :host .widget_contents {
    position: absolute;
    left: 0px;
    right: 0px;
    top: 0px;
    bottom: 0px;
    width: 100%;
    height: 100%;
  }

  :host .pie_parent {
    position: fixed;
    top: 0px;
    left: 0px;
    width: 100%;
    height: 100%;
    z-index: 1;
    pointer-events: none;
  }

  :host .widget_contents > div {
    position: absolute;
    top: 0px;
    left: 0px;
    height: 100%;
    width: 100%;
  }

  /* Ring colour for highlighter.js's canvas drawing (read via
     getComputedStyle, since a canvas can't resolve light-dark() itself). */
  .highlight_canvas {
    color: light-dark(black, var(--text-color, #e6e3ec));
  }

  :host([editable]) .highlight_canvas {
    position: absolute;
    left: 0px;
    width: 100%;
    top: var(--palette-height);
    height: calc( 100% - var(--palette-height));
    /* Painted before #output in the shadow DOM (see highlighter.js's
       create_canvas), so without this it sits BEHIND the renderer's own
       SVG/canvas output in normal paint order - an opaque sugar icon then
       fully covers whatever's drawn here (the selection ring/available
       circle mostly "work" today only because they're large enough to
       stick out past the icon's own edges; a small marker fully inside an
       icon's bounding box, like the delete-mode X, is entirely hidden).
       z-index raises it above #output; pointer-events:none is required
       alongside that, or this canvas would swallow clicks/drags meant for
       the icons it now sits on top of. */
    z-index: 1;
    pointer-events: none;
  }

  :host([editable][resizeable]) .highlight_canvas {
    height: calc( 100% - var(--palette-height) - 5px);
    width: calc( 100% - 1em );
  }

  :host([editable]) .widget_contents > div {
    top: var(--palette-height);
    height: calc( 100% - var(--palette-height));
  }

  :host .palette {
    display: none;
  }

  :host([editable]) .widget_contents {
    margin-top: var(--palette-height, 0px);
    height: calc( 100% - var(--palette-height, 0px));
  }

  /* Same specificity as [editable] .widget_contents above, but declared later
     so it wins the cascade on this height property: without it, an
     editable+resizeable host (e.g. ccg-sugarbuilder, which always sets both)
     loses the 5px gap carved out below for the native resize grip, and
     .widget_contents ends up covering that corner, swallowing the drag. */
  :host([editable][resizeable]) .widget_contents {
    height: calc( 100% - var(--palette-height, 0px) - 5px);
    width: calc( 100% - 1em);
  }

  :host([editable]) .palette {
    display: grid;
    grid-gap: 5px;
    grid-template-columns: repeat(auto-fill, calc( var(--_palette-icon-size) + 10px ));
    margin-top: calc(-1 *  var(--palette-height, 0px));
  }

  :host([editable]) .palette:after {
    content: "";
    flex: auto;
  }


  :host .palette {
    position: absolute;
    top: 0px;
    left: 0px;
    right: 0px;
    background: var(--_palette-background-color);
    pointer-events: auto;
    overflow: hidden;
    width: var(--expandedwidth);
    background: none;
    height: auto;
    min-height: calc(var(--_palette-icon-size) + 5px);
    padding-top: 5px;
    padding-left: 5px;
    padding-bottom: 5px;
    padding-right: 2px;
    border-bottom-right-radius: 5px;
    border-bottom-left-radius: 5px;
  }

  :host #palette_closer_wrap {
    display: flex;
    align-items: center;
    justify-content: center;
    filter: drop-shadow(var(--_drop-shadow-offset) var(--_drop-shadow-offset) var(--_drop-shadow-size) var(--_drop-shadow-color));
  }

  :host #palette_closer:hover {
    --_button-default-background-color: var(--_selection-color);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3Cstyle%3E* %7B stroke-width: 0.05; stroke: rgba(0,0,0,1); fill: none;%7D line %7B stroke: rgba(255,255,255,1) %7D %3C/style%3E%3Ccircle cx='0.5' cy='0.5' r='0.4' /%3E%3Cline x1='0.5' y1='0.25' x2='0.5' y2='0.75' /%3E%3Cline y1='0.5' x1='0.25' y2='0.5' x2='0.75' /%3E%3C/svg%3E");
  }

  :host #palette_closer {
    background-color: var(--_button-default-background-color,#555);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3Cstyle%3E* %7B stroke-width: 0.05; stroke: rgba(0,0,0,1); fill: none;%7D line %7B stroke: rgba(255,255,255,1) %7D %3C/style%3E%3Ccircle cx='0.5' cy='0.5' r='0.4' /%3E %3C/svg%3E");
    -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3Ccircle cx='0.5' cy='0.5' r='0.4' /%3E%3Cline x1='0.5' y1='0.25' x2='0.5' y2='0.75' /%3E%3Cline y1='0.5' x1='0.25' y2='0.5' x2='0.75' /%3E%3C/svg%3E");
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3Ccircle cx='0.5' cy='0.5' r='0.4' /%3E%3Cline x1='0.5' y1='0.25' x2='0.5' y2='0.75' /%3E%3Cline y1='0.5' x1='0.25' y2='0.5' x2='0.75' /%3E%3C/svg%3E");

    width: var(--_palette-icon-size);
    height: var(--_palette-icon-size);
    -moz-transition: all 0.5s ease-in-out;
    -o-transition: all 0.5s ease-in-out;
    -webkit-transition: all 0.5s ease-in-out;
    transition: transform 0.5s ease-in-out;
    background-repeat: no-repeat;
    position: relative;
    cursor: pointer;
  }


  :host #palette_closer:after {
    content: '';
    display: block;
    width: 100%;
    height: 100%;
    pointer-events: none;
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E %3Cline x1='0.5' y1='0.25' x2='0.5' y2='0.75' stroke-width='0.06' stroke='white' /%3E%3Cline stroke-width='0.06' stroke='white' y1='0.5' x1='0.25' y2='0.5' x2='0.75' /%3E%3C/svg%3E");  
  }

  @supports (color: oklch(from red l c h)) {

  :host #palette_closer:after {
    --l-threshold: 0.7;
    --l: clamp(0, (var(--l-threshold) / l - 1) * infinity, 1);
    --button-foreground: oklch(from var(--button-default-background-color,#555) var(--l) 0 h);
    background: var(--button-foreground,white);
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E %3Cline x1='0.5' y1='0.25' x2='0.5' y2='0.75' stroke-width='0.06' stroke='black' /%3E%3Cline stroke-width='0.06' stroke='black' y1='0.5' x1='0.25' y2='0.5' x2='0.75' /%3E%3C/svg%3E");
  }

  }

  :host(:not(.dragging)) .palette.expanded #palette_closer {
    transform: rotate(405deg);
  }

  :host(.dragging) .palette.expanded {
    pointer-events: none;
  }

  :host .palette label {
    transform: translate(calc(-1 * (var(--palette-item-count) + 1) * (var(--_palette-icon-size) + 12px) ),0px);
    transition: transform 0.5s ease-in-out;
  }

  :host(:not(.dragging)) .palette.expanded label {
    flex: 1;
    transform: translate(0px,0px);
    min-width: var(--_palette-icon-size);
    min-height: var(--_palette-icon-size);
    max-width: var(--_palette-icon-size);
    max-height: var(--_palette-icon-size);
  }

  :host(:not(.dragging)) .palette.expanded {
    width: var(--expandedwidth);
    background: var(--_palette-background-color);
  }

  :host #textbox {
    top: auto;
    bottom: 0px;
    height: auto;
    font-family: sans-serif;
  }

  :host #textbox {
    display: none;
  }


  :host([showsequence]) #textbox {
    display: block;
  }

  :host * {
    -webkit-tap-highlight-color: rgba(0,0,0,0);
  }

  :host ccg-piemenu {
    position: absolute;
    top: 0px;
    left: 0px;
    pointer-events: none;
    /* rem so the slices grow with the label text (PieMenu places labels at
       percentages of this size): 150px at the default 16px base. */
    width: 9.375rem;
    height: 9.375rem;
    z-index: 2;
    --end-angle: 60;
    --start-angle: -60;
    --icon-size: 10px;           /* px only: PieMenu parses it for its layout */
    --pie-font-size: 0.625rem;   /* label text: 10px at the default base, scales with it */
  }

  :host ccg-piemenu[active] label {
    pointer-events: all;
  }

  /* Readout of the slice under the pointer/finger, drawn on the side of the
     menu opposite its arc (see wire_pie_readout), as small slices and a
     finger or drag icon over them make the choice hard to see. */
  :host ccg-piemenu::before {
    content: attr(data-current);
    position: absolute;
    left: var(--readout-x, 50%);
    top: var(--readout-y, 50%);
    transform: translate(-50%, -50%);
    display: none;
    padding: 0.15em 0.5em;
    border-radius: 0.4em;
    background: var(--_selection-color);
    color: #fff;
    font: bold 1rem sans-serif;
    white-space: nowrap;
    pointer-events: none;
  }

  :host ccg-piemenu[active][data-current]::before {
    display: block;
  }

  :host ccg-piemenu[active] label[data-weight^="-"] {
    opacity: calc( -1 * var(--weight) * var(--_demoted-opacity) );
  }

  :host ccg-piemenu button, ccg-piemenu label {
    font-family: sans-serif;
    font-size: var(--pie-font-size);
  }

  @keyframes piemenuselection {
    0% {
      background-position: right top;
      color: #000000;
    }
    100% {
      background-position: left top;
      color: #ffffff;
    }
  }


  :host ccg-piemenu label.dragover {
    background: linear-gradient(var(--slice-background-rotate-angle),var(--_selection-color) 50%, var(--_palette-background-color) 50%);
    background-size: 375% 100%;
    animation: piemenuselection 650ms;
  }

  :host ccg-piemenu button.hover, ccg-piemenu label.hover, ccg-piemenu button:hover, ccg-piemenu label:hover {
    background: var(--_selection-color);
    color: #ffffff;
  }

  :host ccg-piemenu button[data-weight^="-"].hover, ccg-piemenu label[data-weight^="-"].hover, ccg-piemenu button[data-weight^="-"]:hover, ccg-piemenu label[data-weight^="-"]:hover {
    background: #FFE2E2;
    opacity: 1;
    color: #000000;
  }


  :host #icons {
    display: none;
  }

  @supports (pointer-events: bounding-box) {
    :host {
      --bounding-box-events: true;
    }
  }

  @media only screen
    and (min-device-width: 320px)
    and (max-device-width: 480px)
    and (-webkit-min-device-pixel-ratio: 2) {
    :host {
      --_palette-icon-size: 32px;
    }
    :host ccg-piemenu {
      --end-angle: 135;
      --start-angle: 35;
      --icon-position-ratio: 0.1;
      --icon-size: 24px;
      --pie-font-size: 1.5rem;
      width: 12.5rem;     /* 200px at the default base */
      height: 12.5rem;
    }

    :host([editable]) .widget_contents {
      margin-top: 0px;
      height: 100%;
      overflow: hidden;
    }

    :host([editable]) .palette {
      margin-top: 0px;
    }

  }
  :host .palette label svg {
    pointer-events: none;
  }
  :host .palette label[data-disabled] {
    opacity: 0.2;
    pointer-events: none;
  }

  :host .palette label[data-weight^="-"] {
    opacity: var(--_demoted-opacity);
  }

  :host #palette_delete {
    padding: 2px;
    padding-left: 8px;
    border-radius: 5px;
    height: var(--_palette-icon-size);
    cursor: pointer;
  }

  /* The trash-can paths have no fill of their own (SVG default: black):
     the page's text colour in a dark scheme, as for labels above. */
  :host #palette_delete svg {
    fill: light-dark(black, var(--text-color, #e6e3ec));
  }

  :host .palette label.checked {
    background: #faa;
  }

  /* Delete mode on: keep the icon black on the light pink, in either
     scheme, so it doesn't wash out. */
  :host #palette_delete.checked svg {
    fill: black;
  }

  :host .palette label[draggable] {
    display: block;

    cursor: move; /* fallback if grab cursor is unsupported */
    cursor: grab;
    cursor: -moz-grab;
    cursor: -webkit-grab;

    background: rgba(255,255,255,0.8);
    background: light-dark(rgba(255,255,255,0.8), var(--surface-alt-color, #2a2635));
    width: var(--_palette-icon-size);
    height: var(--_palette-icon-size);

    -webkit-user-drag: element;
    border-radius: 5px;
    box-shadow: 2px 2px 2px rgba(90,90,90,0.6);
    padding: 0.5px;
    border: solid rgba(90,90,90,0.5) 0.5px;
    padding-left: 7px;
  }

  :host .palette label[draggable]:before {
    position: absolute;
    content: '';
    height: 75%;
    left: 2px;
    top: calc(12.5% - 2px);
    width: 2px;
    background-image: linear-gradient(0deg, #999, #999 40%, transparent 40%, transparent 100%);
    background-size: 1px 25%;
    border: none;
  }

  :host .palette label[draggable].checked {
    background: var(--_selection-color);
  }

  :host .palette label input[value="delete"] {
    display: none;
  }

  :host .palette label[draggable] input {
    display: none;
  }

</style>
<div class="widget_contents" >
  <div id="icons"></div>
  <div id="output"></div>
  <form id="new_linkage">
    <div id="palette" class="palette expanded">
    <div id="palette_closer_wrap">
    <div id="palette_closer" onclick="this.parentNode.parentNode.classList.toggle('expanded')"></div>
    </div>
    <label id="palette_delete">
    <svg viewBox="-100 -100 812 812">
      <g>
      <path d="m510.81 85.933c-29.254-14.929-58.367-16.325-59.592-16.375-0.246-0.012-0.492-0.017-0.737-0.017h-46.303c3e-3 -0.139 0.022-0.273 0.022-0.415 0-26.812-12.761-48.09-35.931-59.913-16.138-8.234-31.876-9.122-33.618-9.194-0.244-0.013-0.49-0.019-0.736-0.019h-55.832c-0.246 0-0.492 6e-3 -0.737 0.017-1.741 0.074-17.48 0.96-33.616 9.194-23.172 11.824-35.932 33.102-35.932 59.913 0 0.142 0.017 0.276 0.022 0.415h-46.303c-0.246 0-0.492 6e-3 -0.737 0.017-1.226 0.051-30.337 1.446-59.593 16.375-28.241 14.41-61.905 44.075-61.905 103.55 0 9.581 7.767 17.35 17.35 17.35h15.245l67.087 390.76c1.43 8.328 8.65 14.416 17.099 14.416h299.87c8.449 0 15.67-6.088 17.099-14.416l67.087-390.76h15.245c9.581 0 17.35-7.768 17.35-17.35-1e-3 -59.473-33.666-89.138-61.907-103.55zm-435.41 86.197c4.22-24.493 17.846-42.891 40.665-54.828 21.272-11.123 43.329-12.888 45.936-13.063h288c2.585 0.172 24.08 1.906 45.034 12.6 23.361 11.922 37.29 30.475 41.562 55.29l-461.2 1e-3zm167.1-103c0-13.566 5.156-22.656 16.226-28.599 8.889-4.773 18.372-5.701 19.886-5.825h54.742c1.736 0.142 11.12 1.102 19.92 5.825 11.07 5.944 16.228 15.033 16.228 28.599 0 0.142 0.017 0.276 0.022 0.415h-127.04c2e-3 -0.139 0.02-0.275 0.02-0.415zm198.81 508.18h-270.62l-63.605-370.47h397.83l-63.605 370.47z"/>
      <path d="m306 519.57c9.581 0 17.35-7.768 17.35-17.35v-244.31c0-9.581-7.768-17.35-17.35-17.35-9.583 0-17.35 7.768-17.35 17.35v244.31c0 9.582 7.769 17.35 17.35 17.35z"/>
      <path d="m203.78 503.75c0.801 9.022 8.373 15.816 17.261 15.816 0.513 0 1.032-0.023 1.553-0.068 9.545-0.847 16.596-9.273 15.749-18.816l-21.687-244.31c-0.847-9.545-9.265-16.609-18.817-15.749-9.545 0.847-16.595 9.27-15.748 18.816l21.689 244.31z"/>
      <path d="m389.4 519.5c0.52 0.045 1.04 0.068 1.553 0.068 8.889 0 16.462-6.794 17.263-15.816l21.687-244.31c0.847-9.545-6.202-17.968-15.748-18.816-9.544-0.856-17.968 6.204-18.817 15.749l-21.687 244.31c-0.847 9.544 6.204 17.97 15.749 18.817z"/>
      </g>
    </svg>
    <input name="donor" value="delete" type="radio"></label>
    </div>
    <div class="pie_parent">
      <ccg-piemenu name="anomer" id="anomer_menu" data-next="linkage_menu">
        <label><span>α</span><input name="anomer" value="a" type="radio"></label>
        <label><span>β</span><input name="anomer" value="b" type="radio"></label>
        <label><span>?</span><input name="anomer" value="u" type="radio"></label>
      </ccg-piemenu>
      <ccg-piemenu name="linkage" id="linkage_menu">
        <label><span>N</span><input name="linkage" value="${Monosaccharide.LINKAGES.N}" type="radio"></label>
        <label><span>O</span><input name="linkage" value="${Monosaccharide.LINKAGES.O}" type="radio"></label>
        <label><span>?</span><input name="linkage" value="0" type="radio"></label>
        <label><span>1</span><input name="linkage" value="1" type="radio"></label>
        <label><span>2</span><input name="linkage" value="2" type="radio"></label>
        <label><span>3</span><input name="linkage" value="3" type="radio"></label>
        <label><span>4</span><input name="linkage" value="4" type="radio"></label>
        <label><span>6</span><input name="linkage" value="6" type="radio"></label>
        <label><span>8</span><input name="linkage" value="8" type="radio"></label>
      </ccg-piemenu>
    </div>
  </form>
  <div id="textbox">
    <slot id="textcontent"> </slot>
  </div>
</div>
`;

const palette_template = document.createElement('template');

palette_template.innerHTML = `
  <label draggable="true">
  <svg width="100%" height="100%" viewBox="0 0 100 100">
    <use x="0.0" y="0.0" width="100" height="100" xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#neuac"></use>
  </svg>
  <input name="donor" value="NeuAc" type="radio">
  </label>
`;

function WrapHTML() { return Reflect.construct(HTMLElement, [], Object.getPrototypeOf(this).constructor); }
Object.setPrototypeOf(WrapHTML.prototype, HTMLElement.prototype);
Object.setPrototypeOf(WrapHTML, HTMLElement);


// Page pinch-zoom factor, as the scale that undoes it: 0.5 when the page is
// pinched to 2x. Never above 1: a page shown zoomed out (a phone fitting a
// wide page) keeps the palette shrunk with it, so it still fits the widget.
// Browser zoom (ctrl +) is not pinch-zoom and gives 1.
let page_zoom = function() {
  if (window.visualViewport) {
    return Math.min(1, 1 / window.visualViewport.scale);
  }
  return Math.min(1, parseFloat((window.innerWidth / window.document.documentElement.clientWidth).toFixed(2)));
};

// The part of the page actually on screen (the visual viewport), in document
// coordinates. Browsers disagree on what getBoundingClientRect and scrollX/Y
// are relative to once the page is pinch-zoomed (Chrome: the layout viewport;
// iOS Safari: what is visible), but rect + scroll is the document position in
// both, so all placement is done in document coordinates.
let visible_rect = function() {
  const vv = window.visualViewport;
  if ( ! vv ) {
    return { left: window.scrollX, top: window.scrollY, right: window.scrollX + window.innerWidth, bottom: window.scrollY + window.innerHeight };
  }
  return { left: vv.pageLeft, top: vv.pageTop, right: vv.pageLeft + vv.width, bottom: vv.pageTop + vv.height };
};

// Keep the palette the same size on screen whatever the pinch-zoom, so only
// the glycan gets bigger. It lives at the top of the widget; when the
// widget's top or left edge is off screen it moves to hug the top (and left)
// of what is visible, clamped so it never leaves the widget, and it spans
// only the visible width of the widget.
let rescale_widget_chrome = function(state) {
  state.ticking = false;
  if ( ! this.hasAttribute('editable')) {
    return;
  }
  const zoom = page_zoom();
  const palette = this.shadowRoot.querySelector('.palette');
  const pie_parent = this.shadowRoot.querySelector('.pie_parent');
  const widget = palette.offsetParent;
  if ( ! widget ) {   // not rendered (display: none)
    return;
  }
  const rect = widget.getBoundingClientRect();
  const box = { left: rect.left + window.scrollX, top: rect.top + window.scrollY, bottom: rect.bottom + window.scrollY };
  const view = visible_rect();
  // Where the palette sits untransformed (offsets ignore transforms).
  const base_left = box.left + widget.clientLeft + palette.offsetLeft;
  const base_top = box.top + widget.clientTop + palette.offsetTop;
  const base_right = box.left + widget.clientLeft + widget.clientWidth;
  const height = palette.offsetHeight * zoom;

  const left = Math.max(base_left, view.left);
  const right = Math.max(left, Math.min(base_right, view.right));
  const top = Math.max(base_top, Math.min(view.top, box.bottom - height));

  palette.style.position = 'absolute';
  palette.style.transformOrigin = '0px 0px';
  palette.style.transform = `translate(${(left - base_left).toFixed(2)}px,${(top - base_top).toFixed(2)}px) scale(${zoom})`;
  palette.style.setProperty('--expandedwidth', `${((right - left) / zoom).toFixed(2)}px`);

  place_pie_parent(pie_parent, zoom);
};

// The pie menus' container is position: fixed (so menus aren't clipped by an
// overflowing ancestor) at the viewport's top-left. A menu is placed relative
// to it when it opens; on scroll the container only shifts by the distance
// scrolled since then, so the open menu follows its residue. It used to be
// translated by the whole page scroll (and the menu back by about as much),
// which left the container's own box off screen: Safari then intermittently
// skipped painting the menu even though it was on screen and clickable.
let place_pie_parent = function(pie_parent, zoom, reset=false) {
  if (reset || ! pie_parent.scrollOrigin) {
    pie_parent.scrollOrigin = [window.scrollX, window.scrollY];
  }
  const dx = pie_parent.scrollOrigin[0] - window.scrollX;
  const dy = pie_parent.scrollOrigin[1] - window.scrollY;
  pie_parent.style.transformOrigin = '0px 0px';
  pie_parent.style.transform = `translate(${dx}px,${dy}px) scale(${zoom})`;
};

const layout_engine_stores = new Map();

const get_layout_engine = (instance,layout_class) => {
  if ( ! layout_engine_stores.has(layout_class)) {
    layout_engine_stores.set(layout_class, new WeakMap());
  }
  if ( ! layout_engine_stores.get(layout_class).has(instance)) {
    layout_engine_stores.get(layout_class).set(instance, class extends layout_class {});
  }
  return layout_engine_stores.get(layout_class).get(instance);
};


let window_scroll_listener = (state) => {
  if (! state.ticking) {
    window.requestAnimationFrame(rescale_widget_chrome.bind(state.owner,state));
    state.ticking = true;
  }
};

let create_scroll_listener = (state) => {
  return () => window_scroll_listener(state);
};

// Pinching fires visualViewport resize/scroll (not always a window scroll),
// panning a pinched page fires visualViewport scroll, and the widget can be
// resized or its palette toggled: re-place the palette on all of these.
let wire_palette_pagezoom = function() {
  let state = { ticking: false, owner: this };
  let scroll_listener = create_scroll_listener(state);
  window.addEventListener('scroll', scroll_listener);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', scroll_listener);
    window.visualViewport.addEventListener('scroll', scroll_listener);
  }
  this.shadowRoot.querySelector('#palette_closer').addEventListener('click', scroll_listener);
  scroll_listener();
};

// While a pie menu is open mid-drag, the pointer may wander a little past
// its edge (or over another residue) without dismissing it. The margin
// scales with the root font size, like the menu itself.
const MENU_KEEP_MARGIN_REM = 1.5;   // beyond the menu's radius
const MENU_KEEP_MIN_RADIUS = 75;    // px, never smaller than this

let near_active_menu = function(form, x, y) {
  const center = form.active_center;
  if ( ! center ) {
    return false;
  }
  const rem = parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;
  const r = Math.max(center.r + MENU_KEEP_MARGIN_REM * rem, MENU_KEEP_MIN_RADIUS);
  return Math.pow(x - center.left, 2) + Math.pow(y - center.top, 2) < Math.pow(r, 2);
};

let show_anomer = function(residue,target) {
  if ( ! this.hasAttribute('editable')) {
    return;
  }
  let anomer_chooser = this.shadowRoot.getElementById('anomer_menu');
  let form = this.form;
  if (form && form.clear) {
    form.clear();
  }
  log.info('Setting target to',residue.identifier);
  delete form.active_residue;
  this.highlightResidues();
  form.residue = residue;
  let event = new Event('change',{bubbles: true});
  form.dispatchEvent(event);

  anomer_chooser.removeAttribute('active');
  let zoom = page_zoom();
  let target_pos = target.getBoundingClientRect();
  let vals = { top: target_pos.top ,left: target_pos.left ,width: target_pos.width ,height: target_pos.height };

  if (vals.width < 5) { // Transforms are not being taken into account on the use element
                        // in Firefox. https://bugzilla.mozilla.org/show_bug.cgi?id=1066435
                        // Look for elements that are too small, and scale up.
    vals.width = vals.width * 100;
    vals.height = vals.height * 100;
  }
  let anomer_size = anomer_chooser.getBoundingClientRect();
  // Place the menu relative to its container's actual on-screen position
  // (after resetting the container's scroll shift), in the container's
  // scaled coordinates.
  let pie_parent = anomer_chooser.parentNode;
  place_pie_parent(pie_parent, zoom, true);
  let parent_pos = pie_parent.getBoundingClientRect();
  let left_pos = ((vals.left + 0.5*vals.width - 0.5*anomer_size.width - parent_pos.left)/zoom).toFixed(2);
  let top_pos = ((vals.top + 0.5*vals.height - 0.5*anomer_size.height - parent_pos.top)/zoom).toFixed(2);

  anomer_chooser.style.transformOrigin = `${left_pos}px ${top_pos}px`;
  anomer_chooser.style.transform = `scale(1) translate(${left_pos}px,${top_pos}px)`;
  setTimeout( () => {
    if ([...anomer_chooser.querySelectorAll('label:not([data-disabled])')].length === 1) {
      anomer_chooser.querySelector('label:not([data-disabled])').click();
    } else {
      setTimeout( () => {
        anomer_chooser.setAttribute('active',null);
      },100);
    }
  },0);

  anomer_chooser.clear();
};

let enableDropResidue = function(renderer,residue) {
  if (! renderer.rendered.has(residue)) {
    return;
  }
  let target = renderer.rendered.get(residue).residue.element;
  if ( ! target ) {
    return;
  }

  let supports_bounding_box = window.getComputedStyle(target).getPropertyValue('--bounding-box-events') === 'true';

  if (renderer.rendered.get(residue)?.linkage?.element) {
    renderer.rendered.get(residue).linkage.element.style.pointerEvents = 'auto';
    renderer.rendered.get(residue).linkage.element.style.pointerEvents === (supports_bounding_box ? 'bounding-box' : 'all')
  }

  if (target.style.pointerEvents === (supports_bounding_box ? 'bounding-box' : 'all')) {
    return;
  }
  target.style.pointerEvents = (supports_bounding_box ? 'bounding-box' : 'all');
  let form = this.form;

  target.addEventListener('dragleave', () => {
    delete form.active_residue;
    if (form.menu_timeout) {
      clearTimeout(form.menu_timeout);
    }
    if ( ! form.active_center ) {
      form.clear();
    }
    this.highlightResidues();
  });

  target.addEventListener('click', (ev) => {
    if (form.querySelector('input[name="donor"]:checked')?.value === 'delete') {
      let parent = residue.parent;
      if (parent) {
        parent.removeChild(parent.linkageOf(residue),residue);
        parent.balance();
        this.renderer.refresh();
      } else {
        this.renderer.sugars[0].sequence = '';
      }
      this.sequence = this.renderer.sugars[0].sequence;
      this.form.reset();
      return;
    }
    if (form.querySelector('input[name="donor"]:checked')?.value) {
      show_anomer.bind(this,residue)(ev.target);
    }
  });
  target.addEventListener('dragenter', (ev) => {
    if (! this.hasAttribute('editable')) {
      return;
    }
    if (! form.active_center) {
      this.highlightResidues([residue]);
    }

    if (form.residue === residue) {
      return;
    }

    if (form.active_residue === residue) {
      return;
    }

    if (near_active_menu(form, ev.clientX, ev.clientY)) {
      return;
    }

    form.clear();

    // We should wait for a drag over at least 300 ms after
    // to set the target
    form.active_residue = residue;

    if (form.menu_timeout) {
      clearTimeout(form.menu_timeout);
    }

    form.menu_timeout = setTimeout(show_anomer.bind(this,residue,ev.target),RESIDUE_SELECTION_TIMEOUT);
  });
};

let update_sequence = function() {
  if ( ! this.renderer || ! this.renderer.sugars || this.renderer.sugars.length < 1 ) {
    return;
  }
  if (this.renderer.sugars[0].sequence !== this.sequence) {
    this.renderer.sugars[0].sequence = this.sequence;
  }
};

let redraw_sugar = function() {
  if ( ! this.renderer || ! this.renderer.sugars || this.renderer.sugars.length < 1 ) {
    return;
  }
  return this.renderer.refresh().then( () => {
    if (this.hasAttribute('editable')) {
      for (let sugar of this.renderer.sugars) {
        for (let residue of sugar.composition() ) {
          this.enableResidueInteractivity(residue,sugar,this.renderer);
        }
      }
    }
    this.scaleToFit();
  });
};

let get_glycanjs_attr = (el,key) => {
  const ns = 'https://glycocode.com/glycanjs';
  let result = {};
  if (el.hasAttributeNS && el.hasAttributeNS(ns,key)) {
    result[key] = el.getAttributeNS(ns,key);
  }
  return result;
}

let wire_renderer_canvas_events = function() {
  let canvas = this.renderer.element.canvas;

  this.addEventListener('drag', ()=> {
    this.classList.add('dragging');
  });

  const contents = this.shadowRoot.querySelector('.widget_contents');
  contents.addEventListener('click', (ev) => {
    ev.sugarData = Object.assign({}, ...[...ev.composedPath()].map( el => [get_glycanjs_attr(el,'location')].concat([get_glycanjs_attr(el,'sequence')]) ).flat());
    if (ev.target !== contents) {
      return;
    }
    // // Reset form values and selected items
    if (this.form && this.form.clear) {
      this.form.reset();
      this.form.clear();
    }
  });

  canvas.addEventListener('click', (ev) => {
    if (ev.target !== canvas) {
      return;
    }
    if ((! this.sugar.sequence ) && (this.sequence == '')) {
      let donor = this.form.querySelector('input[name="donor"]:checked')?.value;
      if (donor) {
        this.sequence = donor;
      }
      return;
    }
    // // Reset form values and selected items
    if (this.form && this.form.clear) {
      this.form.reset();
      this.form.clear();
    }
  });

  canvas.addEventListener('dragleave', (ev) => {
    if (ev.relatedTarget === canvas) {
      if (near_active_menu(this.form, ev.clientX, ev.clientY)) {
        return;
      }

      this.form.clear();
      delete this.form.active_residue;
      delete this.form.residue;
      if (this.form.menu_timeout) {
        clearTimeout(this.form.menu_timeout);
      }
      this.highlightResidues();

      return;
    }
  });

  this.addEventListener('dragend', () => {
    this.classList.remove('dragging');
    this.highlightResidues();
    setTimeout(() =>{
      this.form.reset();
    },100);
  });

};

let wire_renderer_fisheye = function(arg) {
  let canvas = this.renderer.element.canvas;
  let renderer = this.renderer;

  canvas.addEventListener('dragover', () => {
    this.classList.add('dragging');
  });

  document.addEventListener('dragend', () => {
    this.classList.remove('dragging');
  });

  if ( ! arg ) {
    return;
  }

  let last_req;
  canvas.addEventListener('dragover', (ev) => {
    if (this.shadowRoot.querySelectorAll('ccg-piemenu[active]').length > 0) {
      return;
    }
    if (! this.hasAttribute('editable')) {
      return;
    }
    this.LayoutEngine.focus = [ ev.sugarX, ev.sugarY ];
    let vp_zoom = page_zoom();
    let candidate_zoom = parseFloat((vp_zoom * vp_zoom * 3).toFixed(2));
    this.LayoutEngine.zoom = candidate_zoom < 0.1 ? 0.1 : candidate_zoom;
    this.LayoutEngine.lock_residues = true;
    if (last_req) {
      cancelAnimationFrame(last_req);
    }
    last_req = requestAnimationFrame(function() {
      renderer.refresh();
    });
  });

  document.addEventListener('dragend', () => {
    this.LayoutEngine.focus = [ -1000, -1000 ];
    if (last_req) {
      cancelAnimationFrame(last_req);
    }
    last_req = requestAnimationFrame(function() {
      renderer.refresh();
    });
  });

};

const update_repeats = function() {
  let repeats = this.renderer.sugars[0].repeats;
  this[repeats_symbol].length = 0;
  this[repeats_symbol].push(...repeats.map( repeat => new ModifiableRepeat(repeat,this) ));
};

const update_icon_text_orientation = function() {
  let is_rotated = this.renderer.rotate;
  for (let text of this.shadowRoot.querySelectorAll('#icons symbol text')) {
    if (is_rotated) {
      text.setAttribute('transform','rotate(90,50,50)');
    } else {
      text.removeAttribute('transform');
    }
  }
};



let wire_form_check_class = function() {
  this.form.addEventListener('change', function(ev) {
    if (ev.target && ev.target.parentNode instanceof HTMLLabelElement) {
      let targ = ev.target;
      if (targ.name !== 'donor') {
        return;
      }
      for (let sib of this.querySelectorAll(`input[name="${targ.name}"]`)) {
        if (sib === targ) {
          sib.parentNode.classList.add('checked');
        } else {
          sib.parentNode.classList.remove('checked');
        }
      }
    }
  });
  this.form.addEventListener('reset', function() {
    delete this.residue;
    for (let sib of this.querySelectorAll('input[name="donor"]')) {
      sib.parentNode.classList.remove('checked');
    }
  });
};

const wire_palette_watcher = (label) => {
  let config = { attributes: true, subtree: true,attributeFilter: ['disabled','data-weight'] };
  // Callback function to execute when mutations are observed
  let callback = function(mutationsList) {
      for(let mutation of mutationsList) {
          if (mutation.target === label) {
            return;
          }
          if (mutation.type == 'attributes') {
              let current_parts = new Set((label.getAttribute('part') || '').split(', '));
              if (current_parts.has('donor-disabled')) {
                current_parts.delete('donor-disabled');
              }
              if (label.querySelector('input[disabled]')) {
                label.setAttribute('data-disabled','');
                current_parts.add('donor-disabled');
              } else {
                label.removeAttribute('data-disabled');
              }
              label.setAttribute('part', [...current_parts].join(', '));

              if (label.querySelector('input[data-weight]')) {
                label.setAttribute('data-weight',label.querySelector('input[data-weight]').getAttribute('data-weight'));
              } else {
                label.removeAttribute('data-weight');
              }
          }
      }
  };

  let observer = new MutationObserver(callback);

  observer.observe(label, config);

  // Later, you can stop observing
  // observer.disconnect();
};

const active_palette_population_symbol = Symbol('ACTIVE_POPULATION');

let ensure_sugar_icon = function(defs_block,sequence) {
  let safe_seq = sequence.toLowerCase().replace(/[()\[\]]/g,'_');
  let existing;
  try {
    existing = defs_block.querySelector(`#${safe_seq}`);
  } catch(error) {
    console.log(error)
    return Promise.resolve();
  }
  if (existing) {
    return Promise.resolve();
  }
  const templayout = class extends SugarAwareLayoutFishEye {};
  templayout.LINKS = false;
  let sugar_renderer = new SVGRenderer(defs_block,templayout);
  let clazz = this.SugarClass;
  let sug = new clazz();
  sug.sequence = sequence;
  sugar_renderer.element.canvas.setAttribute('id',safe_seq);
  sugar_renderer.rotate = true;
  sugar_renderer.addSugar(sug);
  return sugar_renderer.refresh().then( () => {
    let a_use = document.createElementNS('http://www.w3.org/2000/svg','use');
    a_use.setAttributeNS('http://www.w3.org/1999/xlink','href','#'+safe_seq);
    a_use.style.visibility = 'hidden';
    defs_block.parentNode.parentNode.style.display = 'block';
    defs_block.parentNode.appendChild(a_use);
    sugar_renderer.element.canvas.getBBox = () => {
      return a_use.getBBox();
    };
    sugar_renderer.scaleToFit({side: 0.25, top: 0.5});
    a_use.parentNode.removeChild(a_use);
    defs_block.parentNode.parentNode.style.display = 'none';
    sugar_renderer.element.canvas.setAttribute('preserveAspectRatio','xMidYMid meet');
  });
};

let populate_palette = async function(widget,palette,donors=['Gal','Glc','Man','GalNAc','GlcNAc','NeuAc','NeuGc','GlcA','IdoA','Xyl','Fuc']) {
  let icons = widget.shadowRoot.getElementById('icons');

  while (palette.lastElementChild && palette.lastElementChild.getAttribute('id') !== 'palette_delete') {
    palette.removeChild(palette.lastElementChild);
  }

  let process_token = Symbol('ACTIVE');

  widget[active_palette_population_symbol] = process_token;

  widget[donors_symbol] = donors;
  let icons_root = document.createElementNS('http://www.w3.org/2000/svg','svg');
  icons.replaceChildren(icons_root);

  if ( ! widget.renderer ) {
    await initialise_renderer_object.call(widget);
  }

  // Always SVGRenderer's own AppendSymbols, not widget.renderer.constructor's -
  // ensure_sugar_icon (below) always builds its hidden palette icons with
  // plain SVGRenderer regardless of the widget's own chosen renderer, so it
  // always needs SVGRenderer's base <symbol> defs here too. Using the
  // widget's actual renderer class instead left the palette completely
  // empty whenever that renderer's own AppendSymbols doesn't populate SVG
  // defs at all - true for every canvas-based renderer (CanvasRenderer's
  // own AppendSymbols is just `return element.ready`, a no-op for this
  // purpose) and for SugarTextRenderer (`static async AppendSymbols() {}`,
  // deliberately empty, since it has no icon shapes to begin with).
  return SVGRenderer.AppendSymbols(icons_root)
  .then( async () => {
    if (widget[active_palette_population_symbol] !== process_token) {
      return;
    }
    delete widget[active_palette_population_symbol];

    let exportparts = 'donor-button, donor-disabled';
    for (let sug of widget.donors) {

      let safe_seq = sug.toLowerCase().replace(/[()\[\]]/g,'_');

      await ensure_sugar_icon.call(widget,icons.querySelector('defs'),sug);

      let palette_entry = palette_template.content.cloneNode(true);
      palette_entry.querySelector('use').setAttribute('xlink:href',`#${safe_seq}`);
      palette_entry.querySelector('input').setAttribute('value',sug);
      palette_entry.querySelector('label').setAttribute('data-donor',sug.toLowerCase());
      palette_entry.querySelector('label').setAttribute('part',`donor-button`);

      palette.appendChild(palette_entry);
      wire_palette_watcher(palette.lastElementChild);
    }
    widget.setAttribute('exportparts',exportparts);

    palette.style.setProperty( '--palette-item-count', palette.children.length);
  });
};

let extend_sugar = function(residue,donor_value,anomer_value,linkage_value) {

  let clazz = this.SugarClass;

  let sug = new clazz();

  sug.sequence = donor_value;

  let new_res = sug.root;

  new_res.anomer = anomer_value;

  new_res.parent_linkage = donor_value.match(/Neu(Gc|Ac)/) ? 2 : 1;

  let delta = `${sug.sequence}(${new_res.anomer}${new_res.parent_linkage}-${linkage_value})`;

  let reaction_string = `${residue.identifier}(u?-?)*+"{${delta}@y2a}"`;

  let ReactionClass = ReactionMass.CopyIO(sug)

  let reaction = new ReactionClass();
  reaction.sequence = reaction_string;

  // if (this.querySelector('input[name="donor"]:checked').reaction) {
  //   reaction = this.querySelector('input[name="donor"]:checked').reaction;
  // }

  let renderer = this.renderer;

  if ( (residue instanceof Repeat.Monosaccharide) &&
       (residue.repeat.mode === Repeat.MODE_MINIMAL) ) {

    if ( (! residue.endsRepeat || residue.repeat.root.identifier !== new_res.identifier) &&
         (['Fuc','HSO3'].indexOf(new_res.identifier) >= 0) ) {
      residue.original.addChild(parseInt(linkage_value),new_res);
    } else {
      residue.addChild(parseInt(linkage_value),new_res);
    }
    return [ ...sug.composition() ];
  } else {
    return reaction.execute(renderer.sugars[0],residue);
  }
}

let form_action = function(widget,ev) {
  ev.preventDefault();
  ev.stopPropagation();

  let donor_value = (this.querySelector('input[name="donor"]:checked') || {}).value;

  if ( ! donor_value ) {
    return;
  }

  let possible_anomers = [...this.querySelectorAll('input[name="anomer"]:not([disabled])')];

  if ( ! this.querySelector('input[name="anomer"]:checked') && possible_anomers.length === 1) {
    possible_anomers[0].checked = true;
  }

  let possible_linkages = [...this.querySelectorAll('input[name="linkage"]:not([disabled])')];
  if ( ! this.querySelector('input[name="linkage"]:checked') && possible_linkages.length === 1) {
    possible_linkages[0].checked = true;
  }


  let anomer_value = this.querySelector('input[name="anomer"]:checked').value;

  let linkage_value = this.querySelector('input[name="linkage"]:checked').value;

  let renderer = widget.renderer;

  let original_location = renderer.sugars[0].location_for_monosaccharide(this.residue);

  let added = widget.extendSugar(this.residue,donor_value,anomer_value,linkage_value);

  // If the editing procedure removes the residue from the tree
  // we should get the original residue back again.
  // FIXME - This might be a source of pain if the linkages are ambiguous
  // and the addition of a child makes the branch ordering flip around

  this.residue = renderer.sugars[0].locate_monosaccharide(original_location);

  this.residue.balance();

  repeatCallback(renderer.sugars[0]);

  renderer.refresh().then( () => {
    for (let new_res of added ) {
      widget.enableResidueInteractivity(new_res, renderer.sugars[0], renderer);
    }
    widget.scaleToFit();
    widget.highlightResidues();
  });

  if ('requestAnimationFrame' in window) {
    requestAnimationFrame( () => {
      widget.sequence = renderer.sugars[0].sequence;
    });
  } else {
    widget.sequence = renderer.sugars[0].sequence;
  }

  this.reset();
  return false;
};

let wire_form_action = function(){
  this.form.addEventListener('finished', form_action.bind(this.form,this));
};

// Show the slice currently under the pointer (mouse hover, or the slice a
// drag is over: DragMenus marks it with the 'hover' class) as a text label on
// the opposite side of the menu from its arc. The arc runs counter-clockwise
// from --start-angle to --end-angle (0 = pointing right), so the label sits
// at the arc's middle angle + 180.
const PIE_READOUT_RADIUS = 30;   // % of the menu box, from its centre

let wire_pie_readout = function(menu) {
  let pointed = null;
  const update = () => {
    const label = pointed || menu.querySelector('label.hover');
    const text = label && menu.hasAttribute('active') ? label.textContent.trim() : '';
    if ( ! text ) {
      menu.removeAttribute('data-current');
      return;
    }
    if (menu.getAttribute('data-current') !== text) {
      menu.setAttribute('data-current', text);
    }
  };
  const place = () => {
    const style = window.getComputedStyle(menu);
    const start = parseFloat(style.getPropertyValue('--start-angle')) || 0;
    const end = parseFloat(style.getPropertyValue('--end-angle')) || 0;
    const opposite = ((start + end) / 2 + 180) * Math.PI / 180;
    menu.style.setProperty('--readout-x', `${(50 + PIE_READOUT_RADIUS * Math.cos(opposite)).toFixed(1)}%`);
    menu.style.setProperty('--readout-y', `${(50 - PIE_READOUT_RADIUS * Math.sin(opposite)).toFixed(1)}%`);
  };
  menu.addEventListener('pointerover', ev => {
    pointed = ev.target.closest ? ev.target.closest('label') : null;
    update();
  });
  menu.addEventListener('pointerout', ev => {
    if ( ! ev.relatedTarget || ! menu.contains(ev.relatedTarget)) {
      pointed = null;
      update();
    }
  });
  new MutationObserver(mutations => {
    if (mutations.some(m => m.attributeName === 'active')) {
      pointed = null;
      if (menu.hasAttribute('active')) {
        place();   // the angles change with the layout (phone vs desktop)
      }
    }
    update();
  }).observe(menu, { attributes: true, attributeFilter: ['active', 'class'], subtree: true });
};

let initialise_events = function() {
  if ( ! this.hasAttribute('editable')) {
    return;
  }
  log.info('Initialising global events');
  wire_palette_pagezoom.call(this);
  wire_form_check_class.call(this);
  wire_form_action.call(this);
  this.shadowRoot.querySelectorAll('ccg-piemenu').forEach(wire_pie_readout);
  if ('ResizeObserver' in window) {
    new ResizeObserver(() => {
      const palette = this.shadowRoot.getElementById('palette');
      this.style.setProperty( '--palette-height', (palette.offsetHeight - 32)+'px');
    }).observe(this.shadowRoot.getElementById('palette'));
  }
  if (this.hasAttribute('editable') && this.shadowRoot.querySelector('#anomer_menu')) {
    this.shadowRoot.querySelector('#anomer_menu').addEventListener('click', () => {
      setTimeout( () => {
        const linkage_chooser = this.shadowRoot.querySelector('#linkage_menu');
        if (! linkage_chooser) {
          return;
        }
        if ([...linkage_chooser.querySelectorAll('label:not([data-disabled])')].length === 1) {
          this.form.clear();
          linkage_chooser.querySelector('label:not([data-disabled])').click();
          this.form.reset();
        }
      },0);
    }, {capture: true});
  }
  log.info('Initialised global events');
};


// A renderer's own file for `format` (glycan.js Renderer#exportAs, e.g.
// knit-glycan.js's knitting pattern for 'svg'), as a URL to download or
// preview; null when the renderer leaves that format to ImageSaver.
const EXPORT_MIME = { svg: 'image/svg+xml', png: 'image/png' };
const custom_export = async (renderer,format) => {
  let custom = renderer && typeof renderer.exportAs === 'function' ? await renderer.exportAs(format) : null;
  if ( ! custom ) {
    return null;
  }
  let blob = custom.data instanceof Blob ? custom.data : new Blob([custom.data],{type: EXPORT_MIME[format] || 'application/octet-stream'});
  return { url: URL.createObjectURL(blob), extension: custom.extension || `.${format}` };
};

let initialise_renderer_object = async function() {
  if ( ! this.shadowRoot ) {
    return;
  }

  let renderer_class = await this.getRendererClass();

  let get_sugars_url = () => {
    return window.getComputedStyle(this).getPropertyValue('--sugars-url') || this.getAttribute('sugars');
  };

  let overriding_renderer = class extends renderer_class {
    static async AppendSymbols(element, SYMBOLS_STRING) {
      return await renderer_class.AppendSymbols(element,SYMBOLS_STRING);
    }
    static get SYMBOLS() {
      const sugars_url = get_sugars_url();
      if (sugars_url !== null && sugars_url !== "null" && sugars_url) {
        return fetch(sugars_url).then( body => body.text());
      } else {
        return renderer_class.SYMBOLS;
      }
    }
  }

  if ( this.renderer ) {
    // Renderers that attach their own listeners (e.g. isomer/zdog's
    // WobbleCanvasRenderer, listening for device-orientation tilt) expose an
    // optional `disconnect()` to tear those down -- without this, swapping
    // away from one would leave it listening forever, still updating a
    // renderer instance nothing points at any more. Every other renderer has
    // no `disconnect`, so this is a no-op for them.
    if (typeof this.renderer.disconnect === 'function') {
      this.renderer.disconnect();
    }
    while (this.shadowRoot.getElementById('output').firstChild) {
      this.shadowRoot.getElementById('output').removeChild(this.shadowRoot.getElementById('output').firstChild);
    }
    this.renderer = null;
  }

  this.renderer = new overriding_renderer(this.shadowRoot.getElementById('output'),this.LayoutEngine);

  // A page offering export buttons re-reads `exports` on this: the new
  // renderer may save as different formats than the one it replaced.
  this.dispatchEvent(new Event('rendererchange'));
}

let initialise_renderer = function() {
  if ( ! this.shadowRoot ) {
    return;
  }
  this.LayoutEngine.LINKS = this.hasAttribute('links') ? true : false;

  this.renderer.rotate = this.hasAttribute('horizontal');
  this.renderer.leftToRight = false;

  update_icon_text_orientation.call(this);

  log.info('Wiring canvas events');
  wire_renderer_canvas_events.call(this);
  wire_renderer_fisheye.call(this);
  log.info('Wired canvas events');
  let clazz = this.SugarClass;
  let sug = new clazz();
  this.renderer.addSugar(sug);
  if (this.sequence || (this.sequence == '' && this.renderer.sugars[0].sequence != this.sequence)) {
    update_sequence.call(this);
    this._redraw_sugar();
    if (sug.repeats.length > 0) {
      repeatCallback(sug);
    }
    update_repeats.call(this);
  }
};

let update_sugar_seq = function(watched_text_nodes) {
  let newseq = watched_text_nodes.map( n => n.textContent).join('');
  newseq = newseq.replace(/^\s+/,'').replace(/\s+$/,'');
  if (newseq !== this.sequence) {
    this[sequence_symbol] = newseq;
  }
  if (this.sequence || this.sequence == '') {
    update_sequence.call(this);
  }
  this._redraw_sugar();

};

if (window.ShadyCSS) {
  ShadyCSS.prepareTemplate(tmpl, 'ccg-sviewer');
}

// Exported so index.js's SViewer (ccg-sviewer, the full/editable element)
// can register its own extra renderer entries (text/fiziko/heraldic/legra/...)
// directly into this SAME Map, rather than building a second, separate one -
// a `ccg-sviewer-lite` element has its own `RegisteredRenderers` getter
// reading this exact Map, so a renderer only registered on SViewer's own
// (previously distinct) Map was silently invisible to every
// <ccg-sviewer-lite>, falling back to plain SVGRenderer no matter what its
// `renderer` attribute said. One shared Map means whichever of 'sviewer' or
// 'sviewer/lite' ends up imported into a bundle, every renderer registered
// anywhere in it is usable from any ccg-sviewer-lite/ccg-sviewer instance in
// that same bundle.
const renderers = new Map(Object.entries({
  svg: SVGRenderer,
  canvas: CanvasRenderer
}));

// Generic registration helper - no knowledge of any specific renderer, just a thin guard over
// renderers.set(). Previously index.js was the one place that called .set() on this Map, for a
// fixed list of names (text/fiziko/heraldic/.../celtic) - that made adding a new *-glycan.js
// sibling package a PR against sviewer itself, and made sviewer depend on every renderer package
// it listed, forever, whether a given consumer used it or not (see
// workbench/plans/theme-takeover-architecture.md, Phase 5). Call this instead, from whichever
// site/bundle actually wants a name available - each site's own renderers.js then only depends on
// the renderer packages it actually lists. The guard exists because registration is now spread
// across independent call sites instead of one reviewed list, so two unrelated callers silently
// claiming the same name would otherwise be easy to miss.
export function registerRenderer(name, loader) {
  if (renderers.has(name)) {
    console.warn(`ccg-sviewer: overwriting renderer registration for "${name}"`);
  }
  renderers.set(name, loader);
}

const scale_to_fit = function() {
  let padding = Object.assign({}, this.renderer.constructor.DEFAULT_PADDING || { top: 0, side: 0 });
  let padding_side = window.getComputedStyle(this).getPropertyValue('--sugar-padding-side');
  let padding_top = window.getComputedStyle(this).getPropertyValue('--sugar-padding-top');

  if ( padding_side && typeof padding_side !== 'undefined' ) {
    padding.side = parseFloat(padding_side);
  }
  if ( padding_top && typeof padding_top !== 'undefined' ) {
    padding.top = parseFloat(padding_top);
  }
  return this.renderer.scaleToFit(padding);
};

class SViewer extends WrapHTML {

  #SUGAR_CLASS = IupacSugar;

  static get observedAttributes() {
    return ['links','horizontal','linkangles','sugars','renderer'];
  }

  static get RegisteredRenderers() {
    return renderers;
  }

  // A registry entry is either the renderer class itself, or (for
  // renderers that pull in a whole extra library, e.g. the sketch/legra
  // modes' roughjs/legra) a function returning a dynamic import() promise
  // for it, so that library only loads the first time it's selected.
  async getRendererClass() {
    const name = this.hasAttribute('renderer') ? this.getAttribute('renderer') : null;
    const entry = name ? this.constructor.RegisteredRenderers.get(name) : null;
    if (!entry) {
      if (name) {
        console.warn(`ccg-sviewer-lite: unknown renderer "${name}", falling back to plain SVGRenderer - is whatever registers it imported on this page?`);
      }
      return SVGRenderer;
    }
    return typeof entry === 'function' && !entry.prototype ? await entry() : entry;
  }
  get SugarClass() {
    return this.#SUGAR_CLASS;
  }

  set SugarClass(clazz) {
    this.#SUGAR_CLASS = clazz;
  }

  constructor() {
    super();
    this[repeats_symbol] = [];
    log('Initiating Sviewer element');
  }


  fullRefresh() {
    return this._redraw_sugar();
  }

  _redraw_sugar() {
    return redraw_sugar.call(this);
  }

  enableResidueInteractivity(residue,sugar,renderer=this.renderer) {
    enableDropResidue.call( this, renderer, residue );
  }

  scaleToFit() {
    if ('requestAnimationFrame' in window) {
      if (this[scale_timeout_symbol]) {
        window.cancelAnimationFrame(this[scale_timeout_symbol]);
      }
      this[scale_timeout_symbol] = window.requestAnimationFrame(() => {
        scale_to_fit.call(this);
      });
    } else {
      return scale_to_fit.call(this);
    }
  }

  // What the current renderer can be saved as: glycan.js's Renderer
  // `exports`, [{ format, label? }] (e.g. svg + png for an SVG renderer, png
  // only for a canvas one). Re-read it on 'rendererchange'.
  get exports() {
    return (this.renderer && this.renderer.exports) || [];
  }

  async toDataURL(format='image/svg') {
    if (format == 'image/svg') {
      format = 'svg'
    }
    if (format == 'image/png') {
      format = 'png'
    }
    let custom = await custom_export(this.renderer,format);
    if (custom) {
      return custom.url;
    }
    let data = await prepareImage(this,this.renderer.element.canvas,format);
    return data;
  }

  async save(format='svg',opts) {
    let custom = await custom_export(this.renderer,format);
    if (custom) {
      download(custom.url,`${this.sequence}${custom.extension}`);
      setTimeout(() => URL.revokeObjectURL(custom.url),30000);
      return;
    }
    return ImageSaver(this,this.renderer.element.canvas,format,this.sequence,opts);
  }

  saveVideo(durationMs,fps) {
    return this.save('video',{durationMs,fps});
  }

  get LayoutEngine() {
    if (this.renderer instanceof CanvasRenderer) {
      if (this.hasAttribute('linkangles')) {
        return LinkageLayoutFishEye;
      } else {
        return SugarAwareLayoutFishEye;
      }
    } else {
      let proto_engine = this.hasAttribute('linkangles') ? LinkageLayoutFishEye : SugarAwareLayoutFishEye;
      return get_layout_engine(this,proto_engine);
    }
  }

  async attributeChangedCallback(name) {
    if (name === 'renderer') {
      if ( ! this.shadowRoot ) {
        return;
      }
      await initialise_renderer_object.call(this);
      await this.renderer.constructor.SYMBOLS;
      // Same as connectedCallback: a new renderer has an empty canvas, and
      // plain SVGRenderer (unlike the Fiziko family, which load their own in
      // their constructors) only gets its <symbol>s from this call - without
      // it, swapping back to the default renderer drew every residue as a
      // <use> pointing at nothing. Editable viewers get theirs from the
      // palette's defs in this shadow root instead.
      if ( ! this.hasAttribute('editable')) {
        await this.renderer.appendSymbols();
      }
      initialise_renderer.call(this);
      return;
    }
    if (name === 'links') {
      if (this.hasAttribute('links')) {
        this.LayoutEngine.LINKS = true;
      } else {
        this.LayoutEngine.LINKS = false;
      }
      if (this.renderer) {
        this.renderer.refresh();
        this.scaleToFit();
      }
    }
    if (name === 'sugars') {
      if (this.hasAttribute('sugars')) {
        this.style.setProperty( '--sugars-url', this.getAttribute('sugars'));
      }
    }
    if (name === 'horizontal') {
      if ( ! this.renderer ) {
        return;
      }

      if (this.hasAttribute('horizontal')) {
        this.renderer.rotate = true;
      } else {
        this.renderer.rotate = false;
      }

      update_icon_text_orientation.call(this);

      if (this.getAttribute('renderer') === 'heraldic') {
        // Works around a glycan.js limitation: an already-rendered
        // residue's cached hatch texture is only rebuilt the first time
        // that residue is drawn (Renderer.js's render_sugar only calls
        // renderIcon() when there's no existing entry for it) - toggling
        // this attribute changes every residue's rotation, but a plain
        // refresh() only updates their outer shape transform, leaving the
        // tincture hatching baked in at the old (pre-toggle) rotation.
        // Dropping and re-adding each sugar forces every residue through
        // the icon-creation path again, with the now-current rotation.
        // Other renderers don't need this - Fiziko's own textures
        // (shaded/latitude/longitude) don't depend on rotation at all.
        const sugars = this.renderer.sugars;
        this.renderer.removeAllSugars();
        for (const sugar of sugars) {
          this.renderer.addSugar(sugar);
        }
      }

      this.renderer.refresh();
      setTimeout(() => this.scaleToFit(),500);
    }
    if (name === 'linkangles') {
      if (! this.renderer) {
        return;
      }
      this.LayoutEngine.LINKS = this.renderer.LayoutEngine.LINKS;
      this.renderer.LayoutEngine = this.LayoutEngine;
      this.renderer.refresh();
      this.scaleToFit();
    }
  }

  async disconnectedCallback() {
  }

  async connectedCallback() {
    if (window.ShadyCSS) {
      ShadyCSS.styleElement(this);
    }
    if (this.shadowRoot) {
      return;
    }
    let shadowRoot = this.shadowRoot ? this.shadowRoot : this.attachShadow({mode: 'open'});

    let tmpl_content = tmpl.content.cloneNode(true);

    if (! this.hasAttribute('editable')) {
      let pie_parent = tmpl_content.getRootNode().querySelector('.pie_parent');
      pie_parent.parentNode.removeChild(pie_parent);
    }

    shadowRoot.appendChild(tmpl_content);

    this.form = this.shadowRoot.getElementById('new_linkage');
    if (this.form) {
      this.form.style.display = 'none';
    }

    let slot = this.shadowRoot.getElementById('textcontent');
    if (slot.assignedNodes({flatten: true})[0]) {
      this[sequence_symbol] = slot.assignedNodes({flatten: true})[0].textContent;
    }

    let watched_text_nodes;

    slot.addEventListener('slotchange', () => {
      let watched_text_nodes = (slot.assignedNodes({flatten: true }).filter( node => node.nodeType === Node.TEXT_NODE ));
      let update_func = update_sugar_seq.bind(this,watched_text_nodes);
      for (let node of watched_text_nodes) {
        node.addEventListener('DOMCharacterDataModified', update_func,false);
      }
      update_sugar_seq.call(this,watched_text_nodes);
    });

    if (this.hasAttribute('sugars')) {
      this.style.setProperty( '--sugars-url', this.getAttribute('sugars'));
    }

    await initialise_renderer_object.call(this);

    await this.renderer.constructor.SYMBOLS;

    if (this.hasAttribute('editable')) {
      await populate_palette(this,this.shadowRoot.getElementById('palette'));
    } else {
      await this.renderer.appendSymbols();
    }

    initialise_renderer.call(this);
    initialise_events.call(this);

    setTimeout(() => {
      this.shadowRoot.querySelector('#palette').classList.remove('expanded');
    },1000);

    const max_opacity = 0.3;

    let selection_highlighter = new Highlighter(this,'selection');
    selection_highlighter.setStates({angle:0, opacity:0}, { angle: 2*Math.PI, opacity: max_opacity });
    selection_highlighter.duration = RESIDUE_SELECTION_TIMEOUT - 50;
    selection_highlighter.draw = ({ angle, opacity },{x, y, width, height, zoom},ctx) => {
      ctx.beginPath();
      ctx.lineWidth = parseFloat((10 / Math.max(zoom,1)).toFixed(2));
      if (opacity >= max_opacity) {
        ctx.strokeStyle = window.getComputedStyle(this).getPropertyValue('--selection-color').trim() || 'grey';
      } else {
        ctx.strokeStyle = selection_highlighter.ink(opacity.toFixed(2));
      }
      ctx.arc( x+0.5*width,y+0.5*height, 1.5*width/2,-0.5*Math.PI, angle-0.5*Math.PI, false );
      ctx.stroke();
    };
    this[highlighter_symbol] = selection_highlighter;
  }

  get donors() {
    return Object.freeze([].concat(this[donors_symbol]));
  }

  setDonors(donors) {
    return populate_palette(this,this.shadowRoot.getElementById('palette'),[].concat(donors));
  }

  set donors(donors) {
    this.setDonors(donors);
  }

  set sequence(seq) {
    if (this.sequence !== seq) {
      let slot = this.shadowRoot.getElementById('textcontent');
      let text = (slot.assignedNodes({flatten: true }).filter( node => node.nodeType === Node.TEXT_NODE ))[0];
      text.textContent = seq;
      slot.dispatchEvent(new Event('slotchange'));
      repeatCallback(this.renderer.sugars[0]);
      update_repeats.call(this);
      let event = new Event('change',{bubbles: true});
      this.dispatchEvent(event);
    }
    return seq;
  }
  get sequence() {
    return this[sequence_symbol];
  }

  get sugar() {
    return this.renderer.sugars[0];
  }

  get repeats() {
    return this[repeats_symbol];
  }

  extendSugar(residue,donor_value,anomer_value,linkage_value) {
    return extend_sugar.call(this,residue,donor_value,anomer_value,linkage_value);
  }

  highlightResidues(residues=[]) {
    this[highlighter_symbol].highlight(residues);
  }

}

customElements.define('ccg-sviewer-lite',SViewer);

export default SViewer;
export { IupacSugar, renderers as RegisteredRenderers };