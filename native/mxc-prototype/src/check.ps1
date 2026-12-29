# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

$ErrorActionPreference = 'Stop'
switch ($env:GHRAH_CASE) {
    'access' {
        if ([IO.File]::ReadAllText('input') -ne 'sample') { exit 11 }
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
        foreach ($a in @('-NoLogo','-NoProfile','-NonInteractive','-Command',
            '[IO.File]::WriteAllText(''out\ready'', ''ready''); Start-Sleep 2; [IO.File]::WriteAllText(''out\late'', ''late'')')) {
            $child.ArgumentList.Add($a)
        }
        $p = [Diagnostics.Process]::Start($child)
        $p.WaitForExit()
        exit $p.ExitCode
    }
    'tcp' {
        $port = [int][IO.File]::ReadAllText('port')
        try { $c = [Net.Sockets.TcpClient]::new('127.0.0.1', $port) }
        catch [Net.Sockets.SocketException] { exit 0 }
        $c.Dispose()
        exit 18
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
