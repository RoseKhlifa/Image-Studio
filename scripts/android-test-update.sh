#!/bin/sh
# Serve a signed disposable update on the development machine only.
set -eu
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cp "$1" "$dir/update.apk"
key=$2
size=$(wc -c < "$dir/update.apk")
hash=$(shasum -a 256 "$dir/update.apk" | cut -d' ' -f1)
cat > "$dir/manifest.json" <<JSON
{"schema":1,"product":"image-studio","channel":"stable","version":"0.1.6-debug","tag":"v0.1.6-debug","notes":"本地更新验证","pubDate":"2026-01-01T00:00:00Z","releasePage":"http://127.0.0.1:18765/","mirrors":["http://127.0.0.1:18765/"],"files":{"android":{"name":"update.apk","size":$size,"sha256":"$hash"}}}
JSON
openssl dgst -sha256 -sign "$key" "$dir/manifest.json" | openssl base64 -A > "$dir/manifest.json.sig"
python3 -m http.server 18765 --bind 127.0.0.1 --directory "$dir"
