import os from 'node:os';
import QRCode from 'qrcode';
import type { NetworkUrl } from '../shared/protocol.js';

function isTailscaleIp(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  return (
    parts.length === 4 &&
    parts[0] === 100 &&
    parts[1] !== undefined &&
    parts[1] >= 64 &&
    parts[1] <= 127
  );
}

function isLanIp(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4) return false;
  const [a, b] = parts;
  if (a === 192 && b === 168) return true;
  if (a === 10) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  return false;
}

export async function getShareableNetworkUrls(port: number): Promise<NetworkUrl[]> {
  const ifaces = os.networkInterfaces();
  const candidates: Array<{ label: string; ip: string; priority: number }> = [];
  const seen = new Set<string>();

  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (seen.has(entry.address)) continue;
      seen.add(entry.address);

      if (isTailscaleIp(entry.address)) {
        candidates.push({ label: 'Tailscale', ip: entry.address, priority: 1 });
      } else if (isLanIp(entry.address)) {
        candidates.push({ label: 'LAN', ip: entry.address, priority: 2 });
      }
    }
  }

  candidates.sort((a, b) => a.priority - b.priority);

  const results: NetworkUrl[] = [];
  for (const item of candidates) {
    const url = `http://${item.ip}:${port}`;
    const qrSvg = await QRCode.toString(url, {
      type: 'svg',
      margin: 1,
      width: 180,
    });
    results.push({ label: item.label, url, qrSvg });
  }

  return results;
}
