export interface ContinuationLedger{record(items:any[],calls:any[],model:string):void;include(input:any[],model:string):any[]}
export function continuationLedger(model:string):ContinuationLedger
