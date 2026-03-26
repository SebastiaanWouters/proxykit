#!/usr/bin/env bash
set -euo pipefail

REPOSITORY="${PROXYKIT_REPOSITORY:-sebastiaanwouters/proxykit}"
INSTALL_DIR="${PROXYKIT_INSTALL_DIR:-${HOME}/.local/bin}"
REQUESTED_VERSION="${PROXYKIT_VERSION:-}"
CURL_BIN="${CURL_BIN:-curl}"
TMP_DIR=""

log() {
  printf '%s\n' "$*"
}

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || fail "Missing required command: $1"
}

cleanup() {
  if [[ -n "${TMP_DIR:-}" && -d "${TMP_DIR}" ]]; then
    rm -rf -- "${TMP_DIR}"
    TMP_DIR=""
  fi
}

latest_tag() {
  local latest_url effective_url

  latest_url="https://github.com/${REPOSITORY}/releases/latest"
  effective_url="$(${CURL_BIN} -fsSLI -o /dev/null -w '%{url_effective}' "${latest_url}")"
  printf '%s\n' "${effective_url##*/}"
}

normalize_tag() {
  local version="${1}"

  if [[ -z "${version}" ]]; then
    latest_tag
    return
  fi

  if [[ "${version}" == v* ]]; then
    printf '%s\n' "${version}"
    return
  fi

  printf 'v%s\n' "${version}"
}

archive_sha256() {
  local path="${1}"

  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${path}" | awk '{print $1}'
    return
  fi

  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "${path}" | awk '{print $1}'
    return
  fi

  fail "Missing checksum tool: sha256sum or shasum"
}

main() {
  local os arch tag asset_base archive_name archive_path checksums_path archive_url checksums_url
  local expected_sha actual_sha installed_path extracted_binary path_hint

  need_cmd "${CURL_BIN}"
  need_cmd tar
  need_cmd mktemp
  need_cmd install
  need_cmd uname

  os="$(uname -s)"
  arch="$(uname -m)"

  [[ "${os}" == "Linux" ]] || fail "proxykit install script currently supports Linux only"

  case "${arch}" in
    x86_64|amd64)
      arch="x64"
      ;;
    *)
      fail "proxykit install script currently supports linux-x64 only (detected ${arch})"
      ;;
  esac

  tag="$(normalize_tag "${REQUESTED_VERSION}")"
  asset_base="proxykit-${tag}-linux-${arch}"
  archive_name="${asset_base}.tar.gz"
  archive_url="https://github.com/${REPOSITORY}/releases/download/${tag}/${archive_name}"
  checksums_url="https://github.com/${REPOSITORY}/releases/download/${tag}/SHA256SUMS"

  TMP_DIR="$(mktemp -d)"
  trap cleanup EXIT INT TERM

  archive_path="${TMP_DIR}/${archive_name}"
  checksums_path="${TMP_DIR}/SHA256SUMS"

  log "Installing proxykit ${tag} for linux-${arch}"
  log "Downloading ${archive_url}"
  "${CURL_BIN}" -fsSL "${archive_url}" -o "${archive_path}"
  "${CURL_BIN}" -fsSL "${checksums_url}" -o "${checksums_path}"

  expected_sha="$(awk -v target="${archive_name}" '$2 == target { print $1 }' "${checksums_path}")"
  [[ -n "${expected_sha}" ]] || fail "Could not find checksum for ${archive_name}"

  actual_sha="$(archive_sha256 "${archive_path}")"
  [[ "${actual_sha}" == "${expected_sha}" ]] || fail "Checksum mismatch for ${archive_name}"

  mkdir -p "${INSTALL_DIR}"
  tar -xzf "${archive_path}" -C "${TMP_DIR}"

  extracted_binary="${TMP_DIR}/${asset_base}/proxykit"
  [[ -f "${extracted_binary}" ]] || fail "Expected binary not found in archive: ${extracted_binary}"

  installed_path="${INSTALL_DIR}/proxykit"
  install -m 0755 "${extracted_binary}" "${installed_path}"

  log "Installed proxykit to ${installed_path}"

  if [[ ":${PATH}:" != *":${INSTALL_DIR}:"* ]]; then
    path_hint="export PATH=\"${INSTALL_DIR}:\$PATH\""
    log "${INSTALL_DIR} is not on PATH"
    log "Add it with: ${path_hint}"
  fi

  log "Run: ${installed_path} --version"
}

main "$@"
