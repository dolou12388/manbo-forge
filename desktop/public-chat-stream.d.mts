import type {PublicText} from './answer-presentation.mjs'
export function observePublicChat(response:Response,hooks:{onUsage:(u:unknown)=>void,onPart:((v:PublicText & {publicSummary?:true})=>void)|null,onThinking?:(()=>void)|null,allowSummary?:boolean}):Response
