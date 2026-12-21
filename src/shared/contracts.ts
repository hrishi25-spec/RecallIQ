export type State='C'|'U'|'X'
export type Location='shipped'|'warehouse'|'unknown'
export type Lot={supplierId:string;partId:string;lotId:string;datasetVersion:string}
export type Ref={investigationId:string;revision:number}
export type Span={first:number;last:number}
export type Source={id:string;kind:'defect'|'sop'|'deviation'|'change'|'physical';mode:'fixture'|'live';sourceId:string;version:string;partId:string;lotId?:string;claim:string;status:string;url?:string;approval?:{by:string;at:string};effective?:[string,string]}
export type Register=Span & {batchId:string;assemblyId:string;plant:string;partId:string;builtAt:string;requiredPositions:string[]}
export type Movement=Span & {eventId:string;observedAt:string;state:Location;destinationId:string}
export type RecordRow=Span & {id:string;assemblyId:string;supplierId:string;partId:string;lotId:string;position:string;verification:'verified'|'provisional';supersedesId?:string}
export type Dataset={version:string;expected:number;register:Register[];events:Movement[];records:RecordRow[];candidates:RecordRow[];sources:Source[]}
export type Counts=Record<State,Record<Location,number>>
export type Gap={gapId:string;batchId:string;question:string;team:string;required:string;impact:number|null;shipped:number|null;options:string[]}
export type Batch={batchId:string;counts:Counts;destinations:{id:string;destinationId:string;state:State;location:Location;units:number}[]}
export type Snapshot=Ref & {lot:Lot;parent:number|null;ruleVersion:string;at:string;reviewerId:string|null;reason:string;sourceVersions:Record<string,string>;counts:Counts;batches:Batch[];gaps:Gap[]}
export type Diff={before:Counts;after:Counts;changedIds:string[]}
export type Edge={from:string;to:string;sourceId:string;disputed:boolean}
export type Action={ref:Ref;subject:{kind:'batch'|'gap';id:string};type:'evidence'|'containment';projectKey:string}
export type Config={projectKey:string;issueTypeId:string;defectKey:string;pageRefs:Partial<Record<'sop'|'deviation'|'change',string>>;datasetVersion:string}
export type Status={ready:boolean;reviewer:boolean;reviewerCheck?:'verified'|'denied'|'unavailable'|'legacy'|'disabled';canCreate:boolean;jira:'live'|'unavailable';confluence:'live'|'partial'|'unavailable';datasetVersion:string}
export type API={
 status:[null,Status]
 setupDemo:[Config,Status]
 investigate:[Lot,Snapshot]
 explain:[{ref:Ref;batchId:string},{edges:Edge[];sources:Source[];reasons:string[];candidates:RecordRow[]}]
 simulate:[{ref:Ref;gapId:string;outcomeId:string},Diff & {simulation:true}]
 previewAction:[Action,{summary:string;body:string;previewId:string}]
 createAction:[Action & {previewId:string;confirmed:true},{status:'created'|'existing';issueKey:string;url:string}|{status:'pending'|'unknown';correlationId:string}]
 commitEvidence:[{investigationId:string;expectedRevision:number;recordId:string;reason:string;confirmed:true},{snapshot:Snapshot;diff:Diff}]
 history:[{investigationId:string;revision?:number},{revisions:Snapshot[]}]
}
export type Failure='INVALID_INPUT'|'UNKNOWN_LOT'|'AMBIGUOUS'|'INCOMPLETE_SCOPE'|'FORBIDDEN'|'STALE_REVISION'|'SOURCE_UNAVAILABLE'|'WRITE_UNKNOWN'|'NOT_READY'|'INTERNAL'
export type Reply<T>={requestId:string;warnings:string[]} & ({ok:true;data:T}|{ok:false;code:Failure;recovery:string;choices?:Lot[]})
export type Call=<K extends keyof API>(name:K,input:API[K][0])=>Promise<Reply<API[K][1]>>
