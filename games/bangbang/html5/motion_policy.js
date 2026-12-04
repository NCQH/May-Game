const KEY='bb-motion-mode-v1', MODES=new Set(['system','full','reduced']);
export function resolveMotion(mode,systemReduced) {
  return mode==='full'?'full':mode==='reduced'||systemReduced?'reduced':'full';
}
export class GameMotionPolicy {
  constructor({storage,media=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)'),events=globalThis}={}) {
    this.media=media;this.events=events;this.listeners=new Set();this.mode='system';
    try{this.storage=storage??globalThis.localStorage;const saved=this.storage?.getItem(KEY);if(MODES.has(saved))this.mode=saved;}catch{}
    this.onMedia=()=>this.emit();
    this.onStorage=event=>{if(event.key!==KEY)return;this.mode=MODES.has(event.newValue)?event.newValue:'system';this.emit();};
    media?.addEventListener?.('change',this.onMedia);events.addEventListener?.('storage',this.onStorage);
  }
  snapshot(){return {mode:this.mode,systemReduced:Boolean(this.media?.matches),effective:resolveMotion(this.mode,Boolean(this.media?.matches))};}
  setMode(mode){
    if(!MODES.has(mode))throw new TypeError('Invalid motion mode');
    this.mode=mode;let persisted=false;
    try{if(this.storage){this.storage.setItem(KEY,mode);persisted=true;}}catch{}
    this.emit();return {persisted};
  }
  subscribe(fn){this.listeners.add(fn);return()=>this.listeners.delete(fn);}
  emit(){for(const fn of this.listeners)fn(this.snapshot());}
  dispose(){this.media?.removeEventListener?.('change',this.onMedia);this.events.removeEventListener?.('storage',this.onStorage);this.listeners.clear();}
}
export const motionPolicy=new GameMotionPolicy();
