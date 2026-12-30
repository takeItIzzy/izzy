import os from 'node:os';

const SKIP_IFACE_PREFIXES = ['utun', 'awdl', 'llw', 'bridge', 'docker', 'veth', 'lo', 'tun', 'tap'];

function isRfc1918Ipv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  return false;
}

function scoreInterface(name: string, ip: string): number {
  const lower = name.toLowerCase();
  if (SKIP_IFACE_PREFIXES.some((prefix) => lower.startsWith(prefix))) return -1;
  // Skip link-local and Tailscale CGNAT addresses
  if (ip.startsWith('169.254.') || ip.startsWith('100.64.')) return -1;

  let score = 0;
  if (isRfc1918Ipv4(ip)) score += 100;
  if (lower === 'en0' || lower === 'wlan0') score += 50;
  else if (lower === 'en1' || lower.startsWith('eth') || lower.startsWith('wlan')) score += 30;
  else if (lower.startsWith('en')) score += 20;
  return score;
}

export function detectPrimaryLanIpv4(): string | null {
  const interfaces = os.networkInterfaces();
  let bestIp: string | null = null;
  let bestScore = 0;

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.internal || addr.family !== 'IPv4') continue;
      const score = scoreInterface(name, addr.address);
      if (score > bestScore) {
        bestScore = score;
        bestIp = addr.address;
      }
    }
  }
  return bestIp;
}

export function isPrivateLanHost(hostHeader: string): boolean {
  const trimmed = hostHeader.split(',')[0]?.trim() ?? '';
  if (!trimmed) return false;
  const hostname = trimmed.startsWith('[')
    ? ''
    : (trimmed.split(':')[0] ?? '').trim();
  if (!hostname) return false;
  return isRfc1918Ipv4(hostname);
}
