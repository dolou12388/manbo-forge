export const managedTerminalMaximum:1800;
export const managedTerminalPrepareMs:90000;
export const managedTerminalLaunchMs:30000;
export const managedTerminalStopMs:15000;
export const managedTerminalDrainMs:2000;
export const managedTerminalLifecycleOverheadMs:number;
export interface TerminalTurnDeadline {
  hold(id:number,seconds:number):boolean;
  release(id:number):boolean;
  close():void;
  remaining():number;
}
export function terminalTurnDeadline(baseMs:number,expire:()=>void,now?:()=>number):TerminalTurnDeadline;
