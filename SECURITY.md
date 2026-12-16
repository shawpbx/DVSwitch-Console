# Security Policy

## Supported Versions

Security fixes are provided for the latest commit on the `main` branch. Please ensure your node is up to date before reporting an issue.

| Version | Supported |
| ------- | --------- |
| Latest `main` | Yes |
| Older commits / forks | No |

## Reporting a Vulnerability

Because **DVSwitch Console** runs with elevated privileges on Linux hosts (managing `systemd`, `ufw`, Asterisk/ASL3, DVSwitch, and optional HTTPS reverse proxies), **please do not report security vulnerabilities through public GitHub Issues or Discussions**.

Instead, report vulnerabilities privately using either of the following channels:

1. **Email:** Send a report to **shawpbx+DVC@gmail.com** with `[SECURITY]` in the subject line.
2. **GitHub Private Vulnerability Reporting:** Use the **Security → Advisories → Report a vulnerability** button on this repository (if enabled).

### What to Include
- A clear description of the issue and affected component or API route.
- Step-by-step reproduction instructions or a minimal proof of concept.
- Your environment details (OS/Debian version, deployment mode, reverse proxy setup).
- Potential impact and any suggested remediation, if known.

### Response Expectations
- **Acknowledgment:** Within 72 hours.
- **Triage & Fix:** Confirmed vulnerabilities are prioritized for a patch on `main` as quickly as possible.
- **Coordinated Disclosure:** Please allow reasonable time for a fix to be published and for operators to update before disclosing details publicly.

## Operator Security Best Practices

If you deploy DVSwitch Console on a live amateur radio node or repeater controller:

- **Change Default Credentials Immediately:** Set a strong, unique administrator password during initial setup.
- **Use HTTPS or a Private Network:** Keep the admin console behind a LAN/VPN (e.g., Tailscale or WireGuard) or enable automatic HTTPS via the built-in Caddy SSL proxy. Browser microphone/PTT features require a secure (`https://`) origin.
- **Enable the Firewall (`ufw`):** Only expose the minimum required ports (e.g., HTTPS `443/tcp`, IAX2 `4569/udp`, and any explicitly intended reflector/network ports).
- **Keep Loopback Ports Local:** Never forward Asterisk AMI (`5038/tcp`), local USRP/TLV bridge ports, or `md380-emu` vocoder UDP ports (`2470–2499/udp`) to the public internet.
- **Protect Backups & Secrets:** Exported backups and `/opt` configuration files may contain BrandMeister hotspot passwords, AllStarLink registration secrets, or AMI credentials—store them securely and never commit them to public repositories.
- **Keep the Host Patched:** Regularly apply Debian security updates (`apt update && apt upgrade`) alongside DVSwitch Console updates.
