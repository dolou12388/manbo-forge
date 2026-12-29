export const MODEL_REQUEST_TIMEOUT_MS:120000;
export const MODEL_TIMEOUT_RETRIES:5;
export const INTERACTIVE_TURN_MS:900000;
export const STANDARD_TURN_MS:600000;
export function requestModel(request:Request,send:(r:Request)=>Promise<Response>,options?:{retry?:boolean;stopSignal?:AbortSignal;onAttempt?:(attempt:number)=>void;onRetry?:(count:number)=>void;timeoutSignal?:(ms:number)=>AbortSignal}):Promise<Response>;
