// Run: node games/bangbang/html5/static-server/engine/motion-policy.test.js
import assert from 'node:assert/strict';
import {GameMotionPolicy,resolveMotion} from '../../motion_policy.js';
assert.equal(resolveMotion('full',true),'full');
assert.equal(resolveMotion('system',true),'reduced');
assert.equal(resolveMotion('system',false),'full');
assert.equal(resolveMotion('reduced',false),'reduced');
const media=new EventTarget();media.matches=true;
const events=new EventTarget();
const policy=new GameMotionPolicy({media,events,storage:{getItem:()=> 'invalid',setItem:()=>{throw Error('blocked');}}});
assert.equal(policy.mode,'system');let calls=0;
const unsub=policy.subscribe(()=>calls++);
assert.deepEqual(policy.setMode('full'),{persisted:false});assert.equal(policy.snapshot().effective,'full');
media.matches=false;media.dispatchEvent(new Event('change'));assert.equal(calls,2);
assert.throws(()=>policy.setMode('invalid'),TypeError);
unsub();media.dispatchEvent(new Event('change'));assert.equal(calls,2);
policy.dispose();
console.log('Motion policy modes, blocked storage, media changes and unsubscribe passed');
