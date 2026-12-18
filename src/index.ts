import Resolver from '@forge/resolver'
import {randomUUID} from 'node:crypto'
import type {API,Reply} from './shared/contracts'
const resolver=new Resolver()
const names:Record<keyof API,true>={status:true,setupDemo:true,investigate:true,explain:true,simulate:true,previewAction:true,createAction:true,commitEvidence:true,history:true}
// Intentionally fail closed while adapters and authorization are pending.
for(const name of Object.keys(names)){
 resolver.define(name,():Reply<never>=>({ok:false,code:'NOT_READY',requestId:randomUUID(),warnings:[],recovery:'Phase 4 preview. Live resolvers are not configured.'}))
}
export const handler=resolver.getDefinitions()
