# Run explicitly, never as part of packaging. No real application is enumerated or operated by the fixture adapter:
# it filters to the two exact transient test PIDs, executable path + actual HWNDs, which never activate.
$ErrorActionPreference='Stop'
$repo=$PSScriptRoot
$temp=Join-Path ([IO.Path]::GetTempPath()) ('manbo-p60-native-test-'+[Guid]::NewGuid())
New-Item -Path $temp -ItemType Directory|Out-Null
$src=Join-Path $repo 'verify-p60-computer-fixture.cs'
$exe=Join-Path $temp 'P60ControlledFixture.exe'
$fx=Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319'
$wpf=Join-Path $fx 'WPF'
$compiler=Join-Path $fx 'csc.exe'
& $compiler /nologo /target:winexe ("/out:"+$exe) '/r:System.Windows.Forms.dll' '/r:System.Drawing.dll' ("/r:"+$wpf+"\PresentationCore.dll") ("/r:"+$wpf+"\PresentationFramework.dll") ("/r:"+$wpf+"\WindowsBase.dll") ("/r:"+$wpf+"\UIAutomationTypes.dll") /r:System.Xaml.dll $src
if($LASTEXITCODE){throw 'Fixture compile failed'}
$procs=@()
try {
 foreach($kind in @('notepad','calculator')){
   $p=Start-Process -FilePath $exe -WorkingDirectory $temp -WindowStyle Hidden -PassThru -ArgumentList @($kind,('"'+$temp+'"'))
   $procs+=$p
   for($i=0;$i -lt 60 -and !(Test-Path (Join-Path $temp ($kind+'-hwnd')));$i++){Start-Sleep -Milliseconds 200}
   if(!(Test-Path (Join-Path $temp ($kind+'-hwnd')))){throw 'Fixture start failed'}
 }
 $helper=Join-Path $repo 'computer-uia.ps1';$orig=[IO.File]::ReadAllText($helper)
 $targetCode='if(!String.Equals(p.MainModule.FileName,@"'+$exe.Replace('"','""')+'",StringComparison.OrdinalIgnoreCase))return null; if(p.Id=='+$procs[0].Id+')return "notepad"; if(p.Id=='+$procs[1].Id+')return "calculator"; return null;'
 $a=$orig.IndexOf('   string exe=p.ProcessName');$b=$orig.IndexOf(' static Target Candidate(',$a)
 if($a -lt 0 -or $b -lt $a){throw 'Fixture adapter identity insertion mismatch'}
 $sc=$orig.Substring(0,$a)+'   '+$targetCode+[Environment]::NewLine+' }'+[Environment]::NewLine+$orig.Substring($b)
 # First adapter only replaces product identity. Real foreground and secure-desktop guards must reject this non-activated window.
 $strict=Join-Path $temp 'strict.ps1'
 [IO.File]::WriteAllText($strict,$sc,(New-Object Text.UTF8Encoding($true)))
 # Positive backend adapter skips ONLY foreground equality, exclusively for exact fixture handles; still validates identity,
 # default input desktop, modal/disabled/cloaked state, fingerprint, allowed control/operation and scoped native method.
 $helperTest=Join-Path $temp 'positive.ps1'
 $marker='GetForegroundWindow()==h&&!IsIconic(h)'
 if(!$sc.Contains($marker)){throw 'Fixture adapter foreground marker mismatch'}
 $h0=[long][IO.File]::ReadAllText((Join-Path $temp 'notepad-hwnd'))
 $h1=[long][IO.File]::ReadAllText((Join-Path $temp 'calculator-hwnd'))
 $sub='(h.ToInt64()=='+$h0+'L||h.ToInt64()=='+$h1+'L)&&!IsIconic(h)'
 [IO.File]::WriteAllText($helperTest,$sc.Replace($marker,$sub),(New-Object Text.UTF8Encoding($true)))
 $shell=Join-Path $env:windir 'System32\WindowsPowerShell\v1.0\powershell.exe'
 function Native($helperPath,$req){
   $si=New-Object Diagnostics.ProcessStartInfo
   $si.FileName=$shell; $si.Arguments='-NoProfile -NonInteractive -STA -File "'+$helperPath+'"'
   $si.StandardOutputEncoding=[Text.Encoding]::UTF8;$si.UseShellExecute=$false;$si.CreateNoWindow=$true;$si.RedirectStandardInput=$true;$si.RedirectStandardOutput=$true
   $proc=[Diagnostics.Process]::Start($si)
   $bytes=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $req -Depth 5 -Compress))
   $proc.StandardInput.BaseStream.Write($bytes,0,$bytes.Length);$proc.StandardInput.BaseStream.Close()
   $raw=$proc.StandardOutput.ReadToEnd();$proc.WaitForExit()
   return ($raw|ConvertFrom-Json)
 }
 $lt=Native $strict @{action='list'}
 $n=$lt.data|Where-Object {$_.kind -eq 'notepad'}|Select-Object -First 1
 $c=$lt.data|Where-Object {$_.kind -eq 'calculator'}|Select-Object -First 1
 if(!$lt.ok -or !$n -or !$c -or $n.hwnd -ne "$h0" -or $c.hwnd -ne "$h1"){throw ('Fixture identities unavailable: '+($lt|ConvertTo-Json -Compress -Depth 4))}
 $deny=Native $helper @{action='observe';target=$n}
 if($deny.ok -or $deny.error -ne 'TARGET'){throw 'Production allowed untrusted application'}
 $focus=Native $strict @{action='observe';target=$n}
 if($focus.ok -or $focus.error -ne 'FOCUS'){throw 'Inactive fixture not blocked'}
 $obs=Native $helperTest @{action='observe';target=$n}
 $doc=$obs.data.controls|Where-Object {$_.role -eq 'document'}|Select-Object -First 1
 if(!$obs.ok -or !$doc){throw ('No doc: '+($obs|ConvertTo-Json -Compress -Depth 4))}
 $bad=Native $helperTest @{action='type';target=$n;key=$doc.key;snapshot='stale';text='must not be inserted'}
 if($bad.ok -or $bad.error -ne 'STALE'){throw 'Stale document not blocked'}
 $result=Native $helperTest @{action='type';target=$n;key=$doc.key;snapshot=$obs.data.snapshot;text='P60 inserted 你好'}
 if(!$result.ok -or !$result.data.performed){throw ('Fixture insert failed: '+($result|ConvertTo-Json -Compress))}
 Start-Sleep -Seconds 1
 if(!([IO.File]::ReadAllText((Join-Path $temp 'notepad-check.txt'))).Contains('INSERTED')){throw 'Text missing in real edit buffer'}
 # Each action consumes its snapshot in computer-runtime. Observe again after the edit.
 $obs=Native $helperTest @{action='observe';target=$n}
 $doc=$obs.data.controls|Where-Object {$_.role -eq 'document'}|Select-Object -First 1
 if(!$obs.ok -or !$doc){throw ('Document unavailable after edit: '+$obs.error)}
 $scroll=Native $helperTest @{action='scroll';target=$n;key=$doc.key;direction='down';snapshot=$obs.data.snapshot}
 if(!$scroll.ok){throw ('Scroll failed: '+$scroll.error)}
 Start-Sleep -Seconds 1
 if(([int]([IO.File]::ReadAllLines((Join-Path $temp 'notepad-check.txt'))[0])) -lt 1){throw 'Visible line did not change'}
 $obs=Native $helperTest @{action='observe';target=$c}
 $btn=$obs.data.controls|Where-Object {$_.label -eq '1' -and $_.role -eq 'button'}|Select-Object -First 1
 $num=$obs.data.controls|Where-Object {$_.label -eq '42' -and $_.role -eq 'result'}|Select-Object -First 1
 if(!$obs.ok -or !$btn -or !$num){throw ('Fixture button or numeric result unavailable: '+($obs|ConvertTo-Json -Compress -Depth 5))}
 $click=Native $helperTest @{action='click';target=$c;key=$btn.key;snapshot=$obs.data.snapshot}
 Start-Sleep -Milliseconds 600
 if(!$click.ok -or !(Test-Path (Join-Path $temp 'calculator-check.txt'))){throw ('Button not invoked: '+($click|ConvertTo-Json -Compress))}
 'P60 WINDOW BACKEND PASS: production rejects synthetic app, real background guard refused; fixture-only nonactivating adapter observed document and numeric result, verified Unicode insertion, real scroll movement and InvokePattern callback, stale document refused.'
}finally{
 [IO.File]::WriteAllText((Join-Path $temp 'close'),'exit')
 foreach($p in $procs){[void]$p.WaitForExit(5000)}
}
