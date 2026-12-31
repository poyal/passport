// Fast deterministic time checks, independent of Chromium's CDP network test.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {join} from 'node:path';
const root=process.cwd();
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[0-9a-f]{8}$/);
await build({entryPoints:['stream/recovery-94.ts'],bundle:true,platform:'node',format:'esm',
  outfile:join(root,'stream/watch-check-94.mjs')});
const {ScreenRecovery}=await import('./watch-check-94.mjs');
const tally=[];
function run(label,test){
  const requests=[],states=[];
  let queued=true;
  const view=new ScreenRecovery(state=>states.push(state),serial=>{requests.push(serial);return queued;});
  view.paint(2,1000);
  const tick=(now,serial=2,visible=true)=>view.tick(now,{serial,visible});
  test({view,requests,states,tick,reject:()=>{queued=false;}});
  view.dispose();assert(!view.timed);
  tally.push(label);
}
run('idle-day',({view,requests,states,tick})=>{
  for(let time=1000;time<86401000;time+=125)tick(time);
  assert.equal(view.stateNow,'ready');assert.deepEqual(requests,[]);assert.deepEqual(states,[]);
});
run('online-only',({view,tick,requests})=>{
  for(let t=1010;t<15000;t+=50){view.online(t);tick(t);}
  assert.deepEqual(requests,[]);
});
run('stable-serial',({view,tick,requests,states})=>{
  view.offline();view.offline();assert(view.blocked);
  for(let t=1010;t<30000;t+=125)tick(t);
  assert.deepEqual(requests,[]);assert(!view.manual(2));
  view.online(30000);view.online(30100);tick(30499);tick(30500,3);tick(30501,2,false);
  assert.deepEqual(requests,[]);tick(30502);assert.deepEqual(requests,[2]);
  assert(!view.manual(2));view.reply(2,true);
  tick(38499);assert(view.blocked);tick(38500);
  assert.equal(view.stateNow,'stalled');
  for(let i=0;i<10000;i++)tick(38501+i);
  assert.deepEqual(requests,[2]);
  view.paint(2,50100);assert(view.blocked);
  view.paint(3,50200);assert(!view.blocked);
  assert.deepEqual(states,['offline','settling','refreshing','stalled','ready']);
  view.reply(2,false);assert.equal(view.stateNow,'ready');
});
run('quiet-boundary',({view,tick,requests})=>{
  view.offline();view.online(1110);tick(3199);assert(!requests.length);
  tick(3200);assert.deepEqual(requests,[2]);
});
run('buffered-frame',({view,tick,requests})=>{
  view.offline();view.paint(3,1030);assert(view.blocked);
  view.paint(3,12000);tick(12001,3);assert(view.blocked);
  assert(!view.timed);assert(!view.manual(3));
  view.online(15100);assert(view.blocked);view.paint(4,15150);tick(15800,4);
  assert(!requests.length);assert(!view.blocked);
});
run('lan-without-internet',({view,tick,requests})=>{
  view.offline();view.paint(3,1100);view.paint(4,2099);assert(view.blocked);
  view.paint(5,2100);assert(!view.blocked);assert.equal(view.stateNow,'ready');
  view.online(2200);tick(80000,5);assert.deepEqual(requests,[]);
  view.offline();view.paint(6,90000);assert(view.blocked);
});
run('manual-no-reply',({view,tick,requests})=>{
  assert(view.manual(2,3500));assert(view.timed);
  assert(view.blocked,'Do not type into an image that the user reported as stale');
  tick(11499);assert.equal(view.stateNow,'refreshing');
  tick(11500);assert.equal(view.stateNow,'stalled');assert(!view.timed);
  assert(view.blocked);
  assert(!view.manual(2,11900));assert.deepEqual(requests,[2]);
  view.paint(3,12000);assert.equal(view.stateNow,'ready');assert(!view.blocked);
});
run('manual-refused',({view,tick})=>{
  assert(view.manual(2,3500));view.reply(2,false);
  assert.equal(view.stateNow,'stalled');assert(view.blocked);assert(!view.timed);
  view.paint(2,4400);assert(view.blocked);
  view.paint(3,4600);assert(!view.blocked);
  view.reply(2,false);tick(50000,3);
  assert.equal(view.stateNow,'ready');assert(!view.blocked);
});
run('transport-stalled',({view,tick})=>{
  view.transport(1130);tick(3200);assert(!view.blocked);
  tick(11200);assert.equal(view.stateNow,'stalled');assert(view.blocked);
  view.paint(3,11300);assert(!view.blocked);
});
run('transport-refused',({view,tick})=>{
  view.transport(1120);tick(3200);view.reply(2,false);
  assert.equal(view.stateNow,'stalled');assert(view.blocked);
  view.paint(3,3300);assert(!view.blocked);
});
run('closed',({view,tick,requests})=>{
  view.offline();view.online(5200);view.dispose();
  tick(6200);view.online(6201);view.paint(3,6400);
  assert.deepEqual(requests,[]);assert(!view.manual(3));
});
run('hidden-expired',({view,tick,requests})=>{
  view.offline();view.online(1010);tick(3201,2,false);tick(11201,2,false);tick(11210);
  assert.deepEqual(requests,[]);assert.equal(view.stateNow,'stalled');
  assert(view.manual(2,11300));assert.deepEqual(requests,[2]);
  tick(19299);assert.equal(view.stateNow,'refreshing');
  tick(19300);assert.equal(view.stateNow,'stalled');assert(!view.timed);
});
run('transport-advisory',({view,tick,requests})=>{
  view.transport(1200);view.transport(1250);tick(3200);
  assert(!view.blocked);assert.deepEqual(requests,[2]);
  view.paint(3,4000);view.transport(9000);tick(11500,3);assert.deepEqual(requests,[2]);
  assert(view.manual(3));assert.deepEqual(requests,[2,3]);
});
run('manual-first',({view,tick,requests})=>{
  assert(!view.manual(1));assert(!view.manual(3));assert(view.manual(2));
  view.offline();view.online(5200);tick(5701);assert.deepEqual(requests,[2]);
});
run('negative-reply',({view,tick})=>{
  view.offline();view.online(2100);tick(3800);
  view.reply(2,false);assert.equal(view.stateNow,'stalled');assert(!view.timed);
});
run('request-rejected',({reject,view,tick,requests})=>{
  reject();view.offline();view.online(1200);tick(4500);tick(4501);tick(11201);
  assert.equal(view.stateNow,'stalled');assert.deepEqual(requests,[2]);
});
run('second-outage',({view,tick,requests})=>{
  view.offline();view.online(1020);tick(3400);view.paint(4,3700);
  view.offline();view.online(5000);tick(6300,4);
  assert.deepEqual(requests,[2]);assert(view.manual(4));assert.deepEqual(requests,[2,4]);
});
console.log('watchCases='+JSON.stringify(tally));
