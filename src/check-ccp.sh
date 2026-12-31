#!/bin/sh
# Herdr runs this before replacing a working installation. Help never opens a pane.
if ! ccp --context production sbx open --herdr-pane --help >/dev/null 2>&1; then
  echo 'This plugin needs CCP with the built-in Sandbox launcher. Update CCP or install with --ref v0.11.0.' >&2
  exit 1
fi
