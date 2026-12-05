#!/usr/bin/env bash
# 把 Image Studio.app 打成压缩的 dmg：打开后把应用拖到旁边的「应用程序」快捷方式上
# 就装好了。zip 仍由发版流程另外生成，给应用内更新用。
#
#   bash scripts/build-macos-dmg.sh "image-studio/build/bin/Image Studio.app" dist/image-studio-<版本>-macos-universal.dmg
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "usage: $0 <path/to/Image Studio.app> <output.dmg>" >&2
  exit 1
fi

APP_PATH="${1%/}"
OUT_PATH="$2"
VOLUME_NAME="Image Studio"

if [[ ! -d "$APP_PATH" ]]; then
  echo "missing app bundle: $APP_PATH" >&2
  exit 1
fi

STAGING_DIR="$(mktemp -d "${TMPDIR:-/tmp}/image-studio-dmg.XXXXXX")"
cleanup() {
  rm -rf "$STAGING_DIR"
}
trap cleanup EXIT

# ditto 保留应用包里的权限、符号链接和签名。
ditto "$APP_PATH" "$STAGING_DIR/$(basename "$APP_PATH")"
ln -s /Applications "$STAGING_DIR/Applications"

mkdir -p "$(dirname "$OUT_PATH")"
rm -f "$OUT_PATH"

# CI 机器上 hdiutil 偶尔报 "Resource busy"，重试几次。
for attempt in 1 2 3; do
  if hdiutil create -volname "$VOLUME_NAME" -srcfolder "$STAGING_DIR" -fs HFS+ -format UDZO -imagekey zlib-level=9 -ov "$OUT_PATH"; then
    break
  fi
  if [[ "$attempt" -eq 3 ]]; then
    echo "hdiutil create failed after $attempt attempts" >&2
    exit 1
  fi
  sleep $((attempt * 3))
done

hdiutil verify "$OUT_PATH" >/dev/null
echo "$OUT_PATH"
