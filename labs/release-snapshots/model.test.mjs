import assert from 'node:assert/strict';
import {evaluate,snapshots} from './model.mjs';
import {openings,painter} from './valve.mjs';
// Oracle: design contract — load failure retains the last success, never the desired pointer.
for (const previous of ['r0','r1','r2']) for (const desired of ['r0','r1','r2']) for (const success of [true,false]) {
  const result=evaluate({previous,desired,success,target:0,prediction:0});
  assert.equal(result.loaded,success?desired:previous);
  assert.equal(result.a+result.b,100);
}
const rollback=evaluate({previous:'r2',desired:'r1',success:true,target:0,prediction:0});
assert.equal(rollback.b,50);assert.equal(rollback.goalMet,false);assert.equal(rollback.predictionMet,false);
assert.equal(evaluate({previous:'r2',desired:'r0',success:true,target:0,prediction:0}).goalMet,true);
assert.equal(evaluate({previous:'r0',desired:'r1',success:true,target:50,prediction:50}).goalMet,true);
assert.equal(evaluate({previous:'r1',desired:'r2',success:false,target:100,prediction:50}).b,50);
assert.throws(()=>evaluate({previous:'bad',desired:'r1',success:true,target:0,prediction:0}),TypeError);
assert.throws(()=>evaluate({previous:'r0',desired:'r1',success:'no',target:0,prediction:0}),TypeError);
const same=evaluate({previous:'r1',desired:'r1',success:false,target:50,prediction:50});
assert.equal(same.retained,true);assert.equal(same.goalMet,true);
// 画面和模型一致：两根出水管露出的宽度之比就是 A、B 的比例，没有分到的那边不出水。
const machine=painter({origin:[0,0],scale:1,azimuth:90,elevation:25}).machine;
const streaks=pose=>machine(pose,snapshots).match(/class="streak"/g).length;
for (const previous of ['r0','r1','r2']) for (const desired of ['r0','r1','r2']) for (const success of [true,false]) {
  const {a,b,loaded}=evaluate({previous,desired,success,target:0,prediction:0});
  const [wideA,wideB]=Object.values(openings(snapshots[loaded])).map(([left,right])=>right-left);
  assert.ok(Math.abs(wideA/(wideA+wideB)*100-a)<1e-9);
  assert.ok(Math.abs(wideB/(wideA+wideB)*100-b)<1e-9);
  assert.equal(streaks({desired:snapshots[desired],loaded:snapshots[loaded],pin:success?0:1}),6);
}
// 只动拨杆不动滑板时，水不变。
const waterOf=desired=>machine({desired,loaded:50,pin:1},snapshots).match(/<g class="water">.*?<\/g>/g).join('');
assert.equal(waterOf(0),waterOf(100));
console.log('All model assertions passed, including same-version load failure');
