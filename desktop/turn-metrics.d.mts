export type Meter={v:1,requests:number,reports:number,tokens:number,cacheReports:number,cacheInput:number,cacheRead:number,latest:null|{at:number,ms:number,output:number}}
export function requestMeter(clock?:()=>number,epoch?:()=>number):{view:()=>Meter,begin:()=>(usage:unknown)=>boolean}
export function safeMeter(value:unknown):Meter|null
