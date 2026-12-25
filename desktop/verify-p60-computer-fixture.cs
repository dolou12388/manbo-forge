using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.Drawing;
using System.Windows.Automation;
using System.Threading;
using System.Windows.Threading;

// Test-only inert window: created without activation, always placed at the bottom, exits on a bounded timer.
// Never built into the product. Only the two private temp files named by the test are updated.
class P60Fixture {
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern IntPtr CreateWindowEx(int ex,string cls,string title,int style,int x,int y,int w,int h,IntPtr p,IntPtr id,IntPtr mod,IntPtr param);
 [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr z,int x,int y,int w,int height,uint flags);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr h,StringBuilder s,int max);
 [DllImport("user32.dll")]static extern IntPtr SendMessage(IntPtr h,uint m,IntPtr w,IntPtr l);
 const string seed="P60 test line";
 sealed class QuietForm:Form{
  protected override bool ShowWithoutActivation{get{return true;}}
  protected override CreateParams CreateParams{get{var p=base.CreateParams;p.ExStyle|=0x08000000|0x80;return p;}}
 }
 static void Bottom(IntPtr h){SetWindowPos(h,new IntPtr(1),0,0,0,0,0x13);}
 [STAThread]static void Main(string[] args){
  string kind=args[0],dir=args[1];var until=DateTime.Now.AddSeconds(120);
  if(kind=="notepad"){
   var f=new QuietForm{Text="P60 synthetic document",ShowInTaskbar=true,StartPosition=FormStartPosition.Manual,Location=new Point(30,30),Size=new Size(250,105)};
   IntPtr edit=IntPtr.Zero;int ticks=0;
   var t=new System.Windows.Forms.Timer{Interval=200};t.Tick+=(s,e)=>{
     if(DateTime.Now>until || File.Exists(Path.Combine(dir,"close"))){t.Stop();f.Close();return;}
     if(++ticks%3==0&&edit!=IntPtr.Zero){var v=new StringBuilder(4096);GetWindowText(edit,v,4096);int line=SendMessage(edit,0xce,IntPtr.Zero,IntPtr.Zero).ToInt32();File.WriteAllText(Path.Combine(dir,"notepad-check.txt"),line+"\n"+(v.ToString().Contains("P60 inserted 你好")?"INSERTED":"UNCHANGED"));}
   };
   f.Shown+=(s,e)=>{Bottom(f.Handle);var init=new StringBuilder();for(int n=0;n<32;n++)init.Append(seed).Append(n).Append("\r\n");edit=CreateWindowEx(0,"EDIT",init.ToString(),unchecked((int)0x503010c4),2,2,230,60,f.Handle,new IntPtr(1001),IntPtr.Zero,IntPtr.Zero);File.WriteAllText(Path.Combine(dir,"notepad-hwnd"),f.Handle.ToInt64().ToString());t.Start();};Application.Run(f);
  }else{
   var app=new System.Windows.Application();var win=new System.Windows.Window{Title="P60 synthetic calculator",ShowInTaskbar=true,ShowActivated=false,Topmost=false,Width=170,Height=80,Left=30,Top=50,WindowStartupLocation=System.Windows.WindowStartupLocation.Manual};
   var panel=new System.Windows.Controls.StackPanel();var btn=new System.Windows.Controls.Button{Content="1"};AutomationProperties.SetAutomationId(btn,"num1Button");btn.Click+=(s,e)=>File.WriteAllText(Path.Combine(dir,"calculator-check.txt"),"INVOKED");panel.Children.Add(btn);
   var text=new System.Windows.Controls.TextBlock{Text="Display is 42"};AutomationProperties.SetName(text,"Display is 42");AutomationProperties.SetAutomationId(text,"CalculatorResults");panel.Children.Add(text);win.Content=panel;
   var t=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(300)};t.Tick+=(s,e)=>{if(DateTime.Now>until ||File.Exists(Path.Combine(dir,"close"))){t.Stop();win.Close();}};
   win.ContentRendered+=(s,e)=>{var hwnd=new System.Windows.Interop.WindowInteropHelper(win).Handle;Bottom(hwnd);File.WriteAllText(Path.Combine(dir,"calculator-hwnd"),hwnd.ToInt64().ToString());t.Start();};app.Run(win);
  }
 }
}
