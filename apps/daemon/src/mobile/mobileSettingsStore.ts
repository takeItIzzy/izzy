import fs from 'node:fs';
import path from 'node:path';
import { ShareDomainConfigSchema, type ShareDomainConfig } from '@izzy/shared';

interface PersistedMobileSettings {
  savedRemoteOrigin?: string | null;
  notificationsEnabled?: boolean;
  shareDomainConfig?: ShareDomainConfig | null;
}

export class MobileSettingsStore {
  private readonly filePath: string;

  constructor(izzyHome: string) {
    this.filePath = path.join(izzyHome, 'mobile-settings.json');
  }

  private readRaw(): PersistedMobileSettings {
    try {
      if (!fs.existsSync(this.filePath)) return {};
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as PersistedMobileSettings) : {};
    } catch {
      return {};
    }
  }

  getSavedRemoteOrigin(): string | null {
    try {
      const parsed = this.readRaw();
      if (typeof parsed.savedRemoteOrigin === 'string' && parsed.savedRemoteOrigin.trim()) {
        return new URL(parsed.savedRemoteOrigin.trim()).origin;
      }
      return null;
    } catch {
      return null;
    }
  }

  getNotificationsEnabled(): boolean {
    const parsed = this.readRaw();
    return parsed.notificationsEnabled !== false;
  }

  setSavedRemoteOrigin(origin: string | null): void {
    const existing = this.readRaw();
    const normalized = origin ? new URL(origin.trim()).origin : null;
    this.writeRaw({
      ...existing,
      savedRemoteOrigin: normalized,
    });
  }

  getShareDomainConfig(): ShareDomainConfig | null {
    const parsed = this.readRaw();
    if (!parsed.shareDomainConfig) return null;
    const validated = ShareDomainConfigSchema.safeParse(parsed.shareDomainConfig);
    return validated.success ? validated.data : null;
  }

  setShareDomainConfig(config: ShareDomainConfig | null): void {
    const existing = this.readRaw();
    const normalized = config ? ShareDomainConfigSchema.parse(config) : null;
    this.writeRaw({
      ...existing,
      shareDomainConfig: normalized,
    });
  }

  private writeRaw(payload: PersistedMobileSettings): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, `${JSON.stringify(payload, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.chmodSync(this.filePath, 0o600);
  }
}
