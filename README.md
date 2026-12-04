# DVSwitch Debian 13 Console

A web-based configuration console, live USRP audio stream monitor, and automated **Debian 13 (Trixie)** installer for **DVSwitch** digital voice bridges (`MMDVM_Bridge`, multi-instance `Analog_Bridge`, `md380-emu`, `YSFGateway`, `P25Gateway`, `NXDNGateway`, `Analog_Reflector`, optional `P25Reflector` and `YSFReflector`) with optional local **AllStarLink 3 (ASL3)** service installation and **Remote AllStarLink** USRP support.

Default WebGUI port: **`8081`**

---

## Features

- **Operator Login & Multi-User CLI Management**: Password-protected WebGUI with salted `scrypt` password storage (`dvswitch-users.json`), in-memory Bearer sessions, mandatory first-run **Station ID** onboarding, and a command-line utility (`npm run users`) to reset admin credentials, add users, change passwords, or delete accounts.
- **Station Identity & Auto-Lookup**: Configure Callsign, DMR ID, NXDN ID, Repeater Suffix, YSF Suffix, and Grid Square—with automatic RadioID.net DMR/NXDN lookup by callsign and Zip/Postal Code lookup for Maidenhead Grid Square & coordinates.
- **Multi-Instance `Analog_Bridge` & Per-Mode Services**: Run independent `Analog_Bridge-<slug>.ini`, `mmdvm_bridge-<slug>.ini`, and `YSFGateway-<slug>.ini` profiles via systemd template units (`analog_bridge@<slug>.service`, `mmdvm_bridge@<slug>.service`, `ysfgateway@<slug>.service`) with auto-generated non-colliding USRP/TLV ports, Local ASL3 node selection, and **Disable / Enable** controls that immediately stop disabled instances.
- **Per-Instance Live Audio Monitor & Last Heard**: Dedicated Audio Monitor tab per `Analog_Bridge` instance featuring real-time PCM oscilloscope, Web Audio monitoring, RX/TX gain & AGC staging, and **Last Heard Activity** parsed live from `/var/log/mmdvm/MMDVM_Bridge*.log` (enriched with `DMRIds.dat`).
- **Local AllStarLink 3 (ASL3) & EchoLink Configuration**: Manage multiple Local ASL3 nodes and EchoLink settings under **Advanced Settings → ASL Configuration** while targeting either Local ASL3 (`127.0.0.1`) or any Remote AllStarLink server per bridge.
- **Systems Installer (Debian 13 Trixie)**: Generates and runs a Trixie-safe installer with DEB822 `/usr/share/keyrings/` repositories, `armhf` / `qemu-user-static` multiarch support for `md380-emu`, optional **DVSwitch `P25Reflector`** (`p25reflector`), optional **`YSFReflector`** compiled from `g4klx/YSFClients`, optional Local ASL3 + Allmon3, and UFW firewall rules.
- **Services, Logs & One-Click Host File Sync**: Start, stop, and restart systemd services, inspect journals, and click **Update All Host Files** to download and sync `DMR_Hosts.txt`, `YSFHosts.txt`, `P25Hosts.txt`, and `NXDNHosts.txt` directly into `/var/lib/mmdvm/`.

---

## Requirements

- **OS**: Debian 13 (Trixie) — `amd64`, `arm64`, or `armhf`
- **Debian Installer Components**: Select **SSH server** and **standard system utilities** during Debian 13 installation
- **Privileges**: `root` or `sudo` access (required for APT installation, writing `/opt/*`, `/etc/asterisk/rpt.d/*`, `/var/lib/mmdvm/*`, and managing `systemd` units)
- **Runtime**: Node.js 20+, npm, and Python 3
- **Raspberry Pi 4 / Pi 5 Hardware Guide**: See [RASPBERRY_PI_REQUIREMENTS.md](./RASPBERRY_PI_REQUIREMENTS.md) for recommended CPU, RAM, swap, storage, and 64-bit OS setup.

---

## Installing DVSwitch Console on Debian 13

### 0. Install `sudo` and Add a User (Fresh Debian 13 Install)

If you set a `root` password during Debian 13 installation, `sudo` is not installed by default. Switch to `root` and install it:

```bash
su -
apt-get update
apt-get install -y sudo
```

Add an existing user to the `sudo` group (replace `<username>` with your Linux username):

```bash
usermod -aG sudo <username>
```

*(If you need to create a new user first, run `adduser <username>` and then `usermod -aG sudo <username>`.)*

Exit the root shell and **log out and back in** (or reconnect via SSH) so the new `sudo` group membership takes effect:

```bash
exit
```

Verify `sudo` works:

```bash
sudo whoami
```

### 1. Install Prerequisites & Node.js

```bash
sudo apt-get update
sudo apt-get install -y git curl ca-certificates gnupg python3 nodejs
command -v npm >/dev/null 2>&1 || sudo apt-get install -y npm
```

> **Note:** If your system uses the NodeSource repository, the `nodejs` package already bundles `npm` and conflicts with Debian's separate `npm` package. Installing `nodejs` first avoids that conflict.

Verify Node.js (v20+) and npm are available:

```bash
node -v && npm -v
```

### 2. Clone the Repository into `/opt/dvswitch-webgui`

```bash
sudo mkdir -p /opt/dvswitch-webgui
sudo git clone https://github.com/shawpbx/DVSwitch-Console.git /opt/dvswitch-webgui
cd /opt/dvswitch-webgui
```

### 3. Install Dependencies & Build the Frontend

```bash
sudo npm install
sudo npm run build
```

### 4. Create the Systemd Service (Port 8081)

Create `/etc/systemd/system/dvswitch-webgui.service`:

```bash
sudo tee /etc/systemd/system/dvswitch-webgui.service > /dev/null << 'EOF'
[Unit]
Description=DVSwitch Debian 13 WebGUI Console
After=network-online.target mmdvm_bridge.service asterisk.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/dvswitch-webgui
Environment=NODE_ENV=production
Environment=PORT=8081
Environment=DVSWITCH_LIVE_MODE=true
ExecStart=/opt/dvswitch-webgui/node_modules/.bin/tsx /opt/dvswitch-webgui/server.ts
Restart=on-failure
RestartSec=3
User=root

[Install]
WantedBy=multi-user.target
EOF
```

Enable and start the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now dvswitch-webgui.service
sudo systemctl status dvswitch-webgui.service
```

### 5. Allow Port 8081 in UFW (If Firewall Is Active)

```bash
sudo ufw allow 8081/tcp comment "DVSwitch WebGUI Console"
```

### 6. First-Run Setup in the WebGUI

Navigate to:

```text
http://<YOUR_DEBIAN13_IP>:8081
```

1. **Create Admin Account**: On first visit (unless `DVSWITCH_ADMIN_PASSWORD` is configured in `.env` or systemd), create your console administrator username and password.
2. **Station ID Setup**: Complete your station Callsign, DMR ID, NXDN ID, YSF Suffix, and Grid Square (use the built-in callsign and Zip Code lookup buttons to auto-fill).
3. **System Installer**: Pick the DVSwitch & AllStarLink modules to install and click **Run Full Installer** to initialize the host before creating your `Analog_Bridge` instances.

---

## Resetting Admin Password & Managing Users (Command Line)

All user credential commands run directly from `/opt/dvswitch-webgui` and take effect immediately on the running WebGUI server (no service restart required). Updating a password or deleting a user immediately revokes any active login sessions for that account.

### Reset the Admin Password

```bash
cd /opt/dvswitch-webgui
sudo npm run users -- reset-admin
```

You will be prompted (with hidden input) to enter and confirm a new admin password (minimum 8 characters).

To clear stored admin credentials and return to the WebGUI first-run **Create Console Admin Account** screen:

```bash
cd /opt/dvswitch-webgui
sudo npm run users -- reset-admin --clear
```

> **Note on `DVSWITCH_ADMIN_PASSWORD`:** If you configured `DVSWITCH_ADMIN_PASSWORD` in `/opt/dvswitch-webgui/.env` or inside `/etc/systemd/system/dvswitch-webgui.service`, that environment variable takes precedence for the admin username (`admin` or `DVSWITCH_ADMIN_USER`). Update or remove it there and run `sudo systemctl daemon-reload && sudo systemctl restart dvswitch-webgui.service`.

### Add, Update, List, or Delete Console Users

```bash
cd /opt/dvswitch-webgui

# List all console users
sudo npm run users -- list

# Add a new operator user (or pass --role admin)
sudo npm run users -- add <username>
sudo npm run users -- add <username> --role admin

# Change an existing user's password
sudo npm run users -- passwd <username>

# Delete a user
sudo npm run users -- delete <username>
```

*(Non-interactive option: pipe a password via `--password-stdin`, e.g. `printf 'NewStrongPass123\n' | sudo npm run users -- passwd <username> --password-stdin`.)*

---

## Installing DVSwitch, Reflectors & AllStarLink 3 from the Console

The console sidebar is organized into two primary workspaces (**Audio Monitor** and **Analog_Bridge**) plus **Advanced Settings** in the lower-left panel (**Station ID → ASL Configuration → Analog_Reflector → Services & Logs → Configuration Files → Systems Installer**):

1. Open **Analog_Bridge** to configure one or more `Analog_Bridge-<slug>` instances, select each mode and target reflector/talkgroup, choose **Local AllStarLink 3 (`127.0.0.1`)** or **Remote AllStarLink Server**, and enable/disable individual instances.
2. Open **Advanced Settings → Systems Installer**:
   - Confirm your target architecture (`amd64`, `arm64`, or `armhf`).
   - Select the DVSwitch components you want installed (`MMDVM_Bridge`, `Analog_Bridge`, `md380-emu`, `YSFGateway`, `P25Gateway`, `NXDNGateway`, `Analog_Reflector`).
   - Optionally check **P25Reflector (DVSwitch)** to install the DVSwitch `p25reflector` package (`/opt/P25Reflector`, UDP `41000`), and/or **YSFReflector (g4klx/YSFClients)** to compile and install `YSFReflector` from `https://github.com/g4klx/YSFClients` (`/etc/YSFReflector/YSFReflector.ini`, `ysfreflector.service`, UDP `42000`).
   - Under **AllStarLink 3 (Local Service)**, keep **Install Local AllStarLink 3 (`asterisk.service`)** checked to install ASL3 locally (plus optional **Allmon3** and your IAX2 UDP port), or uncheck it if you only connect to remote AllStarLink servers.
   - Click **Install DVSwitch Now** to run the installation directly from the WebUI, or click **Download .sh** and run manually:

```bash
chmod +x install-dvswitch-debian13.sh
sudo ./install-dvswitch-debian13.sh
```

3. If you installed **Local AllStarLink 3**, configure your node(s) in **Advanced Settings → ASL Configuration** (or run `sudo asl-menu`). Your DVSwitch USRP node stanzas are automatically managed in `/etc/asterisk/rpt.d/`.

---

## Applying Configuration Changes & Host Updates Without Reinstalling

- **Save & Reload Configs**: Click **Save & Reload Configs** in the top bar whenever you change talkgroups, audio gains, station identity, or add/disable `Analog_Bridge` instances. The console writes updated files to `/opt/MMDVM_Bridge/`, `/opt/Analog_Bridge/`, `/opt/YSFGateway/`, and `/etc/asterisk/rpt.d/`, stops any disabled instances, and reloads enabled services without reinstalling packages.
- **Update All Host Files**: Open **Advanced Settings → Services & Logs** and click **Update All Host Files** to fetch the latest `DMR_Hosts.txt`, `YSFHosts.txt`, `P25Hosts.txt`, and `NXDNHosts.txt` and sync them to `/var/lib/mmdvm/`.

---

## Default Network Ports

| Service | Protocol / Port | Notes |
| --- | --- | --- |
| DVSwitch Console WebGUI | `TCP 8081` | Configurable via `PORT` env var or Systems Installer |
| AllStarLink 3 IAX2 (Local ASL3) | `UDP 4569` | Configurable in ASL Configuration / Systems Installer |
| BrandMeister / DMR Master | `UDP 62031 / 62032` | Master / local DMR network sockets |
| YSF / P25 / NXDN Gateways | `UDP 42000 / 42020 / 42021` | Digital mode reflector gateways |
| P25Reflector (Optional) | `UDP 41000` | DVSwitch `p25reflector.service` (`/opt/P25Reflector`) |
| YSFReflector (Optional) | `UDP 42000` | G4KLX `ysfreflector.service` (`/etc/YSFReflector`) |
| Analog_Reflector (Optional) | `TCP 8082 / UDP 52999` | Only needed for DVSwitch Mobile / WebRTC browser clients |
| Remote AllStarLink USRP | `UDP 32001+ / 34001+` | Only needed externally for Remote ASL bridges; Local ASL3 uses `127.0.0.1` |
| `md380-emu` Vocoder | `UDP 2470` | Localhost only (`127.0.0.1`) |

---

## Updating DVSwitch Console

```bash
cd /opt/dvswitch-webgui
sudo git pull
sudo npm install
sudo npm run build
sudo systemctl restart dvswitch-webgui.service
```

---

## Troubleshooting

Check WebGUI console logs:

```bash
sudo journalctl -u dvswitch-webgui.service -n 50 --no-pager
```

Check DVSwitch and AllStarLink service status:

```bash
sudo systemctl status asterisk.service 'mmdvm_bridge@*.service' 'analog_bridge@*.service' 'ysfgateway@*.service'
```

If **`analog_reflector.service`** shows **Fault** and you are **not** using DVSwitch Mobile or the WebRTC client (permanent AllStarLink bridges do not require `Analog_Reflector`), stop and disable it:

```bash
sudo systemctl stop analog_reflector
sudo systemctl disable analog_reflector
sudo systemctl reset-failed analog_reflector
```

Verify listening UDP bridge sockets:

```bash
sudo ss -ulnp
```

Check live MMDVM_Bridge voice logs (parsed automatically by **Audio Monitor → Last Heard Activity**):

```bash
ls -lt /var/log/mmdvm/MMDVM_Bridge*.log
```

---

## Local Development

To run locally in workbench mode (without modifying `/opt` or system services):

```bash
npm install
npm run dev
```

By default, `npm run dev` runs on port `3000` (override with `PORT=8081 npm run dev`). Production mode (`NODE_ENV=production`) defaults to port `8081`.
