"""Optional Windows-only native capture test. No SwitchDesktop / input / screen capture."""
import argparse, ctypes as C, ctypes.wintypes as W
import json, os, secrets, subprocess, time
from pathlib import Path

class Startup(C.Structure):
    _fields_=[('cb',W.DWORD),('reserved',W.LPWSTR),('desktop',W.LPWSTR),('title',W.LPWSTR)]+[(n,W.DWORD) for n in ('x','y','w','h','cw','ch','fill','flags')]+[('show',W.WORD),('n',W.WORD),('pad',W.LPVOID),('stdin',W.HANDLE),('stdout',W.HANDLE),('stderr',W.HANDLE)]
class Proc(C.Structure):
    _fields_=[('process',W.HANDLE),('thread',W.HANDLE),('pid',W.DWORD),('tid',W.DWORD)]

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--output',required=True,type=Path)
    p.add_argument('--bundle',type=Path)
    a=p.parse_args(); out=a.output.resolve()
    out.mkdir(parents=True,exist_ok=False)
    if os.name!='nt': raise RuntimeError('Windows required')
    user=C.WinDLL('user32',use_last_error=True); kernel=C.WinDLL('kernel32',use_last_error=True)
    user.CreateDesktopW.argtypes=[W.LPCWSTR,W.LPCWSTR,W.LPVOID,W.DWORD,W.DWORD,W.LPVOID]; user.CreateDesktopW.restype=W.HANDLE
    user.GetThreadDesktop.argtypes=[W.DWORD]; user.GetThreadDesktop.restype=W.HANDLE
    user.GetUserObjectInformationW.argtypes=[W.HANDLE,C.c_int,W.LPVOID,W.DWORD,C.POINTER(W.DWORD)]
    user.CloseDesktop.argtypes=[W.HANDLE]
    kernel.CreateProcessW.argtypes=[W.LPCWSTR,W.LPWSTR,W.LPVOID,W.LPVOID,W.BOOL,W.DWORD,W.LPVOID,W.LPCWSTR,C.POINTER(Startup),C.POINTER(Proc)]
    kernel.CloseHandle.argtypes=[W.HANDLE]
    kernel.WaitForSingleObject.argtypes=[W.HANDLE,W.DWORD]; kernel.WaitForSingleObject.restype=W.DWORD
    kernel.GetExitCodeProcess.argtypes=[W.HANDLE,C.POINTER(W.DWORD)]
    user.GetProcessWindowStation.restype=W.HANDLE
    station=C.create_unicode_buffer(256); needed=W.DWORD()
    if not user.GetUserObjectInformationW(user.GetProcessWindowStation(),2,station,C.sizeof(station),C.byref(needed)): raise C.WinError(C.get_last_error())
    label='ForgeCaptureTest'+secrets.token_hex(8)
    desk=user.CreateDesktopW(label,None,None,0,0x01ff,None)
    if not desk: raise C.WinError(C.get_last_error())
    pi=Proc()
    try:
        root=Path(__file__).resolve().parent.parent
        executable=root/'node_modules/electron/dist/electron.exe'; script=root/'desktop/capture-native.electron.mjs'
        os.environ.update(TEMP=str(out),TMP=str(out),FORGE_CAPTURE_FIXTURE_DIR=str(out))
        if a.bundle: os.environ['FORGE_CAPTURE_FIXTURE_BUNDLE']=str(a.bundle.resolve(strict=True))
        si=Startup(); si.cb=C.sizeof(si); si.desktop=station.value+'\\'+label
        cmd=C.create_unicode_buffer(subprocess.list2cmdline([str(executable),str(script)]))
        if not kernel.CreateProcessW(str(executable),cmd,None,None,False,0x08000000,None,str(root),C.byref(si),C.byref(pi)): raise C.WinError(C.get_last_error())
        enum_type=C.WINFUNCTYPE(W.BOOL,W.HWND,W.LPARAM)
        user.EnumDesktopWindows.argtypes=[W.HANDLE,enum_type,W.LPARAM]
        user.GetWindowThreadProcessId.argtypes=[W.HWND,C.POINTER(W.DWORD)]
        # Verify exact HWND in this known private desktop. Cross-desktop TID
        # introspection is restricted on some Windows installations.
        for _ in range(140):
            f=out/'owned-window.json'
            if f.exists():
                try: obj=json.loads(f.read_text(encoding='utf8'))
                except (OSError,ValueError): time.sleep(.04);continue
                match=[]
                def check(hwnd,lp):
                    if int(hwnd)==int(obj['hwnd']):
                        owner=W.DWORD();user.GetWindowThreadProcessId(hwnd,C.byref(owner))
                        if owner.value==pi.pid==obj['pid']: match.append(True)
                    return True
                user.EnumDesktopWindows(desk,enum_type(check),0)
                if match:
                    (out/'private-desktop.json').write_text(json.dumps(dict(pid=pi.pid,desktop=label)),encoding='utf8')
                    break
            time.sleep(.07)
        else: raise RuntimeError('Private desktop/HWND identity not confirmed; fixture remains inhibited')
        if kernel.WaitForSingleObject(pi.process,48000)!=0: raise RuntimeError('Private native fixture timed out')
        status=W.DWORD(); kernel.GetExitCodeProcess(pi.process,C.byref(status))
        result=out/'native-result.json'
        if result.exists(): print(result.read_text(encoding='utf8'))
        return int(status.value)
    finally:
        if pi.thread: kernel.CloseHandle(pi.thread)
        if pi.process: kernel.CloseHandle(pi.process)
        user.CloseDesktop(desk)

if __name__=='__main__': raise SystemExit(main())
