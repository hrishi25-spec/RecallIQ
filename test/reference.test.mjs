import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {evaluate} from '../src/engine/reference.ts'
const q={supplierId:'S1',partId:'BC-BOLT',lotId:'4471',datasetVersion:'v1'}
const run=(d=fixture(),id)=>evaluate(d,q,id)
for(const [lotId,id,expected] of [['4471',undefined,[520,320,60,100,900,500]],['4472',undefined,[900,500,60,100,520,320]],['4471','REC-103-A',[580,420,0,0,900,500]],['4471','REC-103-B',[520,320,0,0,960,600]]]){
 test(lotId+' '+(id??'base'),()=>{
 const {counts,units}=evaluate(fixture(),{...q,lotId},id)
 assert.deepEqual(Object.values(counts).flatMap(c=>[c.shipped,c.warehouse]),expected)
 assert.equal(Object.keys(units).length,2400)
 })
}
test('preview scope diff and purity',()=>{
 const d=fixture(),before=structuredClone(d), a=run(d).units,b=run(d,'REC-103-B').units
 assert.deepEqual(Object.keys(a).filter(k=>a[k].state!==b[k].state),Array.from({length:160},(_,i)=>'U'+String(841+i).padStart(4,'0')))
 assert.deepEqual(d,before)
})
test('missing provenance',()=>{const d=fixture();d.records.pop();assert.equal(run(d).counts.U.shipped,960)})
test('duplicate physical path',()=>{const d=fixture();d.records.push(d.records[0]);assert.deepEqual(run(d),run())})
test('conflicting location',()=>{const d=fixture();d.events.push({...d.events[0],last:1,state:'warehouse'});assert.equal(run(d).counts.C.unknown,1)})
test('duplicate unit',()=>{const d=fixture();d.register.push(d.register[0]);assert.throws(()=>run(d),/INCOMPLETE_SCOPE/)})
test('leading zero distinct',()=>assert.throws(()=>evaluate(fixture(),{...q,lotId:'04471'}),/UNKNOWN_LOT/))
test('approval alone',()=>{const d=fixture();d.sources.find(s=>s.id==='DEV-042').claim='Installed';assert.deepEqual(run(d),run())})
test('register gap',()=>{const d=fixture();d.register.pop();assert.throws(()=>run(d),/INCOMPLETE_SCOPE/)})
