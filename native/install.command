#!/bin/sh
# Double-click to install the local program.
exec /usr/bin/python3 -IB "$(dirname "$0")/install.py" "$@"
