export type ContextRejection={kind:'context-length';maxInput:number|null;maxContext:number|null}
export function parseContextRejection(status:unknown,body:unknown):ContextRejection|null
export function validContextReceipt(receipt:unknown):receipt is ContextRejection
export function narrowContextPolicy(policy:{limit:number;input:number;output:number;source:string},receipt:ContextRejection):{limit:number;input:number;output:number;exact:boolean}|null