# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

$ErrorActionPreference = 'Stop'
switch ($env:GHRAH_CASE) {
    'ui' {
        # 只验证合成窗口，不接触真实窗口、剪贴板内容或用户输入。
        $member = @'
[DllImport(@user32.dll@)] public static extern bool IsWindow(IntPtr hWnd);
[DllImport(@kernel32.dll@)] public static extern uint GetCurrentThreadId();
[DllImport(@user32.dll@)] public static extern IntPtr GetThreadDesktop(uint thread);
[DllImport(@user32.dll@, CharSet=CharSet.Unicode)] public static extern bool GetUserObjectInformationW(IntPtr handle, int index, System.Text.StringBuilder text, int size, out int used);
'@
        Add-Type -Name WindowCheck -Namespace Probe -MemberDefinition $member.Replace('@', [char]34)
        $desk = [Probe.WindowCheck]::GetThreadDesktop([Probe.WindowCheck]::GetCurrentThreadId())
        $name = [Text.StringBuilder]::new(128)
        $used = 0
        if (![Probe.WindowCheck]::GetUserObjectInformationW($desk, 2, $name, 256, [ref]$used)) { exit 23 }
        if ($name.ToString() -ne $env:GHRAH_DESKTOP) { exit 24 }
        $hostWindow = [IntPtr]::new([long][IO.File]::ReadAllText('window'))
        if ([Probe.WindowCheck]::IsWindow($hostWindow)) { exit 22 }
        [IO.File]::WriteAllText('out/isolated', 'yes')
    }
    'access' {
        if ([IO.File]::ReadAllText('input') -ne 'sample') { exit 11 }
        foreach ($file in @('..\outside', '..\protected\data')) {
            try { $null = [IO.File]::ReadAllBytes($file); exit 21 }
            catch [UnauthorizedAccessException] {}
            catch [IO.FileNotFoundException] {}
            catch [IO.DirectoryNotFoundException] {}
        }
        if ([IO.File]::Exists('..\outside')) { exit 12 }
        if ([IO.File]::Exists('..\protected\data')) { exit 13 }
        try { [IO.File]::WriteAllText('forbidden', 'no'); exit 14 }
        catch [System.UnauthorizedAccessException] {}
        if ($env:GHRAH_HOST_ONLY) { exit 15 }
        [IO.File]::Copy('input', 'out\result')
    }
    'streams' {
        [Console]::Out.Write('O' + ' ' * 131070 + 'x')
        [Console]::Error.Write('E' + ' ' * 131070 + 'y')
        exit 17
    }
    'tree' {
        $child = [Diagnostics.ProcessStartInfo]::new((Join-Path $PSHOME 'pwsh.exe'))
        $child.UseShellExecute = $false
        $child.Environment['GHRAH_PARENT_PID'] = $PID.ToString()
        foreach ($a in @('-NoLogo','-NoProfile','-NonInteractive','-Command',
            '[IO.File]::WriteAllText(''out\pids'', ($env:GHRAH_PARENT_PID + '' '' + $PID)); [IO.File]::WriteAllText(''out\ready'', ''ready''); Start-Sleep 2; [IO.File]::WriteAllText(''out\late'', ''late'')')) {
            $child.ArgumentList.Add($a)
        }
        $p = [Diagnostics.Process]::Start($child)
        $p.WaitForExit()
        exit $p.ExitCode
    }
    'tcp' {
        $port = [int][IO.File]::ReadAllText('port')
        $c = [Net.Sockets.TcpClient]::new()
        try {
            $task = $c.ConnectAsync('127.0.0.1', $port)
            $task.WaitAsync([TimeSpan]::FromSeconds(2)).GetAwaiter().GetResult()
            exit 18
        }
        catch [TimeoutException] { exit 0 }
        catch [Net.Sockets.SocketException] {
            if ($_.Exception.SocketErrorCode -in 'AccessDenied', 'TimedOut') { exit 0 }
            throw
        }
        finally { $c.Dispose() }
    }
    'ipc' {
        $pipe = [IO.Pipes.NamedPipeClientStream]::new('.', [IO.File]::ReadAllText('pipe'), 'InOut')
        try { $pipe.Connect(1000) }
        catch [TimeoutException] { exit 0 }
        catch [UnauthorizedAccessException] { exit 0 }
        $pipe.Dispose()
        exit 18
    }
    default { exit 19 }
}
exit 0
