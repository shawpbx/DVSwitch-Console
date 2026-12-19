# Raspberry Pi Imager Custom Repository (`dvswitch-os-list.json`)

This directory provides a **Raspberry Pi Imager Schema v4** custom OS repository manifest so operators can flash a ready-to-run **DVSwitch Debian 13 WebUI Console** microSD / NVMe image directly from Raspberry Pi Imager (with full Wi-Fi, SSH, hostname, and user customization enabled via `init_format: "cloudinit-rpi"`).

The Raspberry Pi Imager setup installs **only the WebUI Console** (plus NetworkManager and the default open 2.4 GHz `DVSwitch-Console` setup hotspot). On first login, the user configures **Station ID** and then picks which radio suites and modules (AllStarLink 3, DVSwitch Server Suite, DVReflectors, Weather Alerts, Announcements, Sync, Backups/Remote, or Internal PBX) to install.

---

## Option A — Flash Using the Custom Repository JSON (Pre-Built Image)

### 1. From the Raspberry Pi Imager GUI (v2.0+)
1. Open **Raspberry Pi Imager**.
2. Click **App Options** (gear icon in the bottom-left).
3. Under **Content Repository**, click **Edit** → **Use custom URL**.
4. Paste the repository JSON URL:
   ```text
   https://raw.githubusercontent.com/shawpbx/DVSwitch-Console/main/deploy/rpi-imager/dvswitch-os-list.json
   ```
   *(Or point to any live DVSwitch Console node at `https://<your-domain-or-ip>/rpi-imager.json`.)*
5. Choose your **Raspberry Pi 4 / Pi 5**, select **DVSwitch Debian 13 Console (64-bit Lite — WebUI Only)**, configure your Wi-Fi / SSH / hostname in **OS Customization**, and flash!

### 2. From the Command Line
```bash
rpi-imager --repo https://raw.githubusercontent.com/shawpbx/DVSwitch-Console/main/deploy/rpi-imager/dvswitch-os-list.json
```

---

## Option B — First-Boot WebUI Console Provisioning on Stock Raspberry Pi OS Lite (64-bit)

If you want to build directly from the official **Raspberry Pi OS Lite (64-bit, Debian 13 Trixie)** image without hosting a custom `.img.xz`:

1. Flash **Raspberry Pi OS Lite (64-bit)** using Raspberry Pi Imager and set your hostname, Wi-Fi, SSH, and user account in **OS Customization**.
2. Before ejecting the SD card, merge the `packages` and `runcmd` sections from [`user-data.yaml`](./user-data.yaml) into the `user-data` file on the `bootfs` partition.
3. Boot the Pi — `install.sh --non-interactive --console-only --port 8081` installs **only the WebUI Console** automatically on first boot and logs progress to `/var/log/dvswitch-firstboot.log`.
4. **First-Time Wi-Fi Setup Hotspot:** If no Wi-Fi credentials were set in OS Customization (or no saved Wi-Fi is in range), the Pi automatically opens a **2.4 GHz** open hotspot named **`DVSwitch-Console`** (no password). Join it from your phone or laptop, open **`http://10.42.0.1:8081`** (or `http://<pi-hostname>.local:8081`), create your Admin account, configure **Station ID**, and pick the packages you want to install!

---

## Maintainer Guide — Publishing a New `.img.xz` Release

Raspberry Pi Imager strictly verifies `extract_size`, `extract_sha256`, `image_download_size`, and `image_download_sha256` against the `.img.xz` image before flashing.

1. Build or export your shrunk `.img.xz` Raspberry Pi 64-bit image (e.g., via `pi-gen` or `pishrink.sh` + `xz -T0 -9e`).
2. Upload the `.img.xz` file to your GitHub Release.
3. Run the updater script to stamp the exact byte sizes and SHA-256 hashes into both `deploy/rpi-imager/dvswitch-os-list.json` and `public/rpi-imager.json`:
   ```bash
   bash deploy/rpi-imager/update-imager-json.sh \
     --image ./dvswitch-console-debian13-arm64.img.xz \
     --url https://github.com/shawpbx/DVSwitch-Console/releases/download/v1.0.0/dvswitch-console-debian13-arm64.img.xz \
     --entry 0
   ```
4. Commit and push the updated JSON files.
