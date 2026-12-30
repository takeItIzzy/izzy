import crypto from 'node:crypto';

const TOKEN_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function generateShareToken(length = 10): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += TOKEN_ALPHABET[bytes[i]! % TOKEN_ALPHABET.length]!;
  }
  return out;
}

export function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasscode(passcode: string, storedHash: string): boolean {
  const sep = storedHash.indexOf(':');
  if (sep <= 0) return false;
  const salt = storedHash.slice(0, sep);
  const expectedHex = storedHash.slice(sep + 1);
  if (!salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = crypto.scryptSync(passcode, salt, expected.length);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function hashAuthorKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function isValidJpegBuffer(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

export function buildPasscodeCookieValue(
  secret: string,
  shareId: string,
  passcodeHash: string | null,
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`izzy-share-pass:${shareId}:${passcodeHash ?? ''}`)
    .digest('base64url')
    .slice(0, 32);
}

export function verifyPasscodeCookieValue(
  secret: string,
  shareId: string,
  passcodeHash: string | null,
  value: string | null,
): boolean {
  if (!passcodeHash) return true;
  if (!value) return false;
  const expected = Buffer.from(buildPasscodeCookieValue(secret, shareId, passcodeHash), 'utf8');
  const actual = Buffer.from(value, 'utf8');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function buildDefaultPreflightReport(
  targetKind: 'artifact_html' | 'local_server',
  opts: {
    readonly hasDomainConfig: boolean;
    readonly port?: number;
    readonly daemonPort?: number;
    readonly mcpPort?: number | null;
  },
) {
  const errors: Array<{
    code: 'SHARE_DOMAIN_UNCONFIGURED' | 'SHARE_DEV_DAEMON_PORT_FORBIDDEN';
    severity: 'error';
    message: string;
    fixHint: string;
  }> = [];
  if (!opts.hasDomainConfig) {
    errors.push({
      code: 'SHARE_DOMAIN_UNCONFIGURED',
      severity: 'error',
      message: '尚未配置分享域名',
      fixHint: '在设置或远程连接中配置 baseDomain（如 example.com）',
    });
  }
  if (targetKind === 'local_server' && opts.port !== undefined) {
    if (opts.port === opts.daemonPort || (opts.mcpPort && opts.port === opts.mcpPort)) {
      errors.push({
        code: 'SHARE_DEV_DAEMON_PORT_FORBIDDEN',
        severity: 'error',
        message: `禁止分享 Izzy 服务自身端口 ${opts.port}`,
        fixHint: '请改用业务开发服务器端口',
      });
    }
  }
  return {
    ok: errors.length === 0,
    targetKind,
    errors,
    warnings: [],
    checkedAt: Date.now(),
  };
}
