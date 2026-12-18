import {fixture} from '../src/engine/fixture.ts'
import {evaluate} from '../src/engine/reference.ts'
import {writeFileSync} from 'node:fs'
const d=fixture(),lot={supplierId:'S1',partId:'BC-BOLT',lotId:'4471',datasetVersion:'v1'}
const out=(n,v)=>writeFileSync('examples/'+n+'.json',JSON.stringify(v,null,2)+'\n')
out('dataset',d)
const {counts,units}=evaluate(d,lot)
const ref={investigationId:'demo-1',revision:1}
const batches=d.register.map(b=>{
 const c=structuredClone(counts), destinations=[]
 for(const r of Object.values(c))for(const k in r)r[k]=0
 for(const [id,u] of Object.entries(units))if(u.batchId===b.batchId){
 c[u.state][u.location]++
 const e=d.events.find(r=>r.first<=Number(id.slice(1))&&Number(id.slice(1))<=r.last)
 let dest=destinations.find(v=>v.id===e.eventId)
 if(!dest){dest={id:e.eventId,destinationId:e.destinationId,state:u.state,location:u.location,units:0};destinations.push(dest)}
 dest.units++
 }
 return {batchId:b.batchId,counts:c,destinations}
})
const success=data=>({requestId:'fixture-only',warnings:['Synthetic fixture. No connected services.'],ok:true,data})
out('investigate',success({...ref,lot,parent:null,ruleVersion:'v1',at:'2026-12-18T04:30:00Z',reviewerId:null,reason:'Baseline',sourceVersions:Object.fromEntries(d.sources.filter(s=>s.partId===lot.partId&&!d.candidates.some(v=>v.id===s.id)).map(s=>[s.id,s.version])),counts,batches,gaps:[{gapId:'EC-001',batchId:'B-202',question:'Which bolt lot was installed?',team:'Manufacturing engineering',required:'Verified consumption record',impact:160,shipped:60,options:d.candidates.map(r=>r.id)}]}))
for(const r of d.candidates){
 const next=evaluate(d,lot,r.id)
 out('simulate-'+r.id,success({before:counts,after:next.counts,simulation:true,changedIds:Object.keys(units).filter(k=>units[k].state!==next.units[k].state)}))
}
