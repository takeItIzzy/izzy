import fs from 'node:fs';
import path from 'node:path';
import { generateVAPIDKeys } from 'web-push';

export interface VapidKeys {
  readonly publicKey: string;
  readonly privateKey: string;
  readonly subject: string;
}

const DEFAULT_SUBJECT = 'https://github.com/takeItIzzy/izzy';

function resolveDefaultSubject(): string {
  const fromEnv = process.env.IZZY_VAPID_SUBJECT?.trim();
  if (fromEnv && isValidNonLocalSubject(fromEnv)) {
    return fromEnv;
  }
  return DEFAULT_SUBJECT;
}

function isValidNonLocalSubject(subject: unknown): subject is string {
  if (typeof subject !== 'string' || subject.trim().length === 0) return false;
  let parsed: URL;
  try {
    parsed = new URL(subject.trim());
  } catch {
    return false;
  }
  if (parsed.protocol === 'https:') {
    const host = parsed.hostname.toLowerCase();
    return (
      Boolean(host) &&
      host !== 'localhost' &&
      host !== '127.0.0.1' &&
      host !== '::1' &&
      !host.endsWith('.localhost') &&
      host.includes('.')
    );
  }
  if (parsed.protocol === 'mailto:') {
    const addr = parsed.pathname.trim().toLowerCase();
    const atIdx = addr.lastIndexOf('@');
    if (atIdx <= 0 || atIdx === addr.length - 1) return false;
    const domain = addr.slice(atIdx + 1);
    return (
      domain !== 'localhost' &&
      !domain.endsWith('.localhost') &&
      domain.includes('.') &&
      !domain.startsWith('.') &&
      !domain.endsWith('.')
    );
  }
  return false;
}

export class VapidKeyStore {
  private readonly filePath: string;
  private cached: VapidKeys | null = null;

  constructor(izzyHome: string) {
    this.filePath = path.join(izzyHome, 'vapid.json');
  }

  getFilePath(): string {
    return this.filePath;
  }

  getKeys(): VapidKeys {
    const envSubjectRaw = process.env.IZZY_VAPID_SUBJECT?.trim();
    const envSubject =
      envSubjectRaw && isValidNonLocalSubject(envSubjectRaw) ? envSubjectRaw : null;

    if (this.cached) {
      return envSubject ? { ...this.cached, subject: envSubject } : this.cached;
    }

    if (fs.existsSync(this.filePath)) {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<VapidKeys>;
      if (
        typeof parsed.publicKey === 'string' &&
        parsed.publicKey.length > 0 &&
        typeof parsed.privateKey === 'string' &&
        parsed.privateKey.length > 0
      ) {
        const subjectValid = isValidNonLocalSubject(parsed.subject);
        const keys: VapidKeys = {
          publicKey: parsed.publicKey,
          privateKey: parsed.privateKey,
          subject: subjectValid ? parsed.subject.trim() : resolveDefaultSubject(),
        };
        if (!subjectValid) {
          fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
          fs.writeFileSync(this.filePath, `${JSON.stringify(keys, null, 2)}\n`, {
            encoding: 'utf8',
            mode: 0o600,
          });
          fs.chmodSync(this.filePath, 0o600);
        }
        this.cached = keys;
        return envSubject ? { ...keys, subject: envSubject } : keys;
      }
    }

    const generated = generateVAPIDKeys();
    const keys: VapidKeys = {
      publicKey: generated.publicKey,
      privateKey: generated.privateKey,
      subject: resolveDefaultSubject(),
    };
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, `${JSON.stringify(keys, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.chmodSync(this.filePath, 0o600);
    this.cached = keys;
    return keys;
  }
}
