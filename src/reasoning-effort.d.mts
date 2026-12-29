export const REASONING_EFFORTS:readonly ['none','minimal','low','medium','high','xhigh']
export type ReasoningEffort=(typeof REASONING_EFFORTS)[number]
export function isReasoningEffort(value:unknown):value is ReasoningEffort
export function applyWireReasoningEffort(body:Record<string,unknown>,kind:'primary'|'compaction',selected:ReasoningEffort|undefined):boolean
