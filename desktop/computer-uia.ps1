# Manbo Computer Use v1. UTF-8 JSON stdin/stdout only; never list arbitrary windows, read document text, capture screenshots, or inject system-wide input.
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
try {
  $raw=[Console]::In.ReadToEnd()
  if(!$raw -or $raw.Length -gt 12000){throw 'UNSUPPORTED'}
  $req=$raw|ConvertFrom-Json
  Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
  $refs=@([System.Windows.Automation.AutomationElement].Assembly.Location,[System.Windows.Automation.ControlType].Assembly.Location,[System.Windows.Rect].Assembly.Location,'System.dll','System.Core.dll') | Sort-Object -Unique
  $code=@"
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Automation;

public static class ManboUI {
 public sealed class Target {public string kind,hwnd,birth,cls; public int pid;}
 public sealed class Control {public string key,role,label;public string[] actions;}
 public sealed class Snapshot {public string snapshot;public Control[] controls;}
 public sealed class Performed {public bool performed=true;}
 delegate bool WindowProc(IntPtr w, IntPtr p);
 [DllImport("user32.dll")]static extern bool EnumWindows(WindowProc callback,IntPtr data);
 [DllImport("user32.dll")]static extern bool EnumChildWindows(IntPtr h,WindowProc callback,IntPtr data);
 [DllImport("user32.dll")]static extern bool IsWindow(IntPtr w);
 [DllImport("user32.dll")]static extern bool IsWindowEnabled(IntPtr w);
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr w);
 [DllImport("user32.dll")]static extern bool IsIconic(IntPtr w);
 [DllImport("user32.dll")]static extern bool IsChild(IntPtr top,IntPtr child);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr w,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr w,StringBuilder c,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr w,StringBuilder c,int n);
 [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")]static extern IntPtr GetLastActivePopup(IntPtr w);
 [DllImport("user32.dll")]static extern IntPtr GetWindow(IntPtr w,uint cmd);
 [DllImport("user32.dll",EntryPoint="GetWindowLongW")]static extern int GetWindowLong(IntPtr w,int n);
 [DllImport("user32.dll",SetLastError=true)]static extern IntPtr OpenInputDesktop(uint flags,bool inherit,uint access);
 [DllImport("user32.dll")]static extern bool CloseDesktop(IntPtr desktop);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern bool GetUserObjectInformation(IntPtr h,int index,StringBuilder data,int len,out int needed);
 [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageTimeoutW",SetLastError=true)]static extern IntPtr SendText(IntPtr h,uint message,IntPtr w,string text,uint flags,uint timeout,out UIntPtr result);
 [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageTimeoutW",SetLastError=true)]static extern IntPtr SendScroll(IntPtr h,uint message,IntPtr w,IntPtr l,uint flags,uint timeout,out UIntPtr result);
 [DllImport("advapi32.dll",SetLastError=true)]static extern bool OpenProcessToken(IntPtr process,uint mask,out IntPtr token);
 [DllImport("advapi32.dll",SetLastError=true)]static extern bool GetTokenInformation(IntPtr token,int cls,out int value,int size,out int len);
 [DllImport("kernel32.dll")]static extern bool CloseHandle(IntPtr h);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)]static extern int GetPackageFamilyName(IntPtr process,ref uint length,StringBuilder buffer);
 [DllImport("dwmapi.dll")]static extern int DwmGetWindowAttribute(IntPtr h,uint attr,out int value,int size);
 static string Class(IntPtr w){var c=new StringBuilder(256);return GetClassName(w,c,c.Capacity)>0?c.ToString():"";}
 static bool SecureDesktopOK(){
   var desk=OpenInputDesktop(0,false,1);if(desk==IntPtr.Zero)return false;
   try{int size;var b=new StringBuilder(300);return GetUserObjectInformation(desk,2,b,b.Capacity*2,out size)&&b.ToString().Equals("Default",StringComparison.OrdinalIgnoreCase);}
   finally{CloseDesktop(desk);}
 }
 static bool NonElevated(Process p){IntPtr t;if(!OpenProcessToken(p.Handle,8,out t))return false;try{int value,n;return GetTokenInformation(t,20,out value,4,out n)&&value==0;}finally{CloseHandle(t);}}
 static bool Family(Process p,string value){uint len=144;var s=new StringBuilder((int)len);return GetPackageFamilyName(p.Handle,ref len,s)==0&&s.ToString().Equals(value,StringComparison.OrdinalIgnoreCase);}
 static bool InVisibleDesktop(IntPtr w){int cloaked;return IsWindow(w)&&IsWindowVisible(w)&&GetWindow(w,4)==IntPtr.Zero&&DwmGetWindowAttribute(w,14,out cloaked,4)==0&&cloaked==0;}
 static string ProductKind(Process p,string cls) {
   string exe=p.ProcessName.ToLowerInvariant();
   if(exe!="notepad"&&exe!="calculatorapp"&&exe!="calc")return null;
   string file=Path.GetFullPath(p.MainModule.FileName);
   string native=Environment.SystemDirectory;
   if(exe=="notepad"&&cls.Equals("Notepad",StringComparison.OrdinalIgnoreCase)&&
     (file.Equals(Path.Combine(native,"notepad.exe"),StringComparison.OrdinalIgnoreCase)||file.Equals(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"notepad.exe"),StringComparison.OrdinalIgnoreCase)))return "notepad";
   string apps=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"WindowsApps")+Path.DirectorySeparatorChar;
   if(!file.StartsWith(apps,StringComparison.OrdinalIgnoreCase))return null;
   if(exe=="notepad"&&cls.Equals("Notepad",StringComparison.OrdinalIgnoreCase)&&Family(p,"Microsoft.WindowsNotepad_8wekyb3d8bbwe"))return "notepad";
   if((exe=="calculatorapp"||exe=="calc")&&Family(p,"Microsoft.WindowsCalculator_8wekyb3d8bbwe")&&(cls=="Windows.UI.Core.CoreWindow"||cls=="WinUIDesktopWin32WindowClass"||cls=="WinUIWindowClass"))return "calculator";
   return null;
 }
 static Target Candidate(IntPtr w) {
   if(!InVisibleDesktop(w))return null;
   uint pid;GetWindowThreadProcessId(w,out pid);
   try{using(var p=Process.GetProcessById((int)pid)){
    string cls=Class(w),kind=ProductKind(p,cls);
    // Windows 10/11 UWP Calculator may live inside a trusted ApplicationFrameHost top-level.
    // Bind both the foreground parent and the exact visible packaged child identity; never trust a host by title.
    if(kind==null&&cls=="ApplicationFrameWindow"&&p.ProcessName.Equals("ApplicationFrameHost",StringComparison.OrdinalIgnoreCase)
       &&Path.GetFullPath(p.MainModule.FileName).Equals(Path.Combine(Environment.SystemDirectory,"ApplicationFrameHost.exe"),StringComparison.OrdinalIgnoreCase)
       &&p.SessionId==Process.GetCurrentProcess().SessionId&&NonElevated(p)){
      var targets=new List<Target>();
      EnumChildWindows(w,(child,ignored)=>{
       if(!IsWindowVisible(child)||Class(child)!="Windows.UI.Core.CoreWindow")return true;
       uint cp;GetWindowThreadProcessId(child,out cp);
       try{using(var content=Process.GetProcessById((int)cp)){
        if(content.SessionId==p.SessionId&&ProductKind(content,Class(child))=="calculator"&&NonElevated(content))
          targets.Add(new Target{kind="calculator",hwnd=w.ToInt64().ToString(),pid=(int)cp,birth=content.StartTime.ToUniversalTime().Ticks.ToString(),cls=cls+":"+p.Id+":"+p.StartTime.ToUniversalTime().Ticks+":"+child.ToInt64()});
       }}catch{}
       return targets.Count<2;
      },IntPtr.Zero);
      return targets.Count==1?targets[0]:null;
    }
    if(kind==null||p.SessionId!=Process.GetCurrentProcess().SessionId||!NonElevated(p))return null;
    return new Target{kind=kind,hwnd=w.ToInt64().ToString(),pid=(int)pid,birth=p.StartTime.ToUniversalTime().Ticks.ToString(),cls=cls};
   }}catch{return null;}
 }
 public static Target[] List(){
   if(!SecureDesktopOK())throw new InvalidOperationException("FOCUS");
   var items=new List<Target>();EnumWindows((w,x)=>{var t=Candidate(w);if(t!=null)items.Add(t);return items.Count<32;},IntPtr.Zero);return items.ToArray();
 }
 static void Bound(IntPtr w,Target t){var c=Candidate(w);if(c==null||c.pid!=t.pid||c.kind!=t.kind||c.cls!=t.cls||c.birth!=t.birth)throw new InvalidOperationException("TARGET");}
 static bool Foreground(IntPtr h){var pop=GetLastActivePopup(h);return SecureDesktopOK()&&GetForegroundWindow()==h&&!IsIconic(h)&&IsWindowEnabled(h)&&(pop==h||pop==IntPtr.Zero||!IsWindowVisible(pop));}
 static void Guard(IntPtr h,Target t){Bound(h,t);if(!Foreground(h))throw new InvalidOperationException("FOCUS");}
 static string WindowFingerprint(IntPtr h,Target t){
   // Never expose title. Locally hash the document/window generation; reject stale tabs, files, and controls.
   var b=new StringBuilder(1024);GetWindowText(h,b,b.Capacity);
   string tab="";
   if(t.kind=="notepad"){var root=AutomationElement.FromHandle(h);var selected=root.FindAll(TreeScope.Descendants,new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.TabItem),new PropertyCondition(SelectionItemPattern.IsSelectedProperty,true)));if(selected.Count>8)throw new InvalidOperationException("UNSUPPORTED");foreach(AutomationElement s in selected)tab+=String.Join(".",s.GetRuntimeId())+",";}
   using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(t.birth+"/"+t.hwnd+"/"+b.ToString()+"/"+tab))).Replace("-","");
 }
 static IntPtr Editor(IntPtr h,int targetPid){
   var docs=new List<IntPtr>();EnumChildWindows(h,(child,unused)=>{
     uint cp;GetWindowThreadProcessId(child,out cp);
     if(cp!=targetPid||!IsWindowVisible(child)||!IsWindowEnabled(child))return true;
     string cls=Class(child);int style=GetWindowLong(child,-16);
     bool text=cls.Equals("Edit",StringComparison.OrdinalIgnoreCase)||Regex.IsMatch(cls,@"^RichEdit(?:D2DPT|D2D|50W|20W|60W)?$",RegexOptions.IgnoreCase);
     if(text&&(style&4)!=0&&(style&(0x20|0x800))==0){
       var a=AutomationElement.FromHandle(child);if(a.Current.ProcessId==targetPid&&!a.Current.IsPassword&&!a.Current.IsOffscreen&&a.Current.IsEnabled)docs.Add(child);
     }return docs.Count<2;
   },IntPtr.Zero);return docs.Count==1?docs[0]:IntPtr.Zero;
 }
 static readonly Dictionary<string,string> CalcLabels=new Dictionary<string,string>{
   {"num0Button","0"},{"num1Button","1"},{"num2Button","2"},{"num3Button","3"},{"num4Button","4"},{"num5Button","5"},{"num6Button","6"},{"num7Button","7"},{"num8Button","8"},{"num9Button","9"},
   {"plusButton","+"},{"minusButton","−"},{"multiplyButton","×"},{"divideButton","÷"},{"equalButton","="},{"decimalSeparatorButton","."},{"clearButton","C"},{"backSpaceButton","退格"}};
 static string CalcKey(AutomationElement a){return "button:"+a.Current.AutomationId+":"+String.Join(".",a.GetRuntimeId());}
 static AutomationElement[] CalcButtons(IntPtr h,int pid){
   var root=AutomationElement.FromHandle(h);
   var result=new List<AutomationElement>();
   var all=root.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Button));
   foreach(AutomationElement a in all){if(result.Count>=32)break;var v=a.Current;if(v.ProcessId!=pid||v.IsPassword||v.IsOffscreen||!v.IsEnabled||!CalcLabels.ContainsKey(v.AutomationId))continue;object pattern;if(a.TryGetCurrentPattern(InvokePattern.Pattern,out pattern))result.Add(a);}
   return result.ToArray();
 }
 public static object Run(string action,Target t,string key,string snapshot,string text,string direction){
   IntPtr h=new IntPtr(Int64.Parse(t.hwnd));Bound(h,t);
   var timer=Stopwatch.StartNew();while(!Foreground(h)&&timer.ElapsedMilliseconds<8000){if(!SecureDesktopOK())throw new InvalidOperationException("FOCUS");Thread.Sleep(100);}
   Guard(h,t);
   string doc=WindowFingerprint(h,t);if(action!="observe"&&snapshot!=doc)throw new InvalidOperationException("STALE");
   var items=new List<Control>();
   if(t.kind=="notepad"){
     IntPtr c=Editor(h,t.pid);string refid="editor:"+c.ToInt64();
     if(c!=IntPtr.Zero)items.Add(new Control{key=refid,label="文档编辑区",role="document",actions=new string[]{"type","scroll"}});
     if(action!="observe"){
       if(c==IntPtr.Zero||key!=refid||!IsChild(h,c))throw new InvalidOperationException("STALE");
       Guard(h,t);if(doc!=WindowFingerprint(h,t)||Editor(h,t.pid)!=c)throw new InvalidOperationException("STALE");Guard(h,t);
       UIntPtr result;
       if(action=="type"){
         if(String.IsNullOrEmpty(text)||text.Length>512||Regex.IsMatch(text,@"[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]"))throw new InvalidOperationException("UNSUPPORTED");
         if(SendText(c,0xc2,new IntPtr(1),text,2,1000,out result)==IntPtr.Zero)throw new InvalidOperationException("NATIVE");
       }else if(action=="scroll"&&(direction=="up"||direction=="down")){
         if(SendScroll(c,0x115,new IntPtr(direction=="up"?2:3),IntPtr.Zero,2,1000,out result)==IntPtr.Zero)throw new InvalidOperationException("NATIVE");
       }else throw new InvalidOperationException("UNSUPPORTED");
     }
   }else if(t.kind=="calculator"){
     var buttons=CalcButtons(h,t.pid);
     foreach(var b in buttons)items.Add(new Control{key=CalcKey(b),role="button",label=CalcLabels[b.Current.AutomationId],actions=new string[]{"click"}});
     if(action!="observe"){
       if(action!="click")throw new InvalidOperationException("UNSUPPORTED");
       var matched=buttons.Where(a=>CalcKey(a)==key).ToArray();if(matched.Length!=1)throw new InvalidOperationException("STALE");
       var b=matched[0];object inv;if(!b.TryGetCurrentPattern(InvokePattern.Pattern,out inv))throw new InvalidOperationException("STALE");
       Guard(h,t);if(doc!=WindowFingerprint(h,t)||b.Current.IsOffscreen||!b.Current.IsEnabled||b.Current.IsPassword)throw new InvalidOperationException("STALE");Guard(h,t);
       ((InvokePattern)inv).Invoke();
     }else{
       var root=AutomationElement.FromHandle(h);
       var result=root.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.AutomationIdProperty,"CalculatorResults"));
       if(result!=null&&!result.Current.IsPassword&&result.Current.ProcessId==t.pid&&!result.Current.IsOffscreen){
         var display=result.Current.Name??"";if(display.Length<96){
           var m=Regex.Match(display,@"^(?:Display is\s*|显示为?\s*|显示屏为?\s*)?([-+−]?[0-9][0-9,.\s]{0,36})$",RegexOptions.IgnoreCase);
           if(m.Success)items.Add(new Control{key="result",role="result",label=m.Groups[1].Value.Trim(),actions=new string[0]});
         }}
     }
   }else throw new InvalidOperationException("TARGET");
   if(action=="observe"){Guard(h,t);if(doc!=WindowFingerprint(h,t))throw new InvalidOperationException("STALE");return new Snapshot{snapshot=doc,controls=items.ToArray()};}
   return new Performed();
 }
}
"@
  Add-Type -TypeDefinition $code -ReferencedAssemblies $refs
  if($req.action -eq 'list'){ $data=@([ManboUI]::List()) }
  else {
    $t=New-Object 'ManboUI+Target'
    $t.hwnd=[string]$req.target.hwnd; $t.pid=[int]$req.target.pid; $t.kind=[string]$req.target.kind; $t.birth=[string]$req.target.birth; $t.cls=[string]$req.target.cls
    $data=[ManboUI]::Run([string]$req.action,$t,[string]$req.key,[string]$req.snapshot,[string]$req.text,[string]$req.direction)
  }
  [Console]::Write((ConvertTo-Json @{ok=$true;data=$data} -Compress -Depth 8))
} catch {
  $msg=$_.Exception.GetBaseException().Message
  $known=@('FOCUS','TARGET','STALE','UNSUPPORTED','NATIVE')
  if($known -notcontains $msg){$msg='NATIVE'}
  [Console]::Write((ConvertTo-Json @{ok=$false;error=$msg} -Compress))
  exit 2
}
