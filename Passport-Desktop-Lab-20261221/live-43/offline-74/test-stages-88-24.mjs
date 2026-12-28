// Only fixed, bounded event names may be kept, never arbitrary helper messages.
import assert from 'node:assert/strict';
import {TrialHistory} from './app/history.ts';
const h=new TrialHistory(true);
for(const name of ['prompt','submitted','accepted','shared','cancelled','rejected','stopped']){
  h.line('sessionStage '+name,'worker');
  h.line('sessionStage '+name+' extra','helper');
  h.line('sessionStage '+name,'helper');
}
h.line('sessionStage unknown','helper');
assert.deepEqual(h.sessionStages,['prompt','submitted','accepted','shared','cancelled','rejected','stopped']);
for(let i=0;i<18;i++)h.line('sessionStage stopped','helper');
assert.equal(h.sessionStages.length,8);
console.log('stages=7 ignored=15 bounded='+h.sessionStages.length);
