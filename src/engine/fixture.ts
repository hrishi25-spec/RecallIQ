import type {Dataset,Source} from '../shared/contracts.ts'
export function fixture():Dataset {
 const partId='BC-BOLT', supplierId='S1', position='bolt', day='2026-12-17'
 const d:Dataset={version:'v1',expected:2400,register:[],events:[],records:[],candidates:[],sources:[]}
 for(const [i,first,last,shipped,lotId] of [[2,1,840,520,'4471'],[3,841,1000,60,'4471'],[4,1001,2400,900,'4472']] as const){
  const assemblyId='A-10'+i
  d.register.push({first,last,assemblyId,batchId:'B-20'+(i-1),plant:'P1',partId,builtAt:day+'T09:00:00Z',requiredPositions:[position]})
  d.records.push({first,last,id:'PR-10'+i,assemblyId,partId,supplierId,position,lotId,verification:i===3?'provisional':'verified'})
  d.events.push({first,last:first+shipped-1,eventId:'SH-30'+(i-1),observedAt:day+'T11:00:00Z',state:'shipped',destinationId:'Dealer '+'ABC'[i-2]},
   {first:first+shipped,last,eventId:'LOC-'+i,observedAt:day+'T11:00:00Z',state:'warehouse',destinationId:'WH-02'})
 }
 for(const [suffix,lotId] of [['A','4471'],['B','4472']]){
  d.candidates.push({...d.records[1],id:'REC-103-'+suffix,lotId,verification:'verified',supersedesId:'PR-103'})
 }
 function source(id:string,kind:Source['kind'],claim:string):Source {
  return {id,kind,claim,partId,sourceId:id,mode:'fixture',version:'1',status:'recorded'}
 }
 d.sources.push({...source('DEF-01','defect','Rejected brake-caliper bolts'),lotId:'4471'},source('SOP-01','sop','Inspection procedure for brake-caliper bolts'),
 {...source('NEG-01','sop','Different part'),partId:'BC-BOLT-2'})
 for(const [id,kind,by,date] of [['DEV-042','deviation','QA-01','15'],['CO-017','change','ENG-02','16']] as const){
  d.sources.push({...source(id,kind,'A-103 permits lot 4472. Installation unverified.'),lotId:'4472',status:'approved',approval:{by,at:'2026-12-'+date+'T10:00:00Z'},effective:[day+'T00:00:00Z',day+'T23:59:59Z']})
 }
 for(const row of [...d.records,...d.candidates])d.sources.push({...source(row.id,'physical',row.assemblyId+' consumption'),lotId:row.lotId,status:row.verification})
 return d
}
