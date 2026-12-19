#!/usr/bin/env bash
# ==============================================================================
# Unified Installer for AllStarLink 3 (ASL3), asl3-update-nodelist,
# DVSwitch Server Suite, and DVSwitch Console (WebGUI)
#
# Target OS : Debian 13 (Trixie) & Debian 12 (Bookworm) — amd64 / arm64 / armhf
# Important : This installer is intended strictly for a fresh installation on a
#             Raspberry Pi 4/5, PC, or cloud server running Debian 12/13. Do not
#             run it over an existing AllStarLink 3 (ASL3) and/or DVSwitch
#             installation. HamVoIP is not supported.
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
INSTALL_WEATHER_ALERTS=1
INSTALL_ANNOUNCEMENTS=1
INSTALL_SYNC=1
INSTALL_BACKUPS_REMOTE=1
INSTALL_PBX=1
INSTALL_CONSOLE=1
INSTALL_ANALOG_REFLECTOR=0
CONFIGURE_UFW=1
NON_INTERACTIVE=0
CONSOLE_ONLY_INSTALL=0

usage() {
  cat <<'EOF'
Usage: sudo bash install.sh [OPTIONS]

Interactive unified installer for AllStarLink 3 (asl3), DVSwitch Server suite
(MMDVM_Bridge, Analog_Bridge, md380-emu, YSF/P25/NXDN Gateways), and DVSwitch
Console with selectable modules. Any module skipped during installation can be
installed later from the WebUI under Advanced Settings -> Systems Installer.

Options:
  --repo <url>              Git repository URL for DVSwitch Console
                            (default: https://github.com/shawpbx/DVSwitch-Console.git)
  --branch <branch>         Git branch to install/update (default: main)
  --dir <path>              Install directory for DVSwitch Console
                            (default: /opt/dvswitch-webgui)
  --port <port>             Local HTTP port for DVSwitch Console (default: 8081)
  --console-only            Install only the DVSwitch WebUI Console (+ NetworkManager
                            and open Auto-AP setup hotspot); pick ASL3, DVSwitch, and
                            optional modules after first login in Systems Installer
  --with-analog-reflector   Also install optional analog-reflector package
  --skip-asl3               Skip AllStarLink 3 & asl3-update-nodelist installation
  --skip-dvswitch           Skip DVSwitch package installation
  --skip-weather-alerts     Skip Weather Alerts module
  --skip-announcements      Skip Announcements (TTS) module
  --skip-sync               Skip Master/Remote Sync module
  --skip-backups-remote     Skip Backups & Remote Control module
  --skip-pbx                Skip Internal PBX (Local SIP Extensions — No PSTN) module
  --skip-console            Skip DVSwitch Console clone/build/service setup
  --skip-ufw                Do not add UFW firewall rules
  -y, --yes, --non-interactive
                            Run without interactive prompts using defaults/CLI flags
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
    --console-only)
      CONSOLE_ONLY_INSTALL=1
      INSTALL_ASL3=0
      INSTALL_DVSWITCH=0
      INSTALL_WEATHER_ALERTS=0
      INSTALL_ANNOUNCEMENTS=0
      INSTALL_SYNC=0
      INSTALL_BACKUPS_REMOTE=0
      INSTALL_PBX=0
      INSTALL_ANALOG_REFLECTOR=0
      INSTALL_CONSOLE=1
      shift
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
    --skip-weather-alerts)
      INSTALL_WEATHER_ALERTS=0
      shift
      ;;
    --skip-announcements)
      INSTALL_ANNOUNCEMENTS=0
      shift
      ;;
    --skip-sync)
      INSTALL_SYNC=0
      shift
      ;;
    --skip-backups-remote)
      INSTALL_BACKUPS_REMOTE=0
      shift
      ;;
    --skip-pbx)
      INSTALL_PBX=0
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
    -y|--yes|--non-interactive)
      NON_INTERACTIVE=1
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

# Interactive Yes/No (Install / Skip) module prompt helper
ask_yes_no() {
  local prompt_label="$1"
  local default_val="$2" # 1 = Yes (Install), 0 = No (Skip)
  local hint="[Y/n]"
  if [[ "${default_val}" -eq 0 ]]; then
    hint="[y/N]"
  fi

  local answer=""
  while true; do
    if [[ -r /dev/tty ]]; then
      printf "  %s %s: " "${prompt_label}" "${hint}" > /dev/tty
      IFS= read -r answer < /dev/tty || answer=""
    else
      printf "  %s %s: " "${prompt_label}" "${hint}"
      IFS= read -r answer || answer=""
    fi

    # Trim surrounding whitespace and lowercase
    answer="$(printf '%s' "${answer}" | tr '[:upper:]' '[:lower:]' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
    if [[ -z "${answer}" ]]; then
      return $(( default_val == 1 ? 0 : 1 ))
    fi
    case "${answer}" in
      y|yes|i|install)
        return 0
        ;;
      n|no|s|skip)
        return 1
        ;;
      *)
        if [[ -r /dev/tty ]]; then
          echo "    Please answer y (Yes / Install) or n (No / Skip)." > /dev/tty
        else
          echo "    Please answer y (Yes / Install) or n (No / Skip)."
        fi
        ;;
    esac
  done
}

prompt_modules() {
  echo ""
  echo "=============================================================================="
  echo "  Module Selection (Install / Skip)"
  echo "=============================================================================="
  echo "  Choose which modules to install now. Any skipped module can be installed"
  echo "  later in the WebUI under Advanced Settings -> Systems Installer."
  echo ""

  if ask_yes_no "1. Install AllStarLink 3 (Local Asterisk/app_rpt + nodelist)?" "${INSTALL_ASL3}"; then
    INSTALL_ASL3=1
  else
    INSTALL_ASL3=0
  fi

  if ask_yes_no "2. Install DVSwitch (MMDVM_Bridge, Analog_Bridge, md380-emu & Gateways)?" "${INSTALL_DVSWITCH}"; then
    INSTALL_DVSWITCH=1
  else
    INSTALL_DVSWITCH=0
  fi

  if ask_yes_no "3. Install Weather Alerts (Automated NWS CAP hazard TTS broadcasts)?" "${INSTALL_WEATHER_ALERTS}"; then
    INSTALL_WEATHER_ALERTS=1
  else
    INSTALL_WEATHER_ALERTS=0
  fi

  if ask_yes_no "4. Install Announcements (Scheduled & on-demand TTS voice announcements)?" "${INSTALL_ANNOUNCEMENTS}"; then
    INSTALL_ANNOUNCEMENTS=1
  else
    INSTALL_ANNOUNCEMENTS=0
  fi

  if ask_yes_no "5. Install Sync (Master/Remote multi-node configuration sync)?" "${INSTALL_SYNC}"; then
    INSTALL_SYNC=1
  else
    INSTALL_SYNC=0
  fi

  if ask_yes_no "6. Install Backups & Remote Control (Snapshots, restore & remote tunnel)?" "${INSTALL_BACKUPS_REMOTE}"; then
    INSTALL_BACKUPS_REMOTE=1
  else
    INSTALL_BACKUPS_REMOTE=0
  fi

  if ask_yes_no "7. Install Internal PBX (Local SIP Extensions — No PSTN)?" "${INSTALL_PBX}"; then
    INSTALL_PBX=1
  else
    INSTALL_PBX=0
  fi

  if [[ "${INSTALL_PBX}" -eq 1 && "${INSTALL_ASL3}" -eq 0 ]]; then
    echo ""
    echo "  [NOTE] Internal PBX uses local Asterisk/PJSIP provided by AllStarLink 3."
    if ask_yes_no "  Also install AllStarLink 3 now so local SIP extensions work immediately?" 1; then
      INSTALL_ASL3=1
    else
      echo "  [INFO] Continuing without AllStarLink 3; you can install it later in Systems Installer."
    fi
  fi
}

if [[ "${NON_INTERACTIVE}" -eq 0 ]] && { [[ -t 0 ]] || [[ -r /dev/tty ]]; }; then
  prompt_modules
elif [[ "${NON_INTERACTIVE}" -eq 0 ]]; then
  echo "[INFO] No interactive terminal detected; proceeding with default/CLI module selections."
fi

fmt_choice() {
  if [[ "$1" -eq 1 ]]; then
    echo "Install"
  else
    echo "Skip (install later in Systems Installer)"
  fi
}

echo ""
echo "=============================================================================="
echo "  AllStarLink 3 + DVSwitch + DVSwitch Console Installer"
echo "=============================================================================="
echo "  OS           : ${PRETTY_NAME:-${OS_ID}} (${CODENAME})"
echo "  Architecture : ${ARCH}"
echo "  Install Dir  : ${INSTALL_DIR}"
echo "  Console Port : ${CONSOLE_PORT}"
echo "  ----------------------------------------------------------------------------"
echo "  Selected Modules:"
echo "    1. AllStarLink 3            : $(fmt_choice "${INSTALL_ASL3}")"
echo "    2. DVSwitch                 : $(fmt_choice "${INSTALL_DVSWITCH}")"
echo "    3. Weather Alerts           : $(fmt_choice "${INSTALL_WEATHER_ALERTS}")"
echo "    4. Announcements            : $(fmt_choice "${INSTALL_ANNOUNCEMENTS}")"
echo "    5. Sync                     : $(fmt_choice "${INSTALL_SYNC}")"
echo "    6. Backups & Remote Control : $(fmt_choice "${INSTALL_BACKUPS_REMOTE}")"
echo "    7. Internal PBX (Local SIP) : $(fmt_choice "${INSTALL_PBX}")"
echo "    *  DVSwitch Console WebUI   : $( [[ ${INSTALL_CONSOLE} -eq 1 ]] && echo "Install" || echo "Skip" )"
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

if ! dpkg -s network-manager >/dev/null 2>&1 || ! command -v nmcli >/dev/null 2>&1; then
  echo "    NetworkManager not found — installing network-manager and dnsmasq-base..."
  apt-get update -qq
  apt-get install -y network-manager dnsmasq-base
else
  echo "    NetworkManager (network-manager) is already installed."
  if ! dpkg -s dnsmasq-base >/dev/null 2>&1; then
    apt-get install -y --no-install-recommends dnsmasq-base || true
  fi
fi
systemctl enable --now NetworkManager

# Default Automatic Access Point Fallback (Hotspot Mode) for first-time Wi-Fi setup
# Auto-AP: ON | SSID: DVSwitch-Console | Band: 2.4 GHz (bg) | Security: Open (No Password)
if command -v nmcli >/dev/null 2>&1; then
  WIFI_IFACE="$(nmcli -t -f DEVICE,TYPE device status 2>/dev/null | awk -F: '$2=="wifi" && $1!="" {print $1; exit}' || true)"
  if [[ -n "${WIFI_IFACE}" ]]; then
    while IFS=: read -r con_prio con_type con_name; do
      if [[ "${con_type}" == "802-11-wireless" && "${con_name}" != "dvswitch-fallback-ap" ]]; then
        if [[ -z "${con_prio}" || "${con_prio}" -lt 10 ]] 2>/dev/null; then
          nmcli connection modify id "${con_name}" connection.autoconnect-priority 10 >/dev/null 2>&1 || true
        fi
      fi
    done < <(nmcli -t -f AUTOCONNECT-PRIORITY,TYPE,NAME connection show 2>/dev/null || true)

    if ! nmcli -t -f NAME connection show 2>/dev/null | grep -Fxq "dvswitch-fallback-ap"; then
      echo "    Configuring default open Auto-AP fallback ('DVSwitch-Console', 2.4 GHz, 10.42.0.1/24) on ${WIFI_IFACE}..."
      nmcli connection add type wifi ifname "${WIFI_IFACE}" con-name dvswitch-fallback-ap autoconnect yes ssid DVSwitch-Console >/dev/null 2>&1 && \
      nmcli connection modify id dvswitch-fallback-ap \
        connection.autoconnect yes \
        connection.autoconnect-priority -100 \
        connection.autoconnect-retries 0 \
        802-11-wireless.mode ap \
        802-11-wireless.band bg \
        802-11-wireless.channel 6 \
        ipv4.method shared \
        ipv4.addresses 10.42.0.1/24 \
        ipv6.method disabled >/dev/null 2>&1 || \
        echo "[WARN] Could not pre-configure dvswitch-fallback-ap profile; configure it in Advanced Settings -> Network."
      nmcli radio wifi on >/dev/null 2>&1 || true
    fi
  fi
fi

if [[ "${INSTALL_WEATHER_ALERTS}" -eq 1 || "${INSTALL_ANNOUNCEMENTS}" -eq 1 ]]; then
  echo "    Installing audio conversion tools (sox, ffmpeg) for Weather Alerts / Announcements..."
  apt-get install -y --no-install-recommends sox ffmpeg || \
    echo "[WARN] Optional audio utilities (sox/ffmpeg) skipped; can be installed later."
fi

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
  log_step "Step 2/7: Skipping armhf compatibility (DVSwitch skipped)"
fi

# ------------------------------------------------------------------------------
# Step 3: Configure Official AllStarLink 3 & DVSwitch APT Repositories
# ------------------------------------------------------------------------------
if [[ "${INSTALL_ASL3}" -eq 1 || "${INSTALL_DVSWITCH}" -eq 1 ]]; then
  log_step "Step 3/7: Configuring AllStarLink 3 & DVSwitch APT repositories"
else
  log_step "Step 3/7: Skipping AllStarLink 3 & DVSwitch APT repositories (both skipped)"
fi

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

if [[ "${INSTALL_ASL3}" -eq 1 || "${INSTALL_DVSWITCH}" -eq 1 ]]; then
  apt-get update --allow-releaseinfo-change -qq
fi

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
  log_step "Step 4/7: Skipping AllStarLink 3 (can be installed later via Systems Installer)"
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
  log_step "Step 5/7: Skipping DVSwitch Suite (can be installed later via Systems Installer)"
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

  # Persist initial module selections for first-boot WebUI initialization
  bool_json() { [[ "$1" -eq 1 ]] && echo "true" || echo "false"; }
  if [[ "${INSTALL_ASL3}" -eq 0 && "${INSTALL_DVSWITCH}" -eq 0 ]]; then
    CONSOLE_ONLY_INSTALL=1
  fi
  cat > "${INSTALL_DIR}/install-modules.json" <<EOF
{
  "consoleOnly": $(bool_json "${CONSOLE_ONLY_INSTALL}"),
  "asl3": $(bool_json "${INSTALL_ASL3}"),
  "dvswitchAnalogBridges": $(bool_json "${INSTALL_DVSWITCH}"),
  "dvswitchReflectors": $(bool_json "${INSTALL_DVSWITCH}"),
  "weatherAlerts": $(bool_json "${INSTALL_WEATHER_ALERTS}"),
  "ttsAnnouncements": $(bool_json "${INSTALL_ANNOUNCEMENTS}"),
  "masterRemoteSync": $(bool_json "${INSTALL_SYNC}"),
  "backupRestore": $(bool_json "${INSTALL_BACKUPS_REMOTE}"),
  "remoteControl": $(bool_json "${INSTALL_BACKUPS_REMOTE}"),
  "pbx": $(bool_json "${INSTALL_PBX}"),
  "installedAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
}
EOF
  echo "    Saved initial module selection manifest to ${INSTALL_DIR}/install-modules.json"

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
echo "  Modules Summary:"
echo "    - AllStarLink 3            : $( [[ ${INSTALL_ASL3} -eq 1 ]] && echo "Installed ($(systemctl is-active asterisk.service 2>/dev/null || echo 'ready'))" || echo "Skipped" )"
echo "    - DVSwitch                 : $( [[ ${INSTALL_DVSWITCH} -eq 1 ]] && echo "Installed (/opt/MMDVM_Bridge, /opt/Analog_Bridge)" || echo "Skipped" )"
echo "    - Weather Alerts           : $( [[ ${INSTALL_WEATHER_ALERTS} -eq 1 ]] && echo "Enabled" || echo "Skipped" )"
echo "    - Announcements            : $( [[ ${INSTALL_ANNOUNCEMENTS} -eq 1 ]] && echo "Enabled" || echo "Skipped" )"
echo "    - Sync                     : $( [[ ${INSTALL_SYNC} -eq 1 ]] && echo "Enabled" || echo "Skipped" )"
echo "    - Backups & Remote Control : $( [[ ${INSTALL_BACKUPS_REMOTE} -eq 1 ]] && echo "Enabled" || echo "Skipped" )"
echo "    - Internal PBX (Local SIP) : $( [[ ${INSTALL_PBX} -eq 1 ]] && echo "Enabled" || echo "Skipped" )"
if [[ "${INSTALL_CONSOLE}" -eq 1 ]]; then
  echo ""
  echo "  DVSwitch Console     : $(systemctl is-active dvswitch-webgui.service 2>/dev/null || echo 'installed')"
  echo "  WebGUI URL           : http://${HOST_IP}:${CONSOLE_PORT}"
  echo ""
  echo "  Next Steps:"
  echo "    1. Open http://${HOST_IP}:${CONSOLE_PORT} in your browser."
  echo "    2. Create your Console Admin account and complete Station Identity setup."
  echo "    3. Configure your active modules from the WebGUI."
  echo "    4. Any skipped modules can be installed later under Advanced Settings -> Systems Installer."
  echo "    5. (Optional) Enable Port-443 HTTPS via Caddy under Advanced Settings -> Modules & Portal."
fi
echo "=============================================================================="
