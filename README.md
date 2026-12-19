# DVSwitch Debian 13 Console

> [!IMPORTANT]
> ### TERMS OF USE & DISCLAIMER
> This software is licensed free of charge strictly for non-commercial amateur radio purposes. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY CLAIM, DAMAGES, LOSS OF DATA, OR OTHER LIABILITY ARISING FROM THE USE, MISUSE, OR INABILITY TO USE THIS SOFTWARE. Users are solely responsible for ensuring their operation complies with all applicable amateur radio regulations.

> [!TIP]
> ### Try Before You Buy — Live Demo
> Want to explore the interface before installing? Test drive the live, read-only sandbox at **[https://demo.ke6upi.com](https://demo.ke6upi.com)** — browse the Public Dashboard or sign into the read-only Admin Console with one click (RF linking, talkgroup tuning, and server edits are safely disabled in demo mode).

> [!IMPORTANT]
> **Important:** This installer is intended strictly for a fresh installation on a Raspberry Pi 4/5, PC, or cloud server running Debian 12/13. Do not run it over an existing AllStarLink 3 (ASL3) and/or DVSwitch installation. HamVoIP is not supported.

A modular web-based configuration console, public live dashboard, USRP audio stream monitor, and one-click **Debian 13 (Trixie)** installer for **AllStarLink 3 (ASL3)**, **DVSwitch** (`MMDVM_Bridge`, multi-instance `Analog_Bridge`, `md380-emu`, `YSFGateway`, `P25Gateway`, `NXDNGateway`, `Analog_Reflector`), **DVReflectors** (`YSFReflector`, `P25Reflector`, `NXDNReflector`), and **Piper / Kokoro-82M TTS** announcements.

- Default local backend port: **`8081`**
- Standard HTTPS (no port in URL): **`443`** via built-in **1.a Caddy SSL** (FQDN with automatic Let's Encrypt, or IP Address HTTPS)

---

## Modular Architecture (Modules 1–7)

Enable only the modules you need under **Advanced Settings → Modules & Portal** (disabled modules are cleanly hidden from the sidebar without deleting saved configs):

| Module | Capabilities |
| --- | --- |
| **1. WebUI** | **1.a SSL (Port 443 · No Port)** via Caddy (FQDN Let's Encrypt or LAN IP HTTPS) · **1.b Public Live Dashboard & Editable Page Info** (supports dedicated dashboard subdomain such as `<your-domain-or-IP-address>`, Personal or Ham Radio Club pages, custom info blocks, repeater directory, net schedule, and Operator Sign In) |
| **2. ASL3 Configuration** | Multi-node AllStarLink 3 (`rpt.conf` / `rpt.d`), Graphical SimpleUSB Tune, EchoLink, Remote/LAN `[nodes]`, SA818 Radio Programmer, optional QX-18B USB Speaker-Mic (Python USRP), and live **ASL Connections** |
| **3. DVSwitch Configuration** | **3.a Build `Analog_Bridge`s** (multi-instance `Analog_Bridge`, `MMDVM_Bridge`, gateways, Local ASL3 or Remote AllStarLink USRP, live Audio Monitor & Last Heard) · **3.b Configure Reflectors** (`YSFReflector`, `P25Reflector`, `NXDNReflector` from `nostar/DVReflectors` + live Reflectors Dashboard) |
| **4. Piper & Kokoro-82M TTS** | Generate AllStarLink 3 voice announcements locally with **Piper TTS** or **Kokoro-82M** neural voices, manage schedules, and broadcast on demand |
| **5. Master & Remote Sync** | Pair Master (Primary) and Remote (Satellite) servers to sync announcements, schedules, and remote ASL links |
| **6. Backup & Restore** | Create and restore versioned archives to local disk, USB FAT32 drives, or Google Drive |
| **7. Remote Control** | Access paired Satellite servers behind NAT or firewalls from the Primary console via **Reverse HTTPS Web Console** and **Browser SSH Terminal** (requires no inbound ports on Satellites) |

### How Remote Control Reverse Tunnels Work (Module 7)

Remote Control uses a **two-layer design** — a persistent lightweight control link, with HTTPS and SSH sessions opened only on demand:

- **Persistent Control Tunnel (`Tunnel Online`)**: Each paired Satellite maintains one lightweight outbound encrypted WebSocket connection (`wss://.../ws/remote-tunnel`) to the Primary server with a 20-second keepalive ping and automatic reconnect. Because the Satellite initiates the connection outbound, the Primary can reach Satellites behind NAT or firewalls without port forwarding.
- **On-Demand HTTPS & SSH Channels**: While idle, no web console proxy or SSH session is active on the Satellite. Only when an administrator clicks **HTTPS** or **SSH** does the Primary issue a short-lived one-time ticket and open a temporary multiplexed channel over that tunnel—proxying strictly to the Satellite's local web console (`127.0.0.1`) or opening a local TCP connection to `127.0.0.1:<sshPort>` (`sshd`) after SSH credentials are submitted—and immediately tears down the channel when the session closes.

---

## Requirements

- **OS**: Debian 13 (Trixie) or Debian 12 (Bookworm) — `amd64`, `arm64`, or `armhf`
- **Debian Installer Components**: Select **SSH server** and **standard system utilities** during installation
- **`sudo` Support**: `sudo` installed and configured for your user account (or direct `root` access) for APT packages, `/opt/*`, `/etc/asterisk/*`, `/var/lib/mmdvm/*`, `/etc/caddy/Caddyfile`, and `systemd` management
- **Utilities**: `curl` (used to download `install.sh`; all other packages including Node.js 20+ and Python 3 are installed automatically)
- **Raspberry Pi 4 / Pi 5 Hardware Guide**: See [RASPBERRY_PI_REQUIREMENTS.md](./RASPBERRY_PI_REQUIREMENTS.md) for recommended CPU, RAM, swap, storage, and 64-bit OS setup.

---

## Installing DVSwitch Console on Debian 13

### Optional Installer Flags

Before running `install.sh`, review any optional flags you may want to pass (or run `bash install.sh --help` to view all options):

```bash
# Example: custom console port and include optional Analog_Reflector
sudo bash install.sh --port 8081 --with-analog-reflector

# Example: install only the DVSwitch Console on a host that already has ASL3 & DVSwitch
sudo bash install.sh --skip-asl3 --skip-dvswitch
```

Available flags: `--repo <url>`, `--branch <name>`, `--dir <path>`, `--port <port>`, `--with-analog-reflector`, `--skip-asl3`, `--skip-dvswitch`, `--skip-console`, and `--skip-ufw`.

### Download & Run `install.sh`

Use the automated `install.sh` script to install **AllStarLink 3 (`asl3`)**, **`asl3-update-nodelist`**, the **DVSwitch Server suite**, and the **DVSwitch Console** in one pass:

```bash
curl -fsSL https://raw.githubusercontent.com/shawpbx/DVSwitch-Console/main/install.sh -o install.sh
sudo bash install.sh
```

The installer automatically:
- Installs prerequisites and **Node.js 20+**
- Configures `armhf` / `qemu-user-static` compatibility for `md380-emu` on 64-bit (`amd64` / `arm64`) hosts
- Adds the official **AllStarLink 3** and **DVSwitch** APT repositories (with GPG keyring verification)
- Installs and enables **AllStarLink 3 (`asl3`)** and **`asl3-update-nodelist`**
- Installs the **DVSwitch Server suite** (`mmdvm-bridge`, `analog-bridge`, `md380-emu`, `ysfgateway`, `p25gateway`, `nxdngateway`)
- Clones/updates and builds **DVSwitch Console** in `/opt/dvswitch-webgui`, installs and starts `dvswitch-webgui.service` on port `8081`, and opens required UFW ports if UFW is active

Once the script completes, open `http://<your-domain-or-IP-address>:8081` in your browser to create your Console Admin account and complete initial Station Identity setup.

---

## Raspberry Pi Imager How-To (Ready-to-Run SD Card)

You can prepare a fresh **Raspberry Pi 4 / Pi 5** (or Pi 3 64-bit) with **only the DVSwitch WebUI Console** pre-installed using the included **Raspberry Pi Imager Schema v4** custom repository JSON ([`deploy/rpi-imager/dvswitch-os-list.json`](./deploy/rpi-imager/dvswitch-os-list.json)) or the first-boot `cloud-init` template ([`deploy/rpi-imager/user-data.yaml`](./deploy/rpi-imager/user-data.yaml)). On first login, the WebUI guides you through **Step 1: Configure Station ID** and then **Step 2: Pick What to Install** (AllStarLink 3, DVSwitch Server Suite, DVReflectors, Weather Alerts, Announcements, Sync, Backups/Remote, or Internal PBX).

### Option 1 — Flash via Custom Repository JSON (GUI or CLI)

#### From Raspberry Pi Imager (v2.0+ GUI)
1. Open **Raspberry Pi Imager** and click **App Options** (gear icon in the bottom-left).
2. Under **Content Repository**, click **Edit** → **Use custom URL**.
3. Paste the repository JSON URL:
   ```text
   https://raw.githubusercontent.com/shawpbx/DVSwitch-Console/main/deploy/rpi-imager/dvswitch-os-list.json
   ```
   *(Any running DVSwitch Console node also serves this file directly at `https://<your-domain-or-ip>/rpi-imager.json`.)*
4. Select your **Raspberry Pi 4 / Pi 5** device, choose **DVSwitch Debian 13 Console (64-bit Lite — WebUI Only)**, configure your hostname, Wi-Fi, SSH, and user account in **OS Customization**, and click **Write**.

#### From the Command Line
```bash
rpi-imager --repo https://raw.githubusercontent.com/shawpbx/DVSwitch-Console/main/deploy/rpi-imager/dvswitch-os-list.json
```

### Option 2 — Auto-Install WebUI Console on First Boot (Stock Raspberry Pi OS Lite 64-bit)

If you prefer to flash the official **Raspberry Pi OS Lite (64-bit, Debian 13 Trixie)** image directly without a pre-built `.img.xz`:

1. Flash **Raspberry Pi OS Lite (64-bit)** in Raspberry Pi Imager and set your username, password, hostname, Wi-Fi, and SSH in **OS Customization**.
2. Before ejecting the SD card, open the `bootfs` partition and merge the `packages` and `runcmd` blocks from [`deploy/rpi-imager/user-data.yaml`](./deploy/rpi-imager/user-data.yaml) into the `user-data` file (or download a copy from **Advanced Settings → Systems Installer → `user-data (First Boot)`**).
3. Boot your Raspberry Pi — `NetworkManager`, `dnsmasq-base`, and `install.sh --non-interactive --console-only --port 8081` install **only the WebUI Console** automatically on first boot (progress is logged to `/var/log/dvswitch-firstboot.log`). Once finished, browse to `http://<pi-hostname>.local:8081` (or `http://10.42.0.1:8081` over the setup hotspot), create your Admin account, configure your **Station ID**, and pick the suites/modules you want to install.

### First-Time Wi-Fi Setup Hotspot (Auto-AP Enabled by Default)

When no saved Wi-Fi network is available on a Raspberry Pi (or Wi-Fi-equipped host), **Automatic Access Point Fallback** is enabled by default using NetworkManager priority profiles:

- **Hotspot SSID:** `DVSwitch-Console`
- **Wi-Fi Band:** `2.4 GHz` (Channel 6)
- **Security:** `Open (No Password)` for effortless first-time setup
- **Setup Console URL:** `http://10.42.0.1:8081`

Connect your phone or laptop to `DVSwitch-Console`, open `http://10.42.0.1:8081`, create your Console Admin account, configure **Station ID**, pick what you want to install, and connect the node to your shack Wi-Fi under **Advanced Settings → Network**. Once your regular Wi-Fi is saved (priority ≥ 10), NetworkManager automatically connects to it and only falls back to the hotspot (priority `-100`) if no known Wi-Fi is in range; you can also add a WPA2 passphrase or turn Auto-AP off at any time in **Advanced Settings → Network**.

### Publishing Your Own Pre-Built `.img.xz` Release (Maintainers)

Raspberry Pi Imager verifies compressed and uncompressed byte sizes and SHA-256 hashes before flashing. After building a shrunk `.img.xz` image and uploading it to a release URL, stamp the exact sizes and checksums into both `deploy/rpi-imager/dvswitch-os-list.json` and `public/rpi-imager.json`:

```bash
bash deploy/rpi-imager/update-imager-json.sh \
  --image ./dvswitch-console-debian13-arm64.img.xz \
  --url https://github.com/shawpbx/DVSwitch-Console/releases/download/v1.0.0/dvswitch-console-debian13-arm64.img.xz \
  --entry 0
```

You can also customize and download both `dvswitch-os-list.json` and `user-data` directly from the WebUI under **Advanced Settings → Systems Installer**, or see [`deploy/rpi-imager/README.md`](./deploy/rpi-imager/README.md) for full details.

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
  - **Public Dashboard Domain (FQDN)** (for example, `<your-domain-or-IP-address>`): Visitors arriving on that hostname automatically land on the live dashboard, and **1.a SSL** automatically generates a Port-443 Let's Encrypt HTTPS site block for it in `/etc/caddy/Caddyfile`.
  - **Default Public View**: Choose whether root visitors see the **Live Dashboard** or **Station Info** first.
  - **Live Telemetry Panels**: Toggle Digital Voice Bridges (TX/RX status & audio levels), AllStarLink 3 Connected Nodes, Hosted Reflectors, and Last Heard Activity, plus the auto-refresh interval (`3s`–`15s`).
  - **Editable Page Info**: Edit the notice/announcement banner, About copy, unlimited custom **Page Info Sections** (DTMF commands, linking guides, talkgroup lists, rules), Repeater Directory, Net Schedule, and external links.

---

## Weather & Hazard Alerts (NWS, USGS & NIFC WFIGS)

Automated severe-weather and local hazard monitoring for AllStarLink 3 repeaters and the Public Live Dashboard:

- **Supported Hazard Feeds**:
  - **NOAA / NWS Weather Alerts**: Monitors active warnings, watches, and advisories for your selected county/forecast zones with severity, blocked-event, and priority-event filters.
  - **USGS Earthquakes**: Alerts on earthquakes exceeding your configured minimum magnitude, radius around your station coordinates, and lookback window.
  - **NIFC WFIGS Wildfire Incidents (Active Fire Perimeters)**: Tracks active wildfire perimeters within your configured radius and minimum acreage (with an optional toggle for prescribed fires).
    - **Max Containment (%)** *(default `95%`)* sets the upper cutoff for how contained a wildfire can be and still trigger an alert, filtering out fires that are already under control or in mop-up:
      - **`95%` (Default)**: Alerts on fires from `0%` to `95%` contained and ignores fires above `95%` (such as `100%` contained fires).
      - **Lower value (e.g., `50%`)**: Only alerts on less-contained, actively developing fires (`0%`–`50%`).
      - **`100%`**: Disables the containment filter so even fully contained active perimeters are included.
      - **Newly reported fires**: Incidents without a reported containment percentage yet are always included so new starts are not missed.
- **Voice, Volume & Tailmessages**:
  - Generates 8 kHz mono `.wav` and `.ulaw` audio using **Piper TTS** or **Kokoro-82M** (requires an AVX2 x86_64 or ARM64 CPU; checked automatically via `lscpu`), with pre-alert attention tones, loudness normalization, and a custom **Output Volume / Gain** (`-18 dB` to `+6 dB`, soft-limited).
  - **SayAlert & Repeats / Say All Clear**: Announces new hazards on arrival, optionally repeats while active, respects **Quiet Hours** (with Extreme override), and transmits an All-Clear message when hazards expire.
  - **Tailmessages**: Maintains a concise `wx_tailmessage.ulaw` active-alert reminder and plays it automatically on your selected schedule (**Every 15 minutes**, **Every 30 minutes**, or **Once an hour**).
- **ASL3 Playback Modes**: Transmits directly to your chosen local AllStarLink 3 nodes via **`rpt localplay`** (local node/repeater only) or **`rpt playback`** (local node plus all connected AllStar nodes), and optionally displays alerts from the last 24 hours on the Public Live Dashboard.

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

---

## Security

See [SECURITY.md](./SECURITY.md) for our vulnerability reporting process and recommended node hardening practices.

## Credits & Acknowledgments

See [CREDITS.md](./CREDITS.md) for full project acknowledgments, ecosystem integrations, public data feeds, and amateur radio contributor credits.

## License

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see the [LICENSE](./LICENSE) file for the full license text.
