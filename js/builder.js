/* globals document,HTMLElement,customElements,window,fetch,ShadyCSS */
'use strict';

import debug from './Debug.js';

import { CondensedIupac, Reaction, ReactionGroup, Repeat, Monosaccharide } from 'glycan.js';
import { default as SViewer, IupacSugar } from './sviewer';

import Highlighter from './highlighter';

const ELEMENT_NAME = 'ccg-sugarbuilder';

const Iupac = CondensedIupac.IO;

class IupacReaction extends Iupac(Reaction) {}

const module_string='sviewer:builder';

const log = debug(module_string);

function WrapHTML() { return Reflect.construct(HTMLElement, [], Object.getPrototypeOf(this).constructor); }
Object.setPrototypeOf(WrapHTML.prototype, HTMLElement.prototype);
Object.setPrototypeOf(WrapHTML, HTMLElement);

const donor_map_symbol = Symbol('donor_map');



const tmpl = document.createElement('template');

tmpl.innerHTML = `
<style>
  :host {
    --_demoted-opacity: var(--demoted-opacity, 0.8);
  }
  :host {
    display: block;
    position: relative;
  }

  :host ccg-builder {
    width: 100%;
    height: 100%;
  }

  :host .widget_contents {
    width: 100%;
    height: 100%;
    position: relative;
  }
</style>
<div class="widget_contents" >
  <ccg-builder editable resizable links id="viewer"><slot></slot></ccg-builder>
</div>
`;

const demote_items = function(enabled_weight,elements,values) {
  if ( ! values ) {
    for (let el of elements) {
      el.removeAttribute('data-weight');
    }
    return;
  }
  for (let el of elements) {
    el.removeAttribute('disabled');
    if (values.indexOf(el.value) >= 0) {
      el.setAttribute('data-weight',enabled_weight);
    } else {
      el.setAttribute('data-weight','-1');
    }
  }
};

const disable_items = function(elements,values) {
  if ( ! values ) {
    for (let el of elements) {
      el.removeAttribute('disabled');
    }
    return;
  }
  for (let el of elements) {
    el.removeAttribute('data-weight');
    if (values.indexOf(el.value) >= 0) {
      el.removeAttribute('disabled');
    } else {
      el.setAttribute('disabled','');
    }
  }
};

const adapt_form = function(elements,values) {
  if (this.hasAttribute('strict')) {
    return disable_items(elements,values);
  }
  return demote_items(4,elements,values);
};

const update_donors = async function(donors) {
  let reaction_donors = donors.reactions
                              .filter( reac => reac.delta.composition().length == 2 )
                              .map( reac => [].concat(reac.delta.composition()).reverse().shift().identifier )
                              .filter( (o,i,a) => a.indexOf(o) === i );
  const viewer = this;
  let donor_descriptors = viewer.donors.concat( reaction_donors.filter( donor => viewer.donors.indexOf(donor) < 0 ) );
  let chain_donors = donors.reactions
                              .filter( reac => reac.delta.composition().length > 2 || reac.delta.root.identifier !== 'Root' );

  let donor_reaction_map = new Map();

  for (let reactionset of chain_donors) {
    for (let reaction of reactionset.positive) {
      let reaction_sequence = reaction.delta.sequence.replace(/\([abu]\d+-\d+\)$/,'');
      if (reaction.delta.root.identifier !== 'Root') {
        let donor_res = reaction.delta.root.children[0];
        if ( ! donor_res ) {
          continue;
        }
        reaction_sequence = donor_res.toSugar(reaction.delta.constructor).sequence;
      }
      if ( ! donor_reaction_map.has(reaction_sequence) ) {
        donor_reaction_map.set( reaction_sequence, new Map());
      }
      donor_reaction_map.get(reaction_sequence).set(reaction.delta.sequence,reaction);
      donor_descriptors.push( reaction_sequence );
    }
  }

  viewer[donor_map_symbol] = donor_reaction_map;

  let unique_donors = donor_descriptors.filter( (o,i,a) => a.indexOf(o) === i  );
  return viewer.setDonors(unique_donors);
};

let write_link = link => {
  let int_link = parseInt(link);

  if (int_link < 0) {
    if (int_link === Monosaccharide.LINKAGES.O) {
      return 'O';
    }
    if( int_link === Monosaccharide.LINKAGES.N) {
      return 'N';
    }
  }
  return int_link <= 0 ? '?' : ''+link;
};

function extend_sugar(residue,donor_value,anomer_value,linkage_value) {
  let clazz = this.SugarClass;

  let sug = new clazz();

  sug.sequence = donor_value;

  let new_res = sug.root;

  new_res.anomer = anomer_value;

  new_res.parent_linkage = donor_value.match(/Neu(Gc|Ac)/) ? 2 : 1;

  let delta = `${sug.sequence}(${new_res.anomer}${new_res.parent_linkage}-${write_link(linkage_value)})`;

  let reaction_string = `${residue.identifier}(u?-?)*+"{${delta}@y2a}"`;

  let reaction = new IupacReaction();
  reaction.sequence = reaction_string;

  let donor_map = this[donor_map_symbol];
  if (donor_map.has(donor_value)) {
    let donor_reactions = donor_map.get(donor_value);
    for (let donor_reaction of donor_reactions.values()) {
      let child = donor_reaction.delta.root.children[0];
      let child_linkage = donor_reaction.delta.root.linkageOf(child);
      if (child.anomer == anomer_value && child_linkage == linkage_value) {
        reaction = donor_reaction;
      }
    }
  }

  let renderer = this.renderer;

  if ( (residue instanceof Repeat.Monosaccharide) &&
       (residue.repeat.mode === Repeat.MODE_MINIMAL) ) {
    if ( (! residue.endsRepeat || residue.repeat.root.identifier !== new_res.identifier) &&
         (['Fuc','HSO3'].indexOf(new_res.identifier) >= 0) ) {
      reaction.execute(renderer.sugars[0],residue);
    }
    return [ ...sug.composition() ];
  } else {
    return reaction.execute(renderer.sugars[0],residue);
  }

}

const reset_form_disabled = function(widget,viewer) {
  if (viewer.renderer.sugars.length < 1) {
    adapt_form.call(widget, [...viewer.form.querySelectorAll('input[name="donor"]')]);
    return
  }
  let sugar = viewer.renderer.sugars[0].clone();
  sugar.freeze();
  viewer.available.highlight();
  let supported = widget.reactiongroup.supportsLinkageAt(sugar);
  if (viewer.form.querySelector('input[name="donor"]')) {
    adapt_form.call(widget,Array.from(viewer.form.querySelectorAll('input[name="donor"]')).filter(el => el.value !== 'delete'),supported.donor);
  }
  adapt_form.call(widget,[...viewer.form.querySelectorAll('input[name="anomer"]')]);
  adapt_form.call(widget,[...viewer.form.querySelectorAll('input[name="linkage"]')]);
};

const wire_sviewer_events = function(viewer) {
  const widget = this;
  let changed = false;
  viewer.form.addEventListener('change',function() {
    viewer.available.highlight();
    let reactions = widget.reactiongroup;

    let donor_val = (this.querySelector('input[name="donor"]:checked') || {}).value ? this.querySelector('input[name="donor"]:checked').value : undefined;
    let linkage_val = (this.querySelector('input[name="linkage"]:checked') || {}).value ? parseInt(this.querySelector('input[name="linkage"]:checked').value) : undefined;
    let residue_val = this.residue ? this.residue : undefined;
    let sugar = viewer.renderer.sugars[0].clone();
    sugar.freeze();
    if (residue_val) {
      residue_val = sugar.locate_monosaccharide(viewer.renderer.sugars[0].location_for_monosaccharide(residue_val));
    }
    let supported = reactions.supportsLinkageAt(sugar,donor_val,linkage_val,residue_val);
    if (donor_val === 'delete') {
      // Every residue is a valid delete target (see enableDropResidue's
      // click handler in lite.js) - 'delete' isn't a real reaction donor,
      // so supportsLinkageAt never reports any substrate for it.
      viewer.available.highlight(viewer.renderer.sugars[0].composition());
    } else if (supported.substrate) {
      viewer.available.highlight(supported.substrate.map( res => sugar.location_for_monosaccharide(res) ).map( loc => viewer.renderer.sugars[0].locate_monosaccharide(loc) ));
    }
    if (supported.anomerlinks && (this.querySelector('input[name="anomer"]:checked') || {}).value) {
      let existing_linkages = [...this.residue.child_linkages.keys()];
      let anomer = (this.querySelector('input[name="anomer"]:checked') || {}).value;
      supported.linkage = supported.anomerlinks
                          .filter( linkpair => linkpair.match(anomer) )
                          .map( l => parseInt(l.substr(1)) )
                          .filter( l => existing_linkages.indexOf(l) < 0);
    }
    adapt_form.call(widget,[...viewer.form.querySelectorAll('input[name="anomer"]')],supported.anomer);
    adapt_form.call(widget,[...viewer.form.querySelectorAll('input[name="linkage"]')],supported.linkage.map( link => ''+link ));
    changed = true;
  });
  viewer.form.addEventListener('reset',function() {
    viewer.available.highlight();
    if (! changed) {
      return;
    }
    window.cancelAnimationFrame(reset_form_disabled.timeout);
    reset_form_disabled.timeout = window.requestAnimationFrame( reset_form_disabled.bind(null,widget,viewer) );
    changed = false;
  });

  // Tracks which residue icon (if any) the mouse is currently over, for
  // the delete-mode X's hover-thicken effect in the 'draw' callback below.
  // Deliberately plain mouseover/mouseout, NOT enableDropResidue's
  // dragenter/dragleave (lite.js) - those only fire during an actual HTML5
  // drag gesture (dragging a donor item from the palette), confirmed via
  // DragManager.js, which just forwards real native drag events rather
  // than synthesizing them from mouse movement. The delete tool has
  // nothing to drag - you just click - so dragenter never fires at all
  // while using it.
  //
  // Listens on shadowRoot rather than viewer.renderer.element.canvas:
  // wire_sviewer_events runs here before super.connectedCallback() has
  // finished setting up the renderer (viewer.renderer/viewer.available
  // don't exist yet at this point), but shadowRoot already does, and
  // bubbling carries the event there regardless of when the icons
  // themselves get created later - no need for the canvas element to
  // exist yet at listener-attachment time.
  const redrawAvailableOnHover = () => {
    if (! viewer.available) {
      return;
    }
    if (viewer.form.querySelector('input[name="donor"]:checked')?.value === 'delete') {
      viewer.available.highlight(viewer.renderer.sugars[0].composition());
    }
  };
  viewer.shadowRoot.addEventListener('mouseover', (ev) => {
    const el = ev.target.closest?.('[part*="residue_location_"]') || null;
    if (el === viewer._hoveredResidueElement) {
      return;
    }
    viewer._hoveredResidueElement = el;
    redrawAvailableOnHover();
  });
  viewer.shadowRoot.addEventListener('mouseout', () => {
    if (! viewer._hoveredResidueElement) {
      return;
    }
    viewer._hoveredResidueElement = null;
    redrawAvailableOnHover();
  });

};

if (window.ShadyCSS) {
  ShadyCSS.prepareTemplate(tmpl, ELEMENT_NAME);
}

class SugarBuilder extends SViewer {

  static get observedAttributes() {
    return ['resizable','links','horizontal','strict','linkangles','renderer'];
  }

  constructor() {
    super();
    log('Initiating SugarBuilder element');
  }

  connectedCallback() {

    this.setAttribute('editable','');

    // Moving the builder (e.g. into a Picture-in-Picture window and back)
    // connects it again: set up once, on the first connect, so it keeps its
    // reactions and events.
    const first = !this.shadowRoot;

    super.connectedCallback();

    if (!first) {
      return;
    }

    const shadowRoot = this.shadowRoot;

    wire_sviewer_events.call(this,this);

    if (this.hasAttribute('reactions-src')) {
      fetch(this.getAttribute('reactions-src') || 'reactions.json')
      .then((response) => response.json())
      .then((reactions) => this.reactions = reactions )
      .then( () => reset_form_disabled(this,this) );
    }

    this.reactiongroup = ReactionGroup.groupFromJSON({},IupacSugar);


    if ( this.reactiongroup ) {
      update_donors.call(this,this.reactiongroup).then( () => {
        if( this.palette_ready_promise ) {
          this.palette_ready_promise.then( () => {
            reset_form_disabled(this,this);
          });
        }
      });
    }

    let selection_highlighter = new Highlighter(this,'available');
    selection_highlighter.setStates({opacity:0}, { opacity: 1 });
    selection_highlighter.duration = 10;
    selection_highlighter.draw = ({ angle, opacity },{x, y, width, height, zoom},ctx,res) => {
      // Shares this one Highlighter/canvas/part-token channel for two
      // different tools: the normal dashed "valid substrate" circle, and
      // (while the delete tool is selected) a small X over every residue,
      // since every residue is a valid delete target. The call site above
      // picks WHICH residues get highlighted at all; this picks HOW to
      // draw each one, checked fresh each frame against the live form.
      const isDelete = this.form.querySelector('input[name="donor"]:checked')?.value === 'delete';
      ctx.globalAlpha = opacity;
      if (isDelete) {
        // `res` is the residue this particular draw call is for (see
        // highlighter.js's performHighlight) - comparing its own icon
        // element against the mouseover/mouseout-tracked
        // _hoveredResidueElement (set up above in wire_sviewer_events)
        // lets a canvas-drawn shape react to hover, which plain CSS
        // :hover can't reach since this isn't an SVG/DOM element.
        const resElement = this.renderer.rendered.get(res)?.residue?.element;
        const isHovered = !!resElement && resElement === this._hoveredResidueElement;
        const cx = x+0.5*width, cy = y+0.5*height, r = 0.25*Math.min(width,height);
        ctx.beginPath();
        ctx.lineWidth = parseFloat(((isHovered ? 4 : 2) / Math.max(zoom,1)).toFixed(2));
        ctx.strokeStyle = 'rgba(200,0,0,0.9)';
        ctx.moveTo(cx-r, cy-r); ctx.lineTo(cx+r, cy+r);
        ctx.moveTo(cx+r, cy-r); ctx.lineTo(cx-r, cy+r);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = parseFloat((2 / Math.max(zoom,1)).toFixed(2));
        ctx.strokeStyle = selection_highlighter.ink(0.5);
        ctx.arc( x+0.5*width,y+0.5*height, 1.2*width/2,-0.5*Math.PI, 2*Math.PI, false );
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    };
    this.available = selection_highlighter;
  }

  attributeChangedCallback(name) {
    super.attributeChangedCallback(name);

    if ( ! this.shadowRoot ) {
      return;
    }

    if (name === 'strict') {
      reset_form_disabled(this,this);
    }
  }

  savePNG() {
    this.save('png');
  }

  saveSVG() {
    this.save('svg');
  }

  saveVideo(durationMs,fps) {
    return this.save('video',{durationMs,fps});
  }

  set sequence(sequence) {
    super.sequence = sequence;
    setTimeout( () => reset_form_disabled(this,this),10);
  }

  get sequence() {
    return super.sequence;
  }

  get textContent() {
    return this.sequence;
  }

  get repeats() {
    return super.repeats;
  }

  set reactions(reactions) {

    this.reactiongroup = ReactionGroup.groupFromJSON(reactions,IupacSugar);
    update_donors.call(this,this.reactiongroup).then( () => {
      reset_form_disabled(this,this);
    });
  }

  get reactions() {
    return this.reactiongroup;
  }

}

customElements.define(ELEMENT_NAME,SugarBuilder);

export default SugarBuilder;