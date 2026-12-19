# Raspberry Pi Hardware & OS Requirements

This guide covers the minimum and recommended hardware requirements for running **DVSwitch Debian 13 Console** smoothly on a **Raspberry Pi 4** or **Raspberry Pi 5** alongside **AllStarLink 3 (ASL3)**, **DVSwitch** (`MMDVM_Bridge`, multi-instance `Analog_Bridge`, `md380-emu`, digital gateways/reflectors), and **Piper TTS** scheduled announcements.

---

## Quick Summary (Pi 4 & Pi 5)

| Component | Minimum (Works Well) | Recommended (Ideal 24/7 Repeater / Multi-Bridge Node) |
| --- | --- | --- |
| **Board / CPU** | **Raspberry Pi 4** (Quad-core ARM Cortex-A72) | **Raspberry Pi 4 or Raspberry Pi 5** (Pi 5 offers faster Piper TTS generation and console builds) |
| **RAM** | **2 GB** *(enable a 1–2 GB swap file for `npm run build` updates and `high`-quality Piper TTS voices)* | **4 GB or 8 GB** *(plenty of headroom for multi-bridge transcoding, `high` Piper voices, and in-place GitHub updates without swap)* |
| **Storage** | **16 GB** Class 10 / A2 microSD card *(~4–6 GB base footprint)* | **32 GB+ High-Endurance A2 microSD** or **USB SSD / Pi 5 PCIe NVMe SSD** |
| **OS & Architecture** | **64-bit (`arm64` / `aarch64`)** — Raspberry Pi OS Lite (64-bit) / Debian 13 (Trixie) | **Debian 13 (Trixie) 64-bit (`arm64`) headless / Lite** *(avoid 32-bit `armhf` OS)* |
| **Power Supply** | Official Raspberry Pi 5V 3A (Pi 4) or 5V 5A USB-C PD (Pi 5) | Official power supply + powered USB hub if attaching multiple USB sound fobs / radios |
| **Cooling** | Passive heatsink case (Pi 4) | Active cooler / heatsink fan *(strongly recommended for Pi 5 in 24/7 duty)* |

---

## Detailed Breakdown

### 1. Board & CPU
- **Raspberry Pi 4 Model B** and **Raspberry Pi 5** both provide more than enough CPU performance for Asterisk/ASL3, multiple `Analog_Bridge` / `MMDVM_Bridge` instances, and the WebGUI console simultaneously.
- **`md380-emu` on 64-bit ARM (`arm64`)**: Because `md380-emu` is distributed as an `armhf` (32-bit ARM) binary, the console's **Systems Installer** automatically enables `armhf` multiarch / `qemu-user-static` compatibility on `arm64`. This runs smoothly with low CPU overhead on both Pi 4 and Pi 5. (If you use a hardware AMBE3000 USB vocoder stick, `md380-emu` CPU usage is eliminated altogether.)
- **Piper TTS**: Text-to-speech announcement generation is CPU-bound during synthesis (a few seconds on Pi 4; near-instant on Pi 5) and uses zero CPU when idle.

### 2. Memory (RAM)
Typical steady-state memory usage:
- **OS + Asterisk (ASL3)**: ~120–200 MB
- **DVSwitch Console (`node` / `tsx` production server)**: ~80–150 MB
- **DVSwitch Bridges (`MMDVM_Bridge`, `Analog_Bridge`, `md380-emu`, gateways)**: ~50–150 MB (scales modestly per extra bridge instance)
- **Peak spikes**:
  - **Piper TTS synthesis**: ~300–500 MB (`medium` voices) up to ~500–900 MB (`high` voices) while generating an audio file.
  - **In-app GitHub updates (`npm run build`)**: ~500–700 MB transiently while compiling the frontend bundle.

> **Avoid 1 GB models** if you plan to use Piper TTS or in-place GitHub updates. On a **2 GB Raspberry Pi 4**, ensure at least a **1–2 GB swap file** is active. On **4 GB or 8 GB** Pi 4/Pi 5 models, everything runs comfortably in RAM.

#### Creating a 2 GB Swap File (Recommended for 2 GB Pi 4)
```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### 3. Storage
- **Base footprint**: ~4–6 GB (Debian 13 Lite, ASL3, DVSwitch packages, Node.js, `node_modules`, and a few Piper voice models at ~60–120 MB each).
- **Endurance**: Asterisk and MMDVM voice logs write frequently to `/var/log/`. Use a **32 GB+ High-Endurance A2 microSD card**, a **USB 3.0 SSD** (Pi 4), or an **NVMe HAT SSD** (Pi 5) for reliable 24/7 repeater operation.

### 4. Operating System & Architecture
- **Use 64-bit (`arm64` / `aarch64`)**: Install **Raspberry Pi OS Lite (64-bit)** based on **Debian 13 (Trixie)** (headless, no desktop environment needed).
- **Avoid 32-bit (`armhf`) OS**: AllStarLink 3 and modern prebuilt Piper TTS (`aarch64`) binaries target 64-bit ARM Linux.

### 5. USB Peripherals, Power & Thermal Notes
- **USB Audio Interfaces (SHARI, AllScan UCI, CM108/CM119, QX18B, AMBE3000)**: Plug USB radio interfaces into reliable ports and always use the official Raspberry Pi power supply to prevent undervoltage brownouts or USB audio drops during TX.
- **Monitoring Health**: Once installed, the **System Health Bar** in the top header of DVSwitch Console continuously monitors live **CPU load**, **CPU temperature (°C/°F)**, **RAM (used/free)**, **disk space**, and **network load** directly from your Raspberry Pi.

---

### 6. Raspberry Pi Imager Custom Repository (`dvswitch-os-list.json`)
To let operators flash a ready-to-run DVSwitch microSD / NVMe image directly from **Raspberry Pi Imager** (with Wi-Fi, SSH, and hostname OS Customization enabled via `init_format: "cloudinit-rpi"`):
- **Custom Repository JSON**: [`deploy/rpi-imager/dvswitch-os-list.json`](./deploy/rpi-imager/dvswitch-os-list.json) (also served at `/rpi-imager.json`). Launch via:
  ```bash
  rpi-imager --repo https://raw.githubusercontent.com/shawpbx/DVSwitch-Console/main/deploy/rpi-imager/dvswitch-os-list.json
  ```
- **First-Boot Cloud-Init Provisioning (Stock Pi OS Lite)**: Drop [`deploy/rpi-imager/user-data.yaml`](./deploy/rpi-imager/user-data.yaml) into `bootfs/user-data` on a freshly flashed Debian 13 (Trixie) 64-bit Lite image to automatically install DVSwitch Console, ASL3, and NetworkManager on first boot.
- **Release Maintainer Updater**: Run `bash deploy/rpi-imager/update-imager-json.sh --image <file.img.xz> --url <release-url>` to auto-compute exact `extract_size`, `extract_sha256`, `image_download_size`, and `image_download_sha256` values. See [`deploy/rpi-imager/README.md`](./deploy/rpi-imager/README.md) for full steps.

