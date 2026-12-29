// Native SDK buffer is relative to its *input* limit, not total model space.
export function contextThreshold(input){
  const buffer=Math.min(Math.floor(input/2),Math.max(128,Math.ceil(input*(input>=131072?0.10:0.15))))
  const trigger=input-buffer
  return {buffer,trigger,keep:Math.max(1,Math.min(15000,Math.floor(trigger*.25)))}
}
