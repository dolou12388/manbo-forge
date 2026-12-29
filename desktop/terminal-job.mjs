/** Windows-native Job Object containment for a single approved PowerShell command.
 * The helper owns (but is not itself a member of) a noninheritable job. It
 * creates the actual command suspended, assigns it before any user code can
 * run, and never allows breakaway. Job close kills the contained process tree.
 * This is lifecycle containment, NOT a security sandbox. A command can ask
 * external brokers/services to do work; that is outside this process tree.
 * The command's stdout and stderr share one output pipe. Only the helper's
 * stderr carries lifecycle records; command output cannot masquerade as them.
 */
import {managedTerminalMaximum,managedTerminalPrepareMs,managedTerminalLaunchMs,managedTerminalStopMs,managedTerminalDrainMs} from './terminal-turn-deadline.mjs'
import path from 'node:path'
import {spawn} from 'node:child_process'

const helper=String.raw`
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
try {
 Add-Type -Language CSharp -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.IO;
using System.Text;
public static class ManboTerminalJob {
 [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
  public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
  public uint LimitFlags;
  public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
  public uint ActiveProcessLimit;
  public UIntPtr Affinity;
  public uint PriorityClass, SchedulingClass;
 }
 [StructLayout(LayoutKind.Sequential)] struct IoCounters {public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount,WriteTransferCount,OtherTransferCount;}
 [StructLayout(LayoutKind.Sequential)] struct ExtendedLimits {
  public BasicLimits BasicLimitInformation;
  public IoCounters IoInfo;
  public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
 }
 [StructLayout(LayoutKind.Sequential)] struct Accounting {
  public long TotalUserTime,TotalKernelTime,ThisPeriodTotalUserTime,ThisPeriodTotalKernelTime;
  public uint TotalPageFaultCount,TotalProcesses,ActiveProcesses,TotalTerminatedProcesses;
 }
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct Startup {
  public uint cb; public string reserved,desktop,title;
  public uint x,y,xSize,ySize,xCount,yCount,fill,flags;
  public ushort show,reserved2Size;
  public IntPtr reserved2,input,output,error;
 }
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct StartupEx {public Startup info;public IntPtr attributes;}
 [StructLayout(LayoutKind.Sequential)] struct ProcessInfo {public IntPtr process,thread; public uint pid,tid;}
 [StructLayout(LayoutKind.Sequential)] struct Security {public uint size;public IntPtr descriptor;public int inherit;}
 [DllImport("kernel32",SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr sec,string name);
 [DllImport("kernel32",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int type,ref ExtendedLimits data,int len);
 [DllImport("kernel32",SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job,int type,out Accounting data,int len,IntPtr returned);
 [DllImport("kernel32",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr proc);
 [DllImport("kernel32",SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,uint code);
 [DllImport("kernel32",SetLastError=true)] static extern bool TerminateProcess(IntPtr proc,uint code);
 [DllImport("kernel32",SetLastError=true)] static extern bool CloseHandle(IntPtr h);
 [DllImport("kernel32",SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
 [DllImport("kernel32",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr h,uint time);
 [DllImport("kernel32",SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr h,out uint code);
 [DllImport("kernel32")] static extern IntPtr GetCurrentProcess();
 [DllImport("kernel32")] static extern IntPtr GetStdHandle(int type);
 [DllImport("kernel32",SetLastError=true)] static extern bool SetHandleInformation(IntPtr h,uint mask,uint flags);
 [DllImport("kernel32",SetLastError=true)] static extern bool DuplicateHandle(IntPtr src,IntPtr h,IntPtr dest,out IntPtr copy,uint access,bool inherit,uint opt);
 [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateFile(string name,uint access,uint share,ref Security sec,uint mode,uint flags,IntPtr template);
 [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string app,StringBuilder line,IntPtr psec,IntPtr tsec,bool inherit,uint flags,IntPtr env,string dir,ref StartupEx startup,out ProcessInfo pi);
 [DllImport("kernel32",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref UIntPtr size);
 [DllImport("kernel32",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,UIntPtr attr,IntPtr value,UIntPtr size,IntPtr previous,IntPtr returned);
 [DllImport("kernel32")] static extern void DeleteProcThreadAttributeList(IntPtr list);
 static volatile bool parentGone;
 static void Record(string x) {Console.Error.WriteLine("MANBO_JOB "+x);Console.Error.Flush();}
 static void Require(bool ok) {if(!ok) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());}
 static bool Valid(IntPtr h) {return h!=IntPtr.Zero&&h!=new IntPtr(-1);}
 static void Close(IntPtr h) {if(Valid(h))CloseHandle(h);}
 public static void Run(string executable,int seconds) {
  IntPtr job=IntPtr.Zero,output=IntPtr.Zero,input=IntPtr.Zero;
  ProcessInfo p=new ProcessInfo();
  bool assigned=false,launched=false,verified=false,attributesReady=false;
  IntPtr attributes=IntPtr.Zero,jobValue=IntPtr.Zero,handlesValue=IntPtr.Zero;
  try {
   // Add-Type finished, this native helper is ready to receive its single
   // approved command. No command output can ever reach this control pipe.
   Record("READY");
   string payload=Console.ReadLine();
   if(String.IsNullOrEmpty(payload)) {Record("NOT_STARTED"); return;}
   Thread watch=new Thread(delegate() {try {while(Console.Read()!=-1){} } catch {} parentGone=true;});
   watch.IsBackground=true;watch.Start();
   job=CreateJobObject(IntPtr.Zero,null);Require(Valid(job));
   ExtendedLimits limits=new ExtendedLimits();limits.BasicLimitInformation.LimitFlags=0x2000; // KILL_ON_JOB_CLOSE, no BREAKAWAY flags
   Require(SetInformationJobObject(job,9,ref limits,Marshal.SizeOf(typeof(ExtendedLimits))));
   // Child sees only a NUL input and an output pipe. The parent's private
   // lifecycle/control streams must not be inherited by the command.
   IntPtr me=GetCurrentProcess(), stdOut=GetStdHandle(-11);
   Require(DuplicateHandle(me,stdOut,me,out output,0,true,2));
   foreach(int stream in new int[]{-10,-11,-12}) {IntPtr h=GetStdHandle(stream);if(Valid(h))Require(SetHandleInformation(h,1,0));}
   Security security=new Security();security.size=(uint)Marshal.SizeOf(typeof(Security));security.inherit=1;
   input=CreateFile("NUL",0x80000000,3,ref security,3,0,IntPtr.Zero);Require(Valid(input));
   StartupEx start=new StartupEx();
   start.info.cb=(uint)Marshal.SizeOf(typeof(StartupEx));start.info.flags=0x100;start.info.input=input;start.info.output=output;start.info.error=output;
   // Atomically attach at process creation, rather than leaving a suspended
   // but unowned child if the helper crashes between Create and Assign.
   UIntPtr attrSize=UIntPtr.Zero;
   InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref attrSize);
   if(attrSize==UIntPtr.Zero)throw new InvalidOperationException();
   attributes=Marshal.AllocHGlobal(checked((int)attrSize.ToUInt64()));
   Require(InitializeProcThreadAttributeList(attributes,2,0,ref attrSize));attributesReady=true;
   jobValue=Marshal.AllocHGlobal(IntPtr.Size);Marshal.WriteIntPtr(jobValue,job);
   handlesValue=Marshal.AllocHGlobal(2*IntPtr.Size);Marshal.WriteIntPtr(handlesValue,input);Marshal.WriteIntPtr(handlesValue,IntPtr.Size,output);
   Require(UpdateProcThreadAttribute(attributes,0,new UIntPtr(0x2000D),jobValue,new UIntPtr((uint)IntPtr.Size),IntPtr.Zero,IntPtr.Zero)); // JOB_LIST
   Require(UpdateProcThreadAttribute(attributes,0,new UIntPtr(0x20002),handlesValue,new UIntPtr((uint)(2*IntPtr.Size)),IntPtr.Zero,IntPtr.Zero)); // HANDLE_LIST
   start.attributes=attributes;
   if(parentGone) {Record("NOT_STARTED");return;}
   StringBuilder line=new StringBuilder("\""+executable+"\" -NoLogo -NoProfile -NonInteractive -EncodedCommand "+payload);
   Require(CreateProcess(executable,line,IntPtr.Zero,IntPtr.Zero,true,0x08080004,IntPtr.Zero,null,ref start,out p));assigned=true; // NO_WINDOW, EXTENDED_STARTUPINFO_PRESENT, SUSPENDED
   Close(input);input=IntPtr.Zero;Close(output);output=IntPtr.Zero;

   // Charge runtime from the physical resume boundary, not after the
   // notification flush. Never mark STOP without actually terminating.
   Stopwatch clock=Stopwatch.StartNew();
   string reason="";
   if(parentGone) {reason="STOP";Require(TerminateJobObject(job,1));}
   else {Require(ResumeThread(p.thread)!=UInt32.MaxValue);launched=true;Record("STARTED "+p.pid);}
   while(true) {
    if(reason==""&&(parentGone||clock.Elapsed.TotalSeconds>=seconds)) {
     reason=parentGone?"STOP":"TIMEOUT";
     Require(TerminateJobObject(job,1));
    }
    Accounting accounting;Require(QueryInformationJobObject(job,1,out accounting,Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero));
    if(accounting.ActiveProcesses==0) {verified=true;break;}
    Thread.Sleep(40);
   }
   uint exitCode;Require(GetExitCodeProcess(p.process,out exitCode));
   if(!launched)Record("NOT_STARTED");
   else Record("SETTLED "+reason.Replace(" ","")+" "+unchecked((int)exitCode));
  } catch {
   // Never resume an unassigned child. Close the job as a second containment
   // guarantee; only a verified empty job permits release of the global lease.
   if(assigned&&!verified) {
    try {
     Require(TerminateJobObject(job,1));
     Stopwatch clock=Stopwatch.StartNew();
     while(clock.ElapsedMilliseconds<5000) {
      Accounting a;Require(QueryInformationJobObject(job,1,out a,Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero));
      if(a.ActiveProcesses==0){verified=true;break;}
      Thread.Sleep(40);
     }
    } catch {}
   } else if(!assigned&&Valid(p.process)) {
    try {Require(TerminateProcess(p.process,1));WaitForSingleObject(p.process,5000);} catch {}
   }
   Record(launched?(verified?"ERROR_SETTLED":"ERROR_UNKNOWN"):assigned&&!verified?"ERROR_UNKNOWN":"NOT_STARTED");
  } finally {Close(p.thread);Close(p.process);Close(input);Close(output);Close(job);if(attributesReady)DeleteProcThreadAttributeList(attributes);if(attributes!=IntPtr.Zero)Marshal.FreeHGlobal(attributes);if(jobValue!=IntPtr.Zero)Marshal.FreeHGlobal(jobValue);if(handlesValue!=IntPtr.Zero)Marshal.FreeHGlobal(handlesValue);}
 }
}
"@
 [ManboTerminalJob]::Run((Join-Path $PSHOME 'powershell.exe'),[int]$args[0])
} catch { [Console]::Error.WriteLine('MANBO_JOB NOT_STARTED') }
`

const limit=16000
/** Streaming filter: discard entire ANSI control sequences (including OSC
 * hyperlink/title payloads), even when split across output chunks. Do not
 * strip only ESC/BEL: doing so would expose hidden OSC target content.
 */
export function terminalControlFilter(){
  let state='text',stringType=''
  return text=>{
    let out=''
    for(const c of text){
      const code=c.codePointAt(0)
      if(state==='string'||state==='string-esc'){
        if(code===0x9c||(code===7&&stringType==='osc')||(state==='string-esc'&&c==='\\')){state='text';continue}
        state=code===27?'string-esc':'string';continue
      }
      if(state==='csi'){if(code>=0x40&&code<=0x7e)state='text';else if(code===27)state='esc';continue}
      if(state==='esc'){
        if(c==='['){state='csi';continue}
        if(']PX^_'.includes(c)){stringType=c===']'?'osc':'other';state='string';continue}
        if(code>=0x20&&code<=0x2f){state='esc-intermediate';continue}
        state=code===27?'esc':'text';continue
      }
      if(state==='esc-intermediate'){if(code>=0x30&&code<=0x7e)state='text';else if(code===27)state='esc';continue}
      if(code===27){state='esc';continue}
      if(code===0x9b){state='csi';continue}
      if([0x90,0x98,0x9d,0x9e,0x9f].includes(code)){stringType=code===0x9d?'osc':'other';state='string';continue}
      if((code<32&&code!==9&&code!==10&&code!==13)||(code>=0x7f&&code<=0x9f)||(code>=0x202a&&code<=0x202e)||(code>=0x2066&&code<=0x2069))continue
      out+=c
    }
    return out
  }
}
export function runContainedTerminal(cwd,command,seconds,signal,{onOutput,onLaunched,beforeSubmit,env}={}){
  // Keep the encoded helper's numeric configuration constant-shaped even if
  // a future internal caller accidentally skips the approval argument check.
  if(!Number.isInteger(seconds)||seconds<1||seconds>managedTerminalMaximum)return Promise.resolve({phase:'failed',exitCode:null,treeSettled:true,launched:false,output:'',truncated:false,detail:'终端超时值无效，未启动'})

  return new Promise(resolve=>{
    let child,ready=false,submitted=false,launched=false,terminal=null,output='',truncated=false,control='',reason='',done=false,stopTimer,startTimer,outputTimer,pipeTimer,forcedTimer
    const send=()=>{clearTimeout(outputTimer);outputTimer=null;try{onOutput?.(output,truncated)}catch{}}
    const clean=terminalControlFilter()
    const append=chunk=>{
      if(done)return
      const next=output+clean(chunk)
      if(next.length>limit)truncated=true
      output=next.slice(-limit)
      if(!outputTimer)outputTimer=setTimeout(send,100)
    }
    const settle=()=>{
      if(done)return
      done=true;clearTimeout(startTimer);clearTimeout(stopTimer);clearTimeout(pipeTimer);clearTimeout(forcedTimer);signal?.removeEventListener('abort',abort);send()
      // If the exact helper never received command bytes, no command
      // could have been created. After submission require native evidence.
      resolve({...terminal??(!submitted?notStarted():uncertain('命令进程树未确认结算，请核对副作用；不会自动重试。')),launched,output,truncated})
    }
    const startupFault=()=>reason==='STARTUP_TIMEOUT'?{reasonCode:'startup-timeout',label:'终端启动超时'}:
      reason==='STARTUP_FAILED'?{reasonCode:'startup-failed',label:'终端启动失败'}:null
    const notStarted=()=>({phase:reason==='STOP'?'cancelled':'failed',exitCode:null,treeSettled:true,
      ...(startupFault()?{reasonCode:startupFault().reasonCode,detail:startupFault().label+'；命令未启动'}:{detail:reason==='STOP'?'已终止；命令未启动':'启动失败；无法建立受控进程树或命令未启动'})})
    const uncertain=(detail,treeSettled=false)=>({phase:'unknown',exitCode:null,treeSettled,...(startupFault()?{reasonCode:startupFault().reasonCode,detail:startupFault().label+'；'+detail}:{detail})})
    const discardPipes=()=>{
      for(const pipe of [child?.stdin,child?.stdout,child?.stderr])try{pipe?.destroy()}catch{}
    }
    const abandonPreparation=(result=notStarted())=>{
      try{child?.stdin?.end()}catch{}
      try{child?.kill()}catch{}
      discardPipes()
      terminal=result;settle()
    }
    const stop=why=>{
      if(done||reason)return
      reason=why
      // Before READY and submission there is no approved command in the
      // helper. Cancellation is immediate even during a cold compilation.
      if(!submitted){abandonPreparation();return}
      // EOF tells the helper to terminate the Job Object and verify zero
      // active processes. If it fails, helper termination closes the job,
      // but the host MUST NOT claim verified settlement.
      try{child?.stdin?.end()}catch{}
      stopTimer=setTimeout(()=>{
        try{child?.kill()}catch{}
        // If even the exact helper cannot be killed or does not close,
        // release the caller as result-unknown, not its global write lease.
        // No native proof means treeSettled must remain false.
        if(!done)forcedTimer=setTimeout(()=>{
          if(done)return
          discardPipes()
          terminal=uncertain('命令进程树未确认结算，请核对副作用；不会自动重试。')
          settle()
        },managedTerminalDrainMs)
      },managedTerminalStopMs)
    }
    const abort=()=>stop('STOP')
    const record=line=>{
      if(done||!line.startsWith('MANBO_JOB '))return
      const payload=line.slice(10).trim()
      if(payload==='READY'&&!ready&&!submitted&&!launched){
        ready=true;clearTimeout(startTimer)
        if(reason||signal?.aborted){abort();return}
        if(beforeSubmit){
          let admission
          try{admission=beforeSubmit()}catch{}
          if(admission!==true){
            const known=['guidance-changed','path-changed','scope-changed'].includes(admission?.reasonCode)
            abandonPreparation({phase:'failed',exitCode:null,treeSettled:true,
              reasonCode:known?admission.reasonCode:'scope-changed',detail:known?admission.detail:'审批范围已变化，未执行命令'})
            return
          }
        }
        if(done||reason||signal?.aborted){abort();return}
        // The command is sent exactly once, and only after trustworthy
        // helper readiness. Its approved running deadline is unchanged.
        startTimer=setTimeout(()=>stop('STARTUP_TIMEOUT'),managedTerminalLaunchMs)
        submitted=true
        try{child.stdin.write(Buffer.from(script,'utf16le').toString('base64')+'\n')}catch{stop('STARTUP_FAILED')}
      }else if(/^STARTED \d+$/.test(payload)&&submitted&&!launched){
        launched=true;clearTimeout(startTimer)
        try{onLaunched?.({pid:Number(payload.slice(8))})}catch{stop('STOP')}
      }else if(payload==='NOT_STARTED'&&!launched){
        terminal=notStarted()
      }else if(payload==='ERROR_SETTLED'&&launched)terminal=uncertain('已终止；命令结果未知，受控进程树已结算，请核对副作用',true)
      else if(payload==='ERROR_UNKNOWN')terminal=submitted?uncertain('命令进程树未确认结算，请核对副作用'):notStarted()
      else if(launched&&/^SETTLED(?: (?:STOP|TIMEOUT))? -?\d+$/.test(payload.replace(/  +/g,' '))){
        const parts=payload.split(/\s+/),why=parts.length===3?parts[1]:'',code=Number(parts.at(-1))
        if(why==='STOP'&&startupFault())terminal=uncertain('受控进程树已结束，请核对副作用',true)
        else terminal={phase:why==='STOP'?'cancelled':why==='TIMEOUT'?'unknown':code===0?'completed':'failed',exitCode:why?null:code,treeSettled:true,...(why==='TIMEOUT'?{reasonCode:'timeout'}:{}),detail:why==='STOP'?'已终止；受控进程树已结束，请核对副作用':why==='TIMEOUT'?'已超时；受控进程树已结束，请核对副作用':'退出码 '+code}
      }
    }
    if(signal?.aborted){terminal={phase:'cancelled',exitCode:null,treeSettled:true,detail:'已终止；命令未启动'};settle();return}
    const exe=path.join(env.SystemRoot||env.WINDIR||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
    const script='[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8;  $ErrorActionPreference="Stop"; $ProgressPreference="SilentlyContinue";\r\n'+command
    // Command bytes travel only over stdin. The helper never executes the
    // command itself. An encoded invocation avoids command-line interpolation.
    const encoded=Buffer.from(helper.replace('[int]$args[0]',String(seconds)),'utf16le').toString('base64')
    try{child=spawn(exe,['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',encoded],{cwd,env,windowsHide:true,stdio:['pipe','pipe','pipe']})}catch{
      terminal={phase:'failed',exitCode:null,treeSettled:true,detail:'启动失败；命令未启动'};settle();return
    }
    child.stdin.on('error',()=>{if(submitted&&!launched&&!done&&!reason)stop('STARTUP_FAILED')})
    child.stdout.setEncoding('utf8').on('data',append)
    child.stderr.setEncoding('utf8').on('data',chunk=>{
      control+=chunk
      let index;while((index=control.indexOf('\n'))>=0){record(control.slice(0,index).replace(/\r$/,''));control=control.slice(index+1)}
      if(control.length>4096)control=control.slice(-4096)
    })
    child.once('spawn',()=>{
      if(done||reason){try{child.stdin.end()}catch{};try{child.kill()}catch{};return}
      if(signal?.aborted)abort()
    })
    child.once('error',()=>{if(!done&&!submitted)terminal=notStarted()})
    child.once('exit',()=>{
      if(done)return
      clearTimeout(forcedTimer)
      // An external broker could keep a copied pipe open outside the job.
      // Once our exact helper exits, give buffered data time to drain but
      // never hold the host forever waiting for unrelated pipe holders.
      pipeTimer=setTimeout(()=>{discardPipes();if(control)record(control);settle()},managedTerminalDrainMs)
    })
    child.once('close',()=>{if(done)return;if(control)record(control);settle()})
    startTimer=setTimeout(()=>stop('STARTUP_TIMEOUT'),managedTerminalPrepareMs)
    signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort()
  })
}
