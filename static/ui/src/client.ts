import {invoke} from '@forge/bridge'
import type {Call,API,Reply} from '../../../src/shared/contracts'
export const call:Call=async <K extends keyof API>(name:K,input:API[K][0])=>{
 const response=await invoke<Reply<API[K][1]>>(name,input??{})
 return 'body' in response ? response.body : response
}
