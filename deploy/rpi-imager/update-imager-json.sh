#!/usr/bin/env bash
# ==============================================================================
# Update Raspberry Pi Imager v4 Custom Repository JSON (dvswitch-os-list.json)
#
# Computes exact uncompressed (`extract_size`, `extract_sha256`) and compressed
# (`image_download_size`, `image_download_sha256`) metadata required by
# Raspberry Pi Imager from a built `.img.xz` release artifact and updates both
# `deploy/rpi-imager/dvswitch-os-list.json` and `public/rpi-imager.json`.
#
# Usage:
#   bash deploy/rpi-imager/update-imager-json.sh \
#     --image ./dvswitch-console-debian13-arm64.img.xz \
#     --url https://github.com/shawpbx/DVSwitch-Console/releases/download/v1.0.0/dvswitch-console-debian13-arm64.img.xz \
#     --entry 0
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
JSON_DEPLOY="${SCRIPT_DIR}/dvswitch-os-list.json"
JSON_PUBLIC="${ROOT_DIR}/public/rpi-imager.json"

IMAGE_PATH=""
DOWNLOAD_URL=""
ENTRY_INDEX="0"
RELEASE_DATE="$(date +%Y-%m-%d)"

usage() {
  cat <<'EOF'
Usage: bash deploy/rpi-imager/update-imager-json.sh --image <path.img.xz> --url <https://...> [options]

Options:
  --image <file>   Path to the compressed .img.xz Raspberry Pi image (required)
  --url <url>      Public HTTPS download URL for the .img.xz file (required)
  --entry <index>  Zero-based index in os_list[] to update (default: 0)
  --date <YYYY-MM-DD>
                   Release date override (default: today's UTC/local date)
  -h, --help       Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --image)
      IMAGE_PATH="${2:?Missing value for --image}"
      shift 2
      ;;
    --url)
      DOWNLOAD_URL="${2:?Missing value for --url}"
      shift 2
      ;;
    --entry)
      ENTRY_INDEX="${2:?Missing value for --entry}"
      shift 2
      ;;
    --date)
      RELEASE_DATE="${2:?Missing value for --date}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ -z "${IMAGE_PATH}" || -z "${DOWNLOAD_URL}" ]]; then
  echo "[ERROR] Both --image and --url are required." >&2
  usage >&2
  exit 1
fi

if [[ ! -f "${IMAGE_PATH}" ]]; then
  echo "[ERROR] Image file not found: ${IMAGE_PATH}" >&2
  exit 1
fi

if ! [[ "${DOWNLOAD_URL}" =~ ^https?:// ]]; then
  echo "[ERROR] --url must start with https:// or http://" >&2
  exit 1
fi

if ! [[ "${ENTRY_INDEX}" =~ ^[0-9]+$ ]]; then
  echo "[ERROR] --entry must be a non-negative integer." >&2
  exit 1
fi

for cmd in jq xz sha256sum stat; do
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "[ERROR] Required command '${cmd}' is not installed." >&2
    exit 1
  fi
done

echo "==> Calculating compressed size & SHA-256 for ${IMAGE_PATH}..."
DOWNLOAD_SIZE="$(stat -c%s "${IMAGE_PATH}" 2>/dev/null || stat -f%z "${IMAGE_PATH}")"
DOWNLOAD_SHA256="$(sha256sum "${IMAGE_PATH}" | awk '{print $1}')"

echo "==> Streaming decompression to calculate extract_size & extract_sha256 (this may take a moment)..."
TMP_OUT="$(mktemp)"
trap 'rm -f "${TMP_OUT}"' EXIT

EXTRACT_SIZE="$(xz -dc "${IMAGE_PATH}" | tee >(sha256sum | awk '{print $1}' > "${TMP_OUT}") | wc -c | tr -d '[:space:]')"
EXTRACT_SHA256="$(cat "${TMP_OUT}")"

echo "    release_date          : ${RELEASE_DATE}"
echo "    image_download_size   : ${DOWNLOAD_SIZE} bytes"
echo "    image_download_sha256 : ${DOWNLOAD_SHA256}"
echo "    extract_size          : ${EXTRACT_SIZE} bytes"
echo "    extract_sha256        : ${EXTRACT_SHA256}"

TMP_JSON="$(mktemp)"
jq \
  --argjson idx "${ENTRY_INDEX}" \
  --arg url "${DOWNLOAD_URL}" \
  --arg date "${RELEASE_DATE}" \
  --argjson dl_size "${DOWNLOAD_SIZE}" \
  --arg dl_sha "${DOWNLOAD_SHA256}" \
  --argjson ex_size "${EXTRACT_SIZE}" \
  --arg ex_sha "${EXTRACT_SHA256}" \
  '.os_list[$idx].url = $url
   | .os_list[$idx].release_date = $date
   | .os_list[$idx].image_download_size = $dl_size
   | .os_list[$idx].image_download_sha256 = $dl_sha
   | .os_list[$idx].extract_size = $ex_size
   | .os_list[$idx].extract_sha256 = $ex_sha' \
  "${JSON_DEPLOY}" > "${TMP_JSON}"

mv "${TMP_JSON}" "${JSON_DEPLOY}"
cp "${JSON_DEPLOY}" "${JSON_PUBLIC}"

echo "==> Updated:"
echo "    - ${JSON_DEPLOY}"
echo "    - ${JSON_PUBLIC}"
echo "==> Test with: rpi-imager --repo https://raw.githubusercontent.com/shawpbx/DVSwitch-Console/main/deploy/rpi-imager/dvswitch-os-list.json"
