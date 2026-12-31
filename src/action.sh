#!/bin/sh
set -eu
exec "${HERDR_BIN_PATH:-herdr}" plugin pane open \
  --plugin clusterbase.sandbox --entrypoint terminal --focus \
  --env "CLUSTERBASE_TERMINAL_ACTION=${HERDR_PLUGIN_ACTION_ID:?missing Herdr action}"
