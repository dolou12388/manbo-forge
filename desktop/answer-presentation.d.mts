export type PublicText={text:string,thinking:string}
export function answerStream():{take(text?:string,end?:boolean):PublicText}
export function splitVisibleAnswer(text:unknown,complete?:boolean):PublicText
export const reasoningLimit:number
