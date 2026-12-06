#!/usr/bin/env bash
# ==============================================================================
# Unified Installer for AllStarLink 3 (ASL3), asl3-update-nodelist,
# DVSwitch Server Suite, and DVSwitch Console (WebGUI)
#
# Target OS : Debian 13 (Trixie) & Debian 12 (Bookworm) — amd64 / arm64 / armhf
# Usage     : sudo bash install.sh [options]
# ==============================================================================
set -euo pipefail

# Defaults (override via CLI flags or environment variables)
REPO_URL="${REPO_URL:-https://github.com/shawpbx/DVSwitch-Console.git}"
REPO_BRANCH="${REPO_BRANCH:-main}"
INSTALL_DIR="${INSTALL_DIR:-/opt/dvswitch-webgui}"
CONSOLE_PORT="${CONSOLE_PORT:-8081}"

INSTALL_ASL3=1
INSTALL_DVSWITCH=1
INSTALL_CONSOLE=1
INSTALL_ANALOG_REFLECTOR=0
CONFIGURE_UFW=1

usage() {
  cat <<'EOF'
Usage: sudo bash install.sh [OPTIONS]

Installs AllStarLink 3 (asl3), asl3-update-nodelist, the DVSwitch Server suite
(MMDVM_Bridge, Analog_Bridge, md380-emu, YSF/P25/NXDN Gateways), and the
DVSwitch Console web interface with its systemd service.

Options:
  --repo <url>              Git repository URL for DVSwitch Console
                            (default: https://github.com/shawpbx/DVSwitch-Console.git)
  --branch <branch>         Git branch to install/update (default: main)
  --dir <path>              Install directory for DVSwitch Console
                            (default: /opt/dvswitch-webgui)
  --port <port>             Local HTTP port for DVSwitch Console (default: 8081)
  --with-analog-reflector   Also install optional analog-reflector package
  --skip-asl3               Skip AllStarLink 3 & asl3-update-nodelist installation
  --skip-dvswitch           Skip DVSwitch package installation
  --skip-console            Skip DVSwitch Console clone/build/service setup
  --skip-ufw                Do not add UFW firewall rules
  -h, --help                Show this help message and exit
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)
      REPO_URL="${2:?Missing value for --repo}"
      shift 2
      ;;
    --branch)
      REPO_BRANCH="${2:?Missing value for --branch}"
      shift 2
      ;;
    --dir)
      INSTALL_DIR="${2:?Missing value for --dir}"
      shift 2
      ;;
    --port)
      CONSOLE_PORT="${2:?Missing value for --port}"
      shift 2
      ;;
    --with-analog-reflector)
      INSTALL_ANALOG_REFLECTOR=1
      shift
      ;;
    --skip-asl3)
      INSTALL_ASL3=0
      shift
      ;;
    --skip-dvswitch)
      INSTALL_DVSWITCH=0
      shift
      ;;
    --skip-console)
      INSTALL_CONSOLE=0
      shift
      ;;
    --skip-ufw)
      CONFIGURE_UFW=0
      shift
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

# Validate port number
if ! [[ "${CONSOLE_PORT}" =~ ^[0-9]+$ ]] || (( CONSOLE_PORT < 1 || CONSOLE_PORT > 65535 )); then
  echo "[ERROR] Invalid --port value '${CONSOLE_PORT}' (expected 1-65535)." >&2
  exit 1
fi

# Require root privileges
if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Please run this installer as root (e.g. sudo bash $0)" >&2
  exit 1
fi

if [[ ! -r /etc/os-release ]]; then
  echo "[ERROR] Cannot read /etc/os-release. This installer requires Debian 12/13." >&2
  exit 1
fi

# shellcheck disable=SC1091
source /etc/os-release
OS_ID="${ID:-unknown}"
CODENAME="${VERSION_CODENAME:-unknown}"
ARCH="$(dpkg --print-architecture)"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

export DEBIAN_FRONTEND=noninteractive

log_step() {
  echo ""
  echo "=============================================================================="
  echo "==> $1"
  echo "=============================================================================="
}

echo "=============================================================================="
echo "  AllStarLink 3 + asl3-update-nodelist + DVSwitch + DVSwitch Console Installer"
echo "=============================================================================="
echo "  OS           : ${PRETTY_NAME:-${OS_ID}} (${CODENAME})"
echo "  Architecture : ${ARCH}"
echo "  Install Dir  : ${INSTALL_DIR}"
echo "  Console Port : ${CONSOLE_PORT}"
echo "  Components   : ASL3+Nodelist=$( [[ ${INSTALL_ASL3} -eq 1 ]] && echo yes || echo skip ), DVSwitch=$( [[ ${INSTALL_DVSWITCH} -eq 1 ]] && echo yes || echo skip ), Console=$( [[ ${INSTALL_CONSOLE} -eq 1 ]] && echo yes || echo skip )"
echo "=============================================================================="

if [[ "${OS_ID}" != "debian" && "${OS_ID}" != "raspbian" ]]; then
  echo "[WARN] Detected OS '${OS_ID}'. This script is designed for Debian 12 (bookworm) / Debian 13 (trixie)."
fi
if [[ "${CODENAME}" != "trixie" && "${CODENAME}" != "bookworm" ]]; then
  echo "[WARN] Detected codename '${CODENAME}'. Proceeding with Debian 12/13 compatible repositories."
fi

# ------------------------------------------------------------------------------
# Step 1: Base Prerequisites & Node.js 20+
# ------------------------------------------------------------------------------
log_step "Step 1/7: Installing base prerequisites & verifying Node.js 20+"

apt-get update -qq
apt-get install -y --no-install-recommends \
  ca-certificates curl git gnupg lsb-release jq procps iproute2 ufw openssl python3 sudo

install_nodejs_20() {
  local current_major=0
  if command -v node >/dev/null 2>&1; then
    current_major="$(node -v | sed -E 's/^v([0-9]+).*/\1/' || echo 0)"
  fi

  if (( current_major >= 20 )); then
    echo "    Node.js $(node -v) already meets >= v20 requirement."
  else
    # Debian 13 (Trixie) ships Node.js 20+ natively; check APT candidate first
    local apt_node_ver=""
    apt_node_ver="$(apt-cache policy nodejs 2>/dev/null | awk '/Candidate:/ {print $2}' || true)"
    local apt_major=0
    if [[ "${apt_node_ver}" =~ ^([0-9]+)\. ]]; then
      apt_major="${BASH_REMATCH[1]}"
    fi

    if (( apt_major >= 20 )); then
      echo "    Installing Debian native Node.js (${apt_node_ver})..."
      apt-get install -y nodejs
    else
      echo "    Debian repo Node.js (${apt_node_ver:-none}) is below v20; adding NodeSource Node.js 20 LTS repository..."
      install -d -m 0755 /etc/apt/keyrings
      curl -fsSL "https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key" \
        | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
      chmod 0644 /etc/apt/keyrings/nodesource.gpg
      cat > /etc/apt/sources.list.d/nodesource.sources <<'EOF'
Types: deb
URIs: https://deb.nodesource.com/node_20.x
Suites: nodistro
Components: main
Signed-By: /etc/apt/keyrings/nodesource.gpg
EOF
      apt-get update -qq
      apt-get install -y nodejs
    fi
  fi

  # NodeSource bundles npm inside nodejs; only install Debian's npm package if missing
  if ! command -v npm >/dev/null 2>&1; then
    apt-get install -y npm
  fi

  echo "    Using Node.js $(node -v) and npm $(npm -v)"
}

if [[ "${INSTALL_CONSOLE}" -eq 1 ]]; then
  install_nodejs_20
fi

# ------------------------------------------------------------------------------
# Step 2: armhf / qemu-user-static Compatibility for md380-emu on 64-bit Hosts
# ------------------------------------------------------------------------------
if [[ "${INSTALL_DVSWITCH}" -eq 1 ]]; then
  if [[ "${ARCH}" != "armhf" ]]; then
    log_step "Step 2/7: Enabling armhf / qemu-user-static compatibility for md380-emu on ${ARCH}"
    dpkg --add-architecture armhf
    apt-get update -qq
    apt-get install -y --no-install-recommends qemu-user-static binfmt-support libc6:armhf || \
      echo "[WARN] Optional armhf libc package skipped; continuing with available compatibility packages."
  else
    log_step "Step 2/7: Native armhf architecture detected (no emulation layer required)"
  fi
else
  log_step "Step 2/7: Skipping armhf compatibility (--skip-dvswitch)"
fi

# ------------------------------------------------------------------------------
# Step 3: Configure Official AllStarLink 3 & DVSwitch APT Repositories
# ------------------------------------------------------------------------------
log_step "Step 3/7: Configuring AllStarLink 3 & DVSwitch APT repositories"

if [[ "${INSTALL_ASL3}" -eq 1 ]]; then
  echo "    Adding official AllStarLink 3 (ASL3) APT repository..."
  ASL_REPO_DEB="${TMP_DIR}/asl-apt-repos.deb"
  if [[ "${CODENAME}" == "bookworm" ]]; then
    curl -fsSL "https://repo.allstarlink.org/public/asl-apt-repos.deb12_all.deb" -o "${ASL_REPO_DEB}"
    echo "    Downloaded Debian 12 (Bookworm) ASL3 repo package."
  elif curl -fsSL "https://repo.allstarlink.org/public/asl-apt-repos.deb13_all.deb" -o "${ASL_REPO_DEB}"; then
    echo "    Downloaded Debian 13 (Trixie) ASL3 repo package."
  else
    echo "[WARN] Debian 13 ASL3 repo package unavailable; falling back to Debian 12 ASL3 repo package."
    curl -fsSL "https://repo.allstarlink.org/public/asl-apt-repos.deb12_all.deb" -o "${ASL_REPO_DEB}"
  fi
  dpkg -i "${ASL_REPO_DEB}"
fi

if [[ "${INSTALL_DVSWITCH}" -eq 1 ]]; then
  echo "    Adding official DVSwitch APT repository..."
  install -d -m 0755 /usr/share/keyrings
  DVS_KEY_FILE="/usr/share/keyrings/dvswitch-keyring.gpg"
  DVS_EXPECTED_KEY_ID="72147EC1E788D4C3"

  curl -fsSL "http://dvswitch.org/DVSwitch_Repository/dvswitch-keyring.gpg" -o "${DVS_KEY_FILE}"
  chmod 0644 "${DVS_KEY_FILE}"

  if [[ "$(stat -c%s "${DVS_KEY_FILE}")" -lt 1000 ]]; then
    echo "[ERROR] Downloaded DVSwitch keyring is unexpectedly small; verify connectivity to dvswitch.org." >&2
    exit 1
  fi
  if ! gpg --show-keys "${DVS_KEY_FILE}" 2>/dev/null | grep -q "${DVS_EXPECTED_KEY_ID}"; then
    echo "[ERROR] DVSwitch GPG keyring verification failed (expected key ID ${DVS_EXPECTED_KEY_ID})." >&2
    exit 1
  fi
  echo "    Verified DVSwitch GPG keyring (${DVS_EXPECTED_KEY_ID})."

  # Remove legacy list files and stale metadata cache
  rm -f /etc/apt/sources.list.d/dvswitch.list /etc/apt/keyrings/dvswitch-archive-keyring.gpg /var/lib/apt/lists/dvswitch.org*

  if [[ "${ARCH}" == "armhf" ]]; then
    DVS_ARCHES="armhf"
  else
    DVS_ARCHES="${ARCH} armhf"
  fi

  cat > /etc/apt/sources.list.d/dvswitch.sources <<EOF
Types: deb
URIs: http://dvswitch.org/DVSwitch_Repository
Suites: bookworm
Components: hamradio
Architectures: ${DVS_ARCHES}
Signed-By: /usr/share/keyrings/dvswitch-keyring.gpg
EOF
fi

apt-get update --allow-releaseinfo-change -qq

# ------------------------------------------------------------------------------
# Step 4: Install AllStarLink 3 (asl3) & asl3-update-nodelist
# ------------------------------------------------------------------------------
if [[ "${INSTALL_ASL3}" -eq 1 ]]; then
  log_step "Step 4/7: Installing AllStarLink 3 (asl3) and asl3-update-nodelist"

  apt-get install -y \
    -o Dpkg::Options::="--force-confmiss" \
    -o Dpkg::Options::="--force-confold" \
    asl3 asl3-update-nodelist

  # Ensure core /etc/asterisk config files are present
  if [[ ! -f /etc/asterisk/asterisk.conf || ! -f /etc/asterisk/rpt.conf || ! -f /etc/asterisk/extensions.conf ]]; then
    echo "    Restoring missing /etc/asterisk/*.conf files via asl3-asterisk-config..."
    apt-get install -y --reinstall \
      -o Dpkg::Options::="--force-confmiss" \
      -o Dpkg::Options::="--force-confold" \
      asl3-asterisk-config asl3-asterisk asl3-asterisk-modules
  fi

  systemctl daemon-reload
  systemctl enable --now asterisk.service 2>/dev/null || true
  systemctl enable --now asl3-update-nodelist.timer 2>/dev/null || true
  systemctl start asl3-update-nodelist.service 2>/dev/null || true
else
  log_step "Step 4/7: Skipping AllStarLink 3 (--skip-asl3)"
fi

# ------------------------------------------------------------------------------
# Step 5: Install DVSwitch Server Suite
# ------------------------------------------------------------------------------
if [[ "${INSTALL_DVSWITCH}" -eq 1 ]]; then
  log_step "Step 5/7: Installing DVSwitch Suite (MMDVM_Bridge, Analog_Bridge, md380-emu, Gateways)"

  DVS_PACKAGES=(
    mmdvm-bridge
    analog-bridge
    md380-emu
    ysfgateway
    p25gateway
    nxdngateway
  )

  apt-get install -y --no-install-recommends "${DVS_PACKAGES[@]}" || {
    echo "[WARN] Direct package install hit a dependency mismatch; falling back to dvswitch-server metapackage..."
    apt-get install -y dvswitch-server
  }

  # Optional BrandMeister STFU client (non-fatal if absent from mirror)
  apt-get install -y --no-install-recommends stfu 2>/dev/null || \
    echo "    [INFO] Optional 'stfu' package skipped (can be installed later via: apt-get install -y stfu)"

  if [[ "${INSTALL_ANALOG_REFLECTOR}" -eq 1 ]]; then
    echo "    Installing optional Analog_Reflector..."
    apt-get install -y --no-install-recommends analog-reflector || apt-get install -y analog-reflector
    install -d -m 0755 /opt/Analog_Reflector /opt/Analog_Reflector/ssl /var/log/dvswitch
    if [[ ! -s /opt/Analog_Reflector/ssl/dvswitch.crt || ! -s /opt/Analog_Reflector/ssl/dvswitch.key ]]; then
      if [[ -x /opt/Analog_Reflector/ssl/mkcerts.sh ]]; then
        (cd /opt/Analog_Reflector/ssl && yes "" | bash ./mkcerts.sh >/dev/null 2>&1) || true
      fi
      if [[ ! -s /opt/Analog_Reflector/ssl/dvswitch.crt || ! -s /opt/Analog_Reflector/ssl/dvswitch.key ]]; then
        AR_HOST="$(hostname -s 2>/dev/null || hostname || echo dvswitch)"
        openssl req -x509 -newkey rsa:2048 -sha256 -days 825 -nodes \
          -keyout /opt/Analog_Reflector/ssl/dvswitch.key \
          -out /opt/Analog_Reflector/ssl/dvswitch.crt \
          -subj "/CN=${AR_HOST}" >/dev/null 2>&1 || true
      fi
      if [[ -s /opt/Analog_Reflector/ssl/dvswitch.crt && ! -s /opt/Analog_Reflector/ssl/dvswitch-ca.crt ]]; then
        cp -f /opt/Analog_Reflector/ssl/dvswitch.crt /opt/Analog_Reflector/ssl/dvswitch-ca.crt
      fi
      chmod 0644 /opt/Analog_Reflector/ssl/dvswitch.crt /opt/Analog_Reflector/ssl/dvswitch-ca.crt 2>/dev/null || true
      chmod 0600 /opt/Analog_Reflector/ssl/dvswitch.key 2>/dev/null || true
    fi
  fi

  install -d -m 0755 /var/lib/mmdvm /var/log/mmdvm /var/log/dvswitch
else
  log_step "Step 5/7: Skipping DVSwitch Suite (--skip-dvswitch)"
fi

# ------------------------------------------------------------------------------
# Step 6: Install / Update & Build DVSwitch Console
# ------------------------------------------------------------------------------
if [[ "${INSTALL_CONSOLE}" -eq 1 ]]; then
  log_step "Step 6/7: Installing & building DVSwitch Console in ${INSTALL_DIR}"

  if [[ -d "${INSTALL_DIR}/.git" ]]; then
    echo "    Existing Git checkout detected in ${INSTALL_DIR}; updating branch '${REPO_BRANCH}'..."
    git -C "${INSTALL_DIR}" fetch --all --prune
    git -C "${INSTALL_DIR}" checkout "${REPO_BRANCH}" 2>/dev/null || true
    git -C "${INSTALL_DIR}" pull --ff-only origin "${REPO_BRANCH}" || \
      echo "[WARN] Fast-forward pull skipped (local modifications present in ${INSTALL_DIR}); building existing checkout."
  elif [[ -f "${INSTALL_DIR}/package.json" && -f "${INSTALL_DIR}/server.ts" ]]; then
    echo "    Existing DVSwitch Console directory found in ${INSTALL_DIR}; keeping files and rebuilding."
  else
    mkdir -p "$(dirname "${INSTALL_DIR}")"
    rm -rf "${INSTALL_DIR}"
    git clone --branch "${REPO_BRANCH}" "${REPO_URL}" "${INSTALL_DIR}"
  fi

  echo "    Installing Node.js dependencies (npm install)..."
  npm --prefix "${INSTALL_DIR}" install

  echo "    Building DVSwitch Console production frontend (npm run build)..."
  npm --prefix "${INSTALL_DIR}" run build

  # ----------------------------------------------------------------------------
  # Step 7: Create & Start dvswitch-webgui.service + UFW Rules
  # ----------------------------------------------------------------------------
  log_step "Step 7/7: Configuring dvswitch-webgui.service & firewall rules"

  cat > /etc/systemd/system/dvswitch-webgui.service <<EOF
[Unit]
Description=DVSwitch Debian 13 WebGUI Console
After=network-online.target mmdvm_bridge.service asterisk.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
Environment=NODE_ENV=production
Environment=PORT=${CONSOLE_PORT}
Environment=DVSWITCH_LIVE_MODE=true
ExecStart=${INSTALL_DIR}/node_modules/.bin/tsx ${INSTALL_DIR}/server.ts
Restart=on-failure
RestartSec=3
User=root

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable --now dvswitch-webgui.service
  systemctl restart dvswitch-webgui.service
else
  log_step "Step 6-7/7: Skipping DVSwitch Console (--skip-console)"
fi

# Optional UFW rules (only added when UFW is installed and active)
if [[ "${CONFIGURE_UFW}" -eq 1 ]] && command -v ufw >/dev/null 2>&1; then
  if ufw status 2>/dev/null | grep -qi "^Status: active"; then
    echo "    Active UFW firewall detected; opening required service ports..."
    if [[ "${INSTALL_CONSOLE}" -eq 1 ]]; then
      ufw allow "${CONSOLE_PORT}/tcp" comment "DVSwitch WebGUI Console" >/dev/null || true
    fi
    if [[ "${INSTALL_ASL3}" -eq 1 ]]; then
      ufw allow 4569/udp comment "AllStarLink 3 IAX2" >/dev/null || true
    fi
  else
    echo "    UFW is installed but inactive; skipping automatic firewall rule changes."
  fi
fi

# ------------------------------------------------------------------------------
# Installation Summary
# ------------------------------------------------------------------------------
HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo '127.0.0.1')"
[[ -z "${HOST_IP}" ]] && HOST_IP="127.0.0.1"

echo ""
echo "=============================================================================="
echo "  Installation Complete!"
echo "=============================================================================="
if [[ "${INSTALL_ASL3}" -eq 1 ]]; then
  echo "  AllStarLink 3        : $(systemctl is-active asterisk.service 2>/dev/null || echo 'installed')"
  echo "  ASL3 Nodelist Timer  : $(systemctl is-active asl3-update-nodelist.timer 2>/dev/null || echo 'installed')"
fi
if [[ "${INSTALL_DVSWITCH}" -eq 1 ]]; then
  echo "  DVSwitch Binaries    : /opt/MMDVM_Bridge, /opt/Analog_Bridge, /usr/bin/md380-emu"
fi
if [[ "${INSTALL_CONSOLE}" -eq 1 ]]; then
  echo "  DVSwitch Console     : $(systemctl is-active dvswitch-webgui.service 2>/dev/null || echo 'installed')"
  echo "  WebGUI URL           : http://${HOST_IP}:${CONSOLE_PORT}"
  echo ""
  echo "  Next Steps:"
  echo "    1. Open http://${HOST_IP}:${CONSOLE_PORT} in your browser."
  echo "    2. Create your Console Admin account and complete Station Identity setup."
  echo "    3. Configure your AllStarLink 3 nodes and DVSwitch bridges from the WebGUI."
  echo "    4. (Optional) Enable Port-443 HTTPS via Caddy under Advanced Settings -> Modules & Portal."
fi
echo "=============================================================================="
