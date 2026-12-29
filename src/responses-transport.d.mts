import type {ContinuationLedger} from './responses-continuation.mjs'
export function prepareResponses(request:Request,model:string,transport?:(request:Request)=>Promise<Response>,maxResponseBytes?:number,ledger?:ContinuationLedger,onFailure?:(why:string)=>void):Promise<()=>Promise<Response>>
export function sendResponses(request:Request,model:string,transport?:(request:Request)=>Promise<Response>,maxResponseBytes?:number):Promise<Response>
export function toResponses(body:unknown,model:string):Record<string,unknown>
