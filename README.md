# DVSwitch Debian 13 Console

A modular web-based configuration console, public live dashboard, USRP audio stream monitor, and one-click **Debian 13 (Trixie)** installer for **AllStarLink 3 (ASL3)**, **DVSwitch** (`MMDVM_Bridge`, multi-instance `Analog_Bridge`, `md380-emu`, `YSFGateway`, `P25Gateway`, `NXDNGateway`, `Analog_Reflector`), **DVReflectors** (`YSFReflector`, `P25Reflector`, `NXDNReflector`), and **Piper / Kokoro-82M TTS** announcements.

Works equally well on a **fresh Debian 13 server** or on a host that **already has AllStarLink 3 and/or DVSwitch installed**.

- Default local backend port: **`8081`**
- Standard HTTPS (no port in URL): **`443`** via built-in **1.a Caddy SSL** (FQDN with automatic Let's Encrypt, or IP Address HTTPS)

---

## Modular Architecture (Modules 1–6)

Enable only the modules you need under **Advanced Settings → Modules & Portal** (disabled modules are cleanly hidden from the sidebar without deleting saved configs):

| Module | Capabilities |
| --- | --- |
| **1. WebUI** | **1.a SSL (Port 443 · No Port)** via Caddy (FQDN Let's Encrypt or LAN IP HTTPS) · **1.b Public Live Dashboard & Editable Page Info** (supports dedicated dashboard subdomain such as `dash.ke6upi.com`, Personal or Ham Radio Club pages, custom info blocks, repeater directory, net schedule, and Operator Sign In) |
| **2. ASL3 Configuration** | Multi-node AllStarLink 3 (`rpt.conf` / `rpt.d`), Graphical SimpleUSB Tune, EchoLink, Remote/LAN `[nodes]`, SA818 Radio Programmer, optional QX-18B USB Speaker-Mic (Python USRP), and live **ASL Connections** |
| **3. DVSwitch Configuration** | **3.a Build `Analog_Bridge`s** (multi-instance `Analog_Bridge`, `MMDVM_Bridge`, gateways, Local ASL3 or Remote AllStarLink USRP, live Audio Monitor & Last Heard) · **3.b Configure Reflectors** (`YSFReflector`, `P25Reflector`, `NXDNReflector` from `nostar/DVReflectors` + live Reflectors Dashboard) |
| **4. Piper & Kokoro-82M TTS** | Generate AllStarLink 3 voice announcements locally with **Piper TTS** or **Kokoro-82M** neural voices, manage schedules, and broadcast on demand |
| **5. Master & Remote Sync** | Pair Master (Primary) and Remote (Satellite) servers to sync announcements, schedules, and remote ASL links |
| **6. Backup & Restore** | Create and restore versioned archives to local disk, USB FAT32 drives, or Google Drive |

---

## Requirements

- **OS**: Debian 13 (Trixie) — `amd64`, `arm64`, or `armhf`
- **Debian Installer Components**: Select **SSH server** and **standard system utilities** during Debian 13 installation
- **Privileges**: `root` or `sudo` access (required for APT installation, writing `/opt/*`, `/etc/asterisk/rpt.d/*`, `/var/lib/mmdvm/*`, `/etc/caddy/Caddyfile`, and managing `systemd` units)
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

### 5. Allow Web Access in UFW (If Firewall Is Active)

For initial access on port `8081`:

```bash
sudo ufw allow 8081/tcp comment "DVSwitch WebGUI Console"
```

If you plan to enable **1.a SSL (Port 443 — No Port in URL)** via Caddy with an FQDN (Let's Encrypt) or IP address:

```bash
sudo ufw allow 80/tcp comment "Caddy HTTP Redirect / ACME"
sudo ufw allow 443/tcp comment "Caddy HTTPS Console & Public Dashboard"
```

### 6. First-Run Setup in the WebGUI

Navigate to:

```text
http://<YOUR_DEBIAN13_IP>:8081
```

1. **Create Admin Account**: On first visit (unless `DVSWITCH_ADMIN_PASSWORD` is configured in `.env` or systemd), create your console administrator username and password.
2. **Station ID Setup**: Complete your station Callsign, DMR ID, NXDN ID, YSF Suffix, and Grid Square (use the built-in callsign and Zip Code lookup buttons to auto-fill). Once saved, the console opens immediately—no forced package reinstall.
3. **Pick Active Modules (Optional)**: Open **Advanced Settings → Modules & Portal** to enable or disable Modules 1–6 (ideal if AllStarLink 3 or DVSwitch is already installed on your host).
4. **Enable Port-443 HTTPS Without a Port (Optional)**: Under **Advanced Settings → Modules & Portal → 1.a SSL (Port 443 · No Port)**, choose **FQDN (Automatic Let's Encrypt)** or **IP Address (Local / Internal HTTPS)** and click **Install & Apply Caddy SSL (Port 443)**.
5. **Configure Public Live Dashboard & Page Info (Optional)**: Open the **Public Dashboard** sidebar tab to enable a read-only public status page, set an optional dedicated subdomain (e.g. `dash.ke6upi.com`, automatically added to Caddy port-443 HTTPS), customize the notice banner and live telemetry panels, and add editable **Page Info** sections, repeaters, weekly nets, and links.

---

## One-Click System Installer (DVSwitch, AllStarLink 3 & Add-Ons)

Open **Advanced Settings → Systems Installer** to install, update, or remove packages directly from the WebUI (or inspect/download the generated `install-dvswitch-debian13.sh` script):

1. **Target Architecture**: Confirm `amd64`, `arm64`, or `armhf` (automatically handles `armhf` + `qemu-user-static` compatibility for `md380-emu` on 64-bit Debian 13).
2. **DVSwitch Suite (One-Click Install)**: Click **Install DVSwitch Suite** to install all core DVSwitch services together:
   - `MMDVM_Bridge`, `Analog_Bridge`, `md380-emu`, `YSFGateway`, `P25Gateway`, `NXDNGateway`, and `Analog_Reflector`
   - Includes live installed status/versions, **Update Suite**, and **Remove Suite**.
3. **AllStarLink 3 Suite (One-Click Install)**: Choose your ASL3 settings and click **Install AllStarLink 3 Suite** to install both packages together:
   - **Local AllStarLink 3 (`asl3` / `asterisk.service`)** and **ASL3 Node List Installer (`asl3-update-nodelist`)**
   - Pick your **Preferred `node_lookup_method`** (`both`, `dns`, or `file` for `/etc/asterisk/rpt.conf [general]`)
   - Set your **AllStarLink IAX2 UDP Port** (default `4569` for `/etc/asterisk/iax.conf`)
4. **Optional Add-On Services** (installed individually):
   - **DVReflectors Suite (`YSFReflector`, `P25Reflector`, `NXDNReflector`)**: Compiled and updated directly from `github.com/nostar/DVReflectors` into `/usr/local/bin`.
   - **QX-18B USB Speaker-Mic (Python USRP)**: Installs `python3-pyaudio` + `alsa-utils` and provisions a dedicated local ASL node (default `1801`).
5. **WebUI Updates**: Use **Check for Console Updates** (GitHub) and **Check APT Updates** right from the top bar of **Systems Installer**.

---

## Public Live Dashboard & Port-443 SSL (`dash.example.com`)

The built-in **Public Dashboard** is unauthenticated and strictly read-only—it never exposes passwords, tokens, admin controls, or private IP addresses.

- Configure everything in the **Public Dashboard** sidebar tab:
  - **Public Dashboard Domain (FQDN)** (for example, `dash.ke6upi.com`): Visitors arriving on that hostname automatically land on the live dashboard, and **1.a SSL** automatically generates a Port-443 Let's Encrypt HTTPS site block for it in `/etc/caddy/Caddyfile`.
  - **Default Public View**: Choose whether root visitors see the **Live Dashboard** or **Station Info** first.
  - **Live Telemetry Panels**: Toggle Digital Voice Bridges (TX/RX status & audio levels), AllStarLink 3 Connected Nodes, Hosted Reflectors, and Last Heard Activity, plus the auto-refresh interval (`3s`–`15s`).
  - **Editable Page Info**: Edit the notice/announcement banner, About copy, unlimited custom **Page Info Sections** (DTMF commands, linking guides, talkgroup lists, rules), Repeater Directory, Net Schedule, and external links.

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

## Applying Configuration Changes & Host Updates Without Reinstalling

- **Save & Reload Configs**: Click **Save & Reload Configs** in the top bar whenever you change talkgroups, audio gains, station identity, or add/disable `Analog_Bridge` instances. The console writes updated files to `/opt/MMDVM_Bridge/`, `/opt/Analog_Bridge/`, `/opt/YSFGateway/`, and `/etc/asterisk/rpt.d/`, stops any disabled instances, and reloads enabled services without reinstalling packages.
- **Update All Host Files**: Open **Advanced Settings → Services & Logs** and click **Update All Host Files** to fetch the latest `DMR_Hosts.txt`, `YSFHosts.txt`, `P25Hosts.txt`, and `NXDNHosts.txt` and sync them to `/var/lib/mmdvm/`.

---

## Default Network Ports

| Service | Protocol / Port | Notes |
| --- | --- | --- |
| Caddy HTTPS Reverse Proxy (1.a SSL) | `TCP 80 / 443` | Standard HTTPS (no port in URL) for console & public dashboard domain |
| DVSwitch Console Local Backend | `TCP 8081` | Configurable via `PORT` env var; proxied by Caddy when 1.a SSL is enabled |
| AllStarLink 3 IAX2 (Local ASL3) | `UDP 4569` | Configurable in ASL Configuration or AllStarLink 3 Suite Installer |
| BrandMeister / DMR Master | `UDP 62031 / 62032` | Master / local DMR network sockets |
| YSF / P25 / NXDN Gateways | `UDP 42000 / 42020 / 42021` | Digital mode reflector gateways |
| DVReflectors (Optional) | `UDP 42000 / 41000 / 41400` | `YSFReflector`, `P25Reflector`, and `NXDNReflector` (`nostar/DVReflectors`) |
| Analog_Reflector (Optional) | `TCP 8082 / UDP 52999` | Needed for DVSwitch Mobile / WebRTC browser clients |
| Remote AllStarLink USRP | `UDP 32001+ / 34001+` | Only needed externally for Remote ASL bridges; Local ASL3 uses `127.0.0.1` |
| `md380-emu` Vocoder | `UDP 2470` | Localhost only (`127.0.0.1`) |

---

## Updating DVSwitch Console

You can update directly from the WebUI under **Advanced Settings → Systems Installer → Check for Console Updates**, or manually via SSH:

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

Check Caddy SSL status (when Module 1.a SSL is enabled):

```bash
sudo systemctl status caddy
sudo journalctl -u caddy -n 50 --no-pager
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

Check live MMDVM_Bridge voice logs (parsed automatically by **Audio Monitor → Last Heard Activity** and the **Public Live Dashboard**):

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
