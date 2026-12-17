import type { ConflictAlert, NodeBeacon } from './types';

// Well-known amateur radio external/gateway ports that collide on router NAT port-forwarding
const LAN_GATEWAY_PORTS: Record<number, string> = {
  4569: 'AllStarLink IAX2',
  5198: 'EchoLink UDP 5198',
  5199: 'EchoLink UDP 5199',
  62030: 'DMR Master / Homebrew',
  62031: 'BrandMeister DMR',
  42000: 'YSF Reflector',
  41000: 'P25 Reflector',
  41400: 'NXDN Reflector',
  30001: 'D-STAR DExtra',
  20001: 'D-STAR DPlus',
  12345: 'Analog_Reflector Mobile',
  50000: 'DVSwitch Mobile',
};

const RF_PROXIMITY_THRESHOLD_MHZ = 0.025; // ±25 kHz
const RF_CRITICAL_DELTA_MHZ = 0.0125; // ±12.5 kHz co-channel / severe overlap

function nodeRef(n: NodeBeacon) {
  return {
    instanceId: n.instanceId,
    callsign: n.callsign || 'UNKNOWN',
    nodeId: n.nodeId || '—',
    hostname: n.hostname || n.ipAddress,
    ipAddress: n.ipAddress,
  };
}

function nodeLabel(n: NodeBeacon): string {
  const idPart = n.nodeId && n.nodeId !== '—' ? `Node ${n.nodeId}` : n.hostname;
  return n.callsign && n.callsign !== 'N0CALL' ? `${idPart} (${n.callsign})` : idPart;
}

function extractNumericPorts(ports: Record<string, number | string>): Array<{ name: string; port: number }> {
  const out: Array<{ name: string; port: number }> = [];
  for (const [name, raw] of Object.entries(ports ?? {})) {
    const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/\D/g, ''));
    if (Number.isInteger(n) && n >= 1 && n <= 65535) {
      out.push({ name, port: n });
    }
  }
  return out;
}

function normalizeToneOrCc(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

function extractAslNodeNumbers(node: NodeBeacon): string[] {
  const ids = new Set<string>();
  const raw = String(node.nodeId || '').trim();
  for (const part of raw.split(/[,/\s]+/)) {
    const digits = part.replace(/\D/g, '');
    if (digits.length >= 4 && digits.length <= 7) {
      ids.add(digits);
    }
  }
  return Array.from(ids);
}

/**
 * Deterministic fleet-wide conflict engine.
 * Evaluates all active discovered beacons and returns prioritized critical/warning alerts.
 */
export function detectFleetConflicts(peers: NodeBeacon[]): ConflictAlert[] {
  const alerts: ConflictAlert[] = [];
  const seenIds = new Set<string>();

  const pushAlert = (alert: ConflictAlert) => {
    if (seenIds.has(alert.id)) return;
    seenIds.add(alert.id);
    alerts.push(alert);
  };

  // 1. Host / Container Port Collisions (Critical) — same IP + same port across 2+ instances
  const byIpPort = new Map<string, Array<{ node: NodeBeacon; portName: string; port: number }>>();
  for (const peer of peers) {
    const seenForNode = new Set<number>();
    for (const { name, port } of extractNumericPorts(peer.ports)) {
      if (seenForNode.has(port)) continue;
      seenForNode.add(port);
      const key = `${peer.ipAddress}:${port}`;
      const list = byIpPort.get(key) ?? [];
      list.push({ node: peer, portName: name, port });
      byIpPort.set(key, list);
    }
  }

  for (const [key, list] of byIpPort.entries()) {
    if (list.length < 2) continue;
    const port = list[0].port;
    const ip = list[0].node.ipAddress;
    const names = list.map((item) => nodeLabel(item.node)).join(' and ');
    const roleHint = LAN_GATEWAY_PORTS[port] ? `${LAN_GATEWAY_PORTS[port]} ` : '';
    pushAlert({
      id: `host-port:${key}`,
      severity: 'critical',
      category: 'host-port-collision',
      title: `Host Port Collision on ${ip}:${port}`,
      summary: `${names} both bind ${roleHint}Port ${port} on ${ip}.`,
      fixHint: `Reassign one instance to an unused port (e.g., ${port + 1}) in its config or Docker port mapping so sockets do not fail to bind.`,
      nodes: list.map((i) => nodeRef(i.node)),
      port,
    });
  }

  // 2. LAN Gateway Port Overlap (Warning) — different IPs sharing router NAT-forwarded gateway ports
  const byGatewayPort = new Map<number, NodeBeacon[]>();
  for (const peer of peers) {
    const seenPort = new Set<number>();
    for (const { port } of extractNumericPorts(peer.ports)) {
      if (!LAN_GATEWAY_PORTS[port] || seenPort.has(port)) continue;
      seenPort.add(port);
      const list = byGatewayPort.get(port) ?? [];
      list.push(peer);
      byGatewayPort.set(port, list);
    }
  }

  for (const [port, list] of byGatewayPort.entries()) {
    const uniqueIps = new Set(list.map((n) => n.ipAddress));
    if (list.length < 2 || uniqueIps.size < 2) continue;
    const serviceName = LAN_GATEWAY_PORTS[port];
    const desc = list.map((n) => `${nodeLabel(n)} [${n.ipAddress}]`).join(' and ');
    pushAlert({
      id: `lan-nat:${port}`,
      severity: 'warning',
      category: 'lan-gateway-overlap',
      title: `LAN Gateway NAT Overlap on Port ${port}`,
      summary: `${desc} both use ${serviceName} port ${port} on the same LAN.`,
      fixHint: `Router NAT can only forward UDP/TCP ${port} to one LAN IP. Change bindport on secondary nodes (e.g., ${port + 1}) and update your router port-forwarding rules.`,
      nodes: list.map(nodeRef),
      port,
    });
  }

  // 3. RF Frequency Proximity (Critical / Warning)
  const rfNodes = peers.filter(
    (p) =>
      (typeof p.rf?.rxFreqMhz === 'number' && Number.isFinite(p.rf.rxFreqMhz) && p.rf.rxFreqMhz > 0) ||
      (typeof p.rf?.txFreqMhz === 'number' && Number.isFinite(p.rf.txFreqMhz) && p.rf.txFreqMhz > 0)
  );

  for (let i = 0; i < rfNodes.length; i += 1) {
    for (let j = i + 1; j < rfNodes.length; j += 1) {
      const a = rfNodes[i];
      const b = rfNodes[j];
      const aRx = a.rf.rxFreqMhz ?? a.rf.txFreqMhz!;
      const aTx = a.rf.txFreqMhz ?? a.rf.rxFreqMhz!;
      const bRx = b.rf.rxFreqMhz ?? b.rf.txFreqMhz!;
      const bTx = b.rf.txFreqMhz ?? b.rf.rxFreqMhz!;

      const minDeltaMhz = Math.min(
        Math.abs(aRx - bRx),
        Math.abs(aTx - bTx),
        Math.abs(aRx - bTx),
        Math.abs(aTx - bRx)
      );

      if (minDeltaMhz > RF_PROXIMITY_THRESHOLD_MHZ + 1e-6) continue;

      const deltaKhz = Number((minDeltaMhz * 1000).toFixed(1));
      const exactPair = Math.abs(aRx - bRx) < 0.0005 && Math.abs(aTx - bTx) < 0.0005;
      const toneA = normalizeToneOrCc(a.rf.toneOrCc);
      const toneB = normalizeToneOrCc(b.rf.toneOrCc);
      const sameToneOrCc = Boolean(toneA && toneB && toneA === toneB);

      const isCritical = (exactPair && (sameToneOrCc || (!toneA && !toneB))) || minDeltaMhz < RF_CRITICAL_DELTA_MHZ;
      const pairKey = [a.instanceId, b.instanceId].sort().join('::');

      pushAlert({
        id: `rf-prox:${pairKey}`,
        severity: isCritical ? 'critical' : 'warning',
        category: 'rf-proximity',
        title: exactPair
          ? `Co-Channel RF Frequency Collision (${aRx.toFixed(4)} MHz)`
          : `RF Frequency Proximity (${deltaKhz} kHz separation)`,
        summary: exactPair
          ? `${nodeLabel(a)} and ${nodeLabel(b)} share ${aRx.toFixed(4)}/${aTx.toFixed(4)} MHz${
              sameToneOrCc ? ` with matching ${a.rf.toneOrCc}` : ''
            }.`
          : `${nodeLabel(a)} (${aRx.toFixed(4)} MHz) and ${nodeLabel(b)} (${bRx.toFixed(4)} MHz) are within ${deltaKhz} kHz (≤25 kHz).`,
        fixHint: exactPair
          ? `Shift one node by at least 25 kHz (0.025 MHz) or assign a distinct DMR Color Code / CTCSS PL tone to prevent co-channel interference.`
          : `Separate active RF frequencies by at least 50 kHz (0.050 MHz) to avoid adjacent-channel desense and splatter on nearby antennas.`,
        nodes: [nodeRef(a), nodeRef(b)],
        frequencyMhz: aRx,
        deltaKhz,
      });
    }
  }

  // 4. Duplicate Node ID / Bridge Loop (Warning)
  const byAslNode = new Map<string, NodeBeacon[]>();
  const byDmrKey = new Map<string, NodeBeacon[]>();

  for (const peer of peers) {
    const hasAsl =
      peer.software.some((s) => /asl|allstar|asterisk/i.test(s)) ||
      peer.activeModes.some((m) => /asl/i.test(m));
    if (hasAsl) {
      for (const aslId of extractAslNodeNumbers(peer)) {
        const list = byAslNode.get(aslId) ?? [];
        list.push(peer);
        byAslNode.set(aslId, list);
      }
    }

    const cleanDmr = (peer.dmrId || '').replace(/\D/g, '');
    if (cleanDmr.length === 7) {
      const ssid = (peer.dmrSsid || '').replace(/\D/g, '').padStart(2, '0');
      const dmrKey = `${cleanDmr}-${ssid}`;
      const list = byDmrKey.get(dmrKey) ?? [];
      list.push(peer);
      byDmrKey.set(dmrKey, list);
    }
  }

  for (const [aslId, list] of byAslNode.entries()) {
    if (list.length < 2) continue;
    const desc = list.map((n) => `${n.hostname} (${n.ipAddress})`).join(' and ');
    pushAlert({
      id: `dup-asl:${aslId}`,
      severity: 'warning',
      category: 'duplicate-node-id',
      title: `Duplicate AllStarLink Node ${aslId}`,
      summary: `Multiple active instances (${desc}) are advertising ASL Node ${aslId}.`,
      fixHint: `Assign unique AllStarLink node numbers or disable the duplicate instance to prevent registration flapping and audio bridge loops.`,
      nodes: list.map(nodeRef),
    });
  }

  for (const [dmrKey, list] of byDmrKey.entries()) {
    if (list.length < 2) continue;
    const [dmrId, ssid] = dmrKey.split('-');
    const desc = list.map((n) => `${nodeLabel(n)} [${n.ipAddress}]`).join(' and ');
    pushAlert({
      id: `dup-dmr:${dmrKey}`,
      severity: 'warning',
      category: 'duplicate-node-id',
      title: `Duplicate DMR ID ${dmrId} (SSID ${ssid})`,
      summary: `${desc} share DMR ID ${dmrId}${ssid !== '00' ? ` with SSID ${ssid}` : ' without distinct SSIDs'}.`,
      fixHint: `Assign unique 2-digit repeater SSIDs (e.g., ${dmrId}01 and ${dmrId}02) so BrandMeister does not disconnect or loop calls between instances.`,
      nodes: list.map(nodeRef),
    });
  }

  // Sort: critical first, then category/title
  alerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  return alerts;
}
