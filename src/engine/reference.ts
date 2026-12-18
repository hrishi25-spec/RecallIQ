// Bounded fixture oracle. Candidates remain inactive until explicitly supplied.
import type {Dataset,Lot,State,Location,Counts,Span} from '../shared/contracts.ts'
export const empty=():Counts=>Object.fromEntries(['C','U','X'].map(k=>[k,{shipped:0,warehouse:0,unknown:0}])) as Counts
export function evaluate(d:Dataset,q:Lot,candidateId?:string){
 const choice=d.candidates.find(r=>r.id===candidateId)
 const lot=q.lotId.trim()
 if(!lot||d.version!==q.datasetVersion||candidateId!==undefined&&!choice)throw Error('INVALID_INPUT')
 const match=(r:Lot|Dataset['records'][number])=>r.partId===q.partId&&r.supplierId===q.supplierId&&r.lotId===lot
 if(!d.records.some(match))throw Error('UNKNOWN_LOT')
 const counts=empty(), units:Record<string,{state:State;location:Location;batchId:string}>={}
 if(!Number.isSafeInteger(d.expected)||d.expected<1||d.expected>2400)throw Error('INCOMPLETE_SCOPE')
 for(const b of d.register){
  if(!Number.isSafeInteger(b.first)||!Number.isSafeInteger(b.last)||b.first<1||b.last>d.expected||b.first>b.last||!b.requiredPositions.length||b.partId!==q.partId)throw Error('INCOMPLETE_SCOPE')
  for(let n=b.first;n<=b.last;n++){
   const id='U'+String(n).padStart(4,'0'), covers=(r:Span)=>r.first<=n&&n<=r.last
   if(units[id])throw Error('INCOMPLETE_SCOPE')
   const replace=choice&&covers(choice)&&choice.assemblyId===b.assemblyId
   const rows=d.records.filter(r=>r.assemblyId===b.assemblyId&&covers(r)&&r.partId===b.partId&&(!replace||r.id!==choice?.supersedesId))
   if(replace&&choice)rows.push(choice)
   const valid=rows.filter(r=>r.verification==='verified'&&d.sources.some(s=>s.id===r.id&&s.kind==='physical'&&s.lotId===r.lotId&&s.status==='verified'))
   const complete=b.requiredPositions.every(p=>{
    const v=valid.filter(r=>r.position===p)
    return new Set(v.map(r=>JSON.stringify([r.supplierId,r.lotId]))).size===1&&rows.filter(r=>r.position===p).every(r=>v.includes(r))
   })
   const state:State=valid.some(match)?'C':complete?'X':'U'
   const moves=d.events.filter(covers)
   const location:Location=new Set(moves.map(m=>[m.state,m.destinationId].join('|'))).size===1?moves[0].state:'unknown'
   counts[state][location]++
   units[id]={state,location,batchId:b.batchId}
  }
 }
 if(Object.keys(units).length!==d.expected)throw Error('INCOMPLETE_SCOPE')
 return {counts,units}
}
