# SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
# SPDX-License-Identifier: Apache-2.0

set -eu
case "$1" in
  access)
    test "$(cat input)" = sample || exit 11
    test ! -r ../outside || exit 12
    test ! -r ../protected/data || exit 13
    if (printf no > forbidden) 2>/dev/null; then exit 14; fi
    test -z "${GHRAH_HOST_ONLY+x}" || exit 15
    cat input > out/result
    test -w /tmp || exit 16
    test ! -r "$(cat temp-marker)" || exit 20
    for path in /etc/* /etc/.[!.]* /etc/..?*; do
        if test -e "$path" || test -L "$path"; then
            printf 'etc-visible\n'
            break
        fi
    done
    ;;
  streams)
    printf 'O%131071s' x
    printf 'E%131071s' y >&2
    exit 17
    ;;
  tree)
    (printf ready > out/ready; sleep 2; printf late > out/late) &
    wait
    ;;
  tcp|ipc)
    exec /usr/bin/python3 -I -B -c '
import socket, sys
from pathlib import Path
tcp = sys.argv[1] == "tcp"
address = ("127.0.0.1", int(Path("port").read_text())) if tcp else "test.sock"
try:
    with socket.socket(socket.AF_INET if tcp else socket.AF_UNIX) as s:
        s.settimeout(1)
        s.connect(address)
except OSError:
    sys.exit(0)
sys.exit(18)
' "$1"
    ;;
  *) exit 19 ;;
esac
