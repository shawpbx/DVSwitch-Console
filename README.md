# DVSwitch Debian 13 Console

A web-based configuration console, audio stream monitor, and automated **Debian 13 (Trixie)** installer for **DVSwitch** digital voice bridges (`MMDVM_Bridge`, multi-instance `Analog_Bridge`, `md380-emu`, `YSFGateway`, `P25Gateway`, `NXDNGateway`, `Analog_Reflector`) with optional local **AllStarLink 3 (ASL3)** service installation and **Remote AllStarLink** USRP support.

Default WebGUI port: **`8081`**

---

## Features

- **Debian 13 (Trixie) Automated Installer**: Generates and runs a Trixie-safe installer using modern DEB822 `/etc/apt/keyrings/` signed repositories, `armhf` / `qemu-user-static` multiarch support for `md380-emu`, and UFW firewall rules.
- **Local AllStarLink 3 (ASL3) & Remote AllStarLink Support**: Optionally installs the official `asl3` (`asterisk.service`) and `allmon3` packages locally while allowing each `Analog_Bridge` instance to target either Local ASL3 (`127.0.0.1`) or any Remote AllStarLink server.
- **Multi-Instance `Analog_Bridge.ini`**: Run independent `Analog_Bridge_<slug>.ini` profiles via systemd template units (`analog_bridge@<slug>.service`) to bridge multiple digital modes (DMR, YSF, P25, NXDN, D-STAR) to different AllStarLink nodes with automatic UDP port collision detection.
- **Zero-Reinstall Config Deployment**: Save and reload `MMDVM_Bridge.ini`, `DVSwitch.ini`, all `Analog_Bridge_*.ini` profiles, and `/etc/asterisk/rpt.d/dvswitch-usrp.conf` without reinstalling packages.
- **Live Host Directory Sync**: Fetches and searches upstream `DMR_Hosts.txt` (BrandMeister masters), `YSFHosts.txt`, `P25Hosts.txt`, and `NXDNHosts.txt` directly from Pi-Star/radioid sources.
- **Real-Time Audio Stream Monitor**: Dual RX/TX VU meters, live PCM oscilloscope, gain/AGC controls, quick talkgroup tuning, Web Audio monitoring, and Last Heard log.
- **Systemd Service & Journal Control**: Start, stop, restart, and inspect logs for all DVSwitch and AllStarLink services.

---

## Requirements

- **OS**: Debian 13 (Trixie) — `amd64`, `arm64`, or `armhf`
- **Debian Installer Components**: Select **SSH server** and **standard system utilities** during Debian 13 installation
- **Privileges**: `root` or `sudo` access (required for APT installation, writing `/opt/*` and `/etc/asterisk/rpt.d/*`, and managing `systemd` units)
- **Runtime**: Node.js 20+, npm, and Python 3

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

### 6. Open the WebGUI

Navigate to:

```text
http://<YOUR_DEBIAN13_IP>:8081
```

---

## Installing DVSwitch & AllStarLink 3 from the Console

Once the WebGUI is running on port `8081`:

1. Open **Bridge Config** to enter your station callsign, DMR ID, and digital voice bridge parameters (use the host picker to select BrandMeister DMR masters or YSF/P25/NXDN reflectors).
2. Open **Analog_Bridge.ini** to configure one or more `Analog_Bridge` instances and choose **Local AllStarLink 3 Service (`127.0.0.1`)** or **Remote AllStarLink Server** per node.
3. Open **Debian 13 Installer**:
   - Confirm your target architecture (`amd64`, `arm64`, or `armhf`).
   - Select the DVSwitch components you want installed.
   - Under **AllStarLink 3 (Local Service)**, keep **Install Local AllStarLink 3 (`asterisk.service`)** checked to install ASL3 locally (plus optional **Allmon3** and your IAX2 UDP port), or uncheck it if you only connect to remote AllStarLink servers.
   - Click **Install DVSwitch Now** to run the installation directly from the WebUI, or click **Download .sh** and run manually:

```bash
chmod +x install-dvswitch-debian13.sh
sudo ./install-dvswitch-debian13.sh
```

4. If you installed **Local AllStarLink 3**, run `sudo asl-menu` once to complete your AllStarLink node registration and IAX credentials. Your DVSwitch USRP node stanzas are automatically managed in `/etc/asterisk/rpt.d/dvswitch-usrp.conf`.

---

## Applying Configuration Changes Without Reinstalling

After initial installation, you never need to re-run the installer when changing talkgroups, audio gains, host servers, or adding new `Analog_Bridge` instances:

- Click **Save & Reload Configs** in the top bar (or **Save & Reload Without Reinstalling** in the `Analog_Bridge.ini` / Installer tabs).
- The console writes updated files to `/opt/MMDVM_Bridge/`, `/opt/Analog_Bridge/`, and `/etc/asterisk/rpt.d/dvswitch-usrp.conf`, then reloads `mmdvm_bridge.service`, all active `analog_bridge@<slug>.service` instances, and `asterisk.service`.

---

## Default Network Ports

| Service | Protocol / Port | Notes |
| --- | --- | --- |
| DVSwitch Console WebGUI | `TCP 8081` | Configurable via `PORT` env var or Installer tab |
| AllStarLink 3 IAX2 (Local ASL3) | `UDP 4569` | Configurable in Installer tab |
| BrandMeister / DMR Master | `UDP 62031 / 62032` | Master / local DMR network sockets |
| YSF / P25 / NXDN Gateways | `UDP 42000 / 42020 / 42021` | Digital mode reflector gateways |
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
sudo systemctl status mmdvm_bridge.service asterisk.service 'analog_bridge@*.service'
```

Verify listening UDP bridge sockets:

```bash
sudo ss -ulnp
```

---

## Local Development

To run locally in workbench mode (without modifying `/opt` or system services):

```bash
npm install
npm run dev
```

By default, `npm run dev` runs on port `3000` (override with `PORT=8081 npm run dev`). Production mode (`NODE_ENV=production`) defaults to port `8081`.
