import {test,expect} from 'bun:test'
import {inspectMetadataPowerShell,prepareMetadataPowerShell} from './powershell-policy.mjs'
import {fullLocalCommandRisk,canContinueAfterForbidden} from './full-local-policy.mjs'
const windows=process.platform==='win32'
const scan="$ProgressPreference='SilentlyContinue'; $drives=Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3'; $skipNames=@('System Volume Information','.ssh','.aws','.kube'); foreach($drive in $drives){$root=$drive.DeviceID+'\\'; $pending=New-Object 'System.Collections.Generic.Stack[object]'; $pending.Push(@((Get-Item -LiteralPath $root -Force -ErrorAction Stop),0,@())); $sizes=@{}; $cachePaths=New-Object 'System.Collections.Generic.HashSet[string]'; $large=New-Object 'System.Collections.Generic.List[object]'; $skipped=New-Object 'System.Collections.Generic.List[string]'; $links=0; $directories=0; $files=0; $total=[long]0; $deadline=[datetime]::UtcNow.AddSeconds(110); while($pending.Count -gt 0 -and [datetime]::UtcNow -lt $deadline){$item,$depth,$parents=$pending.Pop(); if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ($skipNames -contains $item.Name)){if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){$links++}else{$skipped.Add($item.FullName)}; continue}; if($depth -gt 0){$sizes[$item.FullName]=[long]0; $parents=@($parents)+$item.FullName}; $bytes=[long]0; $directories++; try {foreach($entry in $item.EnumerateFileSystemInfos()){if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){$links++; continue}; if($entry -is [IO.DirectoryInfo]){$pending.Push(@($entry,($depth+1),$parents)); continue}; $length=$entry.Length; $bytes+=$length; $files++; if($length -ge 512MB){$large.Add([pscustomobject]@{Bytes=$length; GiB=[math]::Round($length/1GB,2); Modified=$entry.LastWriteTime.ToString('yyyy-MM-dd'); Path=$entry.FullName})}}} catch {$skipped.Add($item.FullName)}; $total+=$bytes; if($bytes -gt 0){foreach($parent in $parents){$sizes[$parent]+=$bytes}}}; $sizes.GetEnumerator() | Where-Object { ($_.Key.Substring(3) -split '\\\\').Count -le 2 } | Sort-Object Value -Descending | Select-Object -First 22 | ForEach-Object { '{0,7:N2} GiB {1}' -f ($_.Value/1GB),$_.Key }; $large | Sort-Object Bytes -Descending | Select-Object -First 42 | ForEach-Object { '{0,7:N2} GiB {1} {2}' -f ($_.GiB),$_.Modified,$_.Path }; $pending | Select-Object -First 12 | ForEach-Object { $_[0].FullName }}"
const diskList="Get-ChildItem -LiteralPath 'D:\\' -Force -ErrorAction Stop | Select-Object Mode,Name,@{Name='GiB';Expression={if(-not $_.PSIsContainer){[math]::Round($_.Length/1GB,2)}}},LastWriteTime | Format-Table -AutoSize"
const contains="$skipNames=@('System Volume Information','.ssh','.aws','.kube'); if($skipNames -contains $item.Name){ continue}"
test.if(windows)('actual disk scan structure: credential exclusion membership is not a credential access; no command is executed',async()=>{
 await prepareMetadataPowerShell(scan); await prepareMetadataPowerShell(diskList)
 expect(inspectMetadataPowerShell(scan).ranges.length).toBe(4)
 expect(fullLocalCommandRisk(scan)).toBe('')
 expect(fullLocalCommandRisk(contains)).toBe('')
 expect(fullLocalCommandRisk(diskList)).toBe('')
 expect(canContinueAfterForbidden('run_terminal',{command:diskList})).toBe(true)
 expect(canContinueAfterForbidden('run_terminal',{command:'Get-Location'})).toBe(true)
 expect(canContinueAfterForbidden('run_terminal',{command:scan})).toBe(false)
},20000)
test.if(windows)('exclude-name proof does not weaken real credential path, unknown command or alternate mutation denial',()=>{
 for(const c of [contains+'; Get-Content .ssh/id_rsa',contains+'; Get-Item .aws',contains+'; Get-Content $skipNames[1]',contains+'; Get-Variable skipNames',contains+'; python -c "print(1)"',contains+'; Remove-Item -LiteralPath temp -Force',contains+'; $other=$skipNames',contains+'; Write-Output $skipNames',contains+'; & $skipNames[1]',contains+'; Invoke-Expression $skipNames[1]','Get-Content .env','Get-ChildItem -LiteralPath "C:\\Users\\sample\\.ssh" -Force']){
  expect(fullLocalCommandRisk(c),c).not.toBe('')
  expect(canContinueAfterForbidden('run_terminal',{command:c}),c).toBe(false)
 }
 for(const c of ['Get-ChildItem .; Set-Content -LiteralPath output.txt -Value x','Get-ChildItem . | ForEach-Object { Remove-Item $_.FullName }','Get-ChildItem . > output.txt','Get-ChildItem . | Select-Object @{Name="x";Expression={& python -c "print(1)"}}','Get-ChildItem . | ForEach-Object { $_.Delete() }','python -c "print(1)"','git reset --hard','Get-ChildItem .; Get-Content .env']){
  expect(canContinueAfterForbidden('run_terminal',{command:c}),c).toBe(false)
 }
 expect(canContinueAfterForbidden('write_file',{command:diskList})).toBe(false)
},30000)
