export const managedTerminalMaximum:1800;
export interface TerminalTurnDeadline {
  hold(id:number,seconds:number):boolean;
  release(id:number):boolean;
  close():void;
  remaining():number;
}
export function terminalTurnDeadline(baseMs:number,expire:()=>void,now?:()=>number):TerminalTurnDeadline;
