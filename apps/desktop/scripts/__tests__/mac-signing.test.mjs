import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildPackagerOsxSignOptions,
  MAC_SIGNING_ENV_KEYS,
  resolveMacSigningConfig,
} from '../mac-signing.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(scriptDir, '../..');

describe('resolveMacSigningConfig', () => {
  it('defaults to ad-hoc when neither CLI flag nor env var is provided', () => {
    assert.deepEqual(resolveMacSigningConfig(['node', 'package-mac.mjs'], {}), { mode: 'adhoc' });
    assert.deepEqual(
      resolveMacSigningConfig(['node', 'package-mac.mjs'], {
        [MAC_SIGNING_ENV_KEYS.identity]: '   ',
      }),
      { mode: 'adhoc' },
    );
  });

  it('resolves explicit ad-hoc values from env and CLI (including overriding env)', () => {
    for (const val of ['', '   ', '-', 'ad-hoc', 'AD-HOC']) {
      assert.deepEqual(
        resolveMacSigningConfig(['node', 'package-mac.mjs'], {
          [MAC_SIGNING_ENV_KEYS.identity]: val,
        }),
        { mode: 'adhoc' },
      );
    }

    const envWithCert = {
      [MAC_SIGNING_ENV_KEYS.identity]: 'Developer ID Application: Example Dev (TEAM123456)',
    };
    assert.deepEqual(
      resolveMacSigningConfig(['node', 'package-mac.mjs', '--sign-identity', '-'], envWithCert),
      { mode: 'adhoc' },
    );
    assert.deepEqual(
      resolveMacSigningConfig(['node', 'package-mac.mjs', '--sign-identity=-'], envWithCert),
      { mode: 'adhoc' },
    );
    assert.deepEqual(
      resolveMacSigningConfig(['node', 'package-mac.mjs', '--sign-identity', 'ad-hoc'], envWithCert),
      { mode: 'adhoc' },
    );
  });

  it('prefers CLI --sign-identity over env var and uses the last CLI value', () => {
    const config = resolveMacSigningConfig(
      [
        'node',
        'package-mac.mjs',
        '--sign-identity',
        'First Identity',
        '--sign-identity=Izzy Local Dev',
      ],
      {
        [MAC_SIGNING_ENV_KEYS.identity]: 'Developer ID Application: Example Dev (TEAM123456)',
      },
    );
    assert.deepEqual(config, {
      mode: 'identity',
      identity: 'Izzy Local Dev',
      isDeveloperId: false,
      hardenedRuntime: false,
      timestamp: 'none',
      keychain: undefined,
    });
  });

  it('throws on missing, empty, or flag-like --sign-identity values', () => {
    for (const argv of [
      ['node', 'package-mac.mjs', '--sign-identity'],
      ['node', 'package-mac.mjs', '--sign-identity', ''],
      ['node', 'package-mac.mjs', '--sign-identity', '   '],
      ['node', 'package-mac.mjs', '--sign-identity', '--install'],
      ['node', 'package-mac.mjs', '--sign-identity='],
      ['node', 'package-mac.mjs', '--sign-identity=   '],
    ]) {
      assert.throws(() => resolveMacSigningConfig(argv, {}), /--sign-identity/);
    }
  });

  it('enables hardened runtime and default Apple timestamp for Developer ID Application certs', () => {
    const config = resolveMacSigningConfig(['node', 'package-mac.mjs'], {
      [MAC_SIGNING_ENV_KEYS.identity]: 'Developer ID Application: Example Dev (TEAM123456)',
    });
    assert.deepEqual(config, {
      mode: 'identity',
      identity: 'Developer ID Application: Example Dev (TEAM123456)',
      isDeveloperId: true,
      hardenedRuntime: true,
      timestamp: undefined,
      keychain: undefined,
    });
  });

  it('disables hardened runtime and timestamp by default for Apple Development and self-signed certs', () => {
    for (const identity of [
      'Apple Development: Example Dev (TEAM123456)',
      'Izzy Local Dev',
    ]) {
      const config = resolveMacSigningConfig(['node', 'package-mac.mjs'], {
        [MAC_SIGNING_ENV_KEYS.identity]: identity,
      });
      assert.deepEqual(config, {
        mode: 'identity',
        identity,
        isDeveloperId: false,
        hardenedRuntime: false,
        timestamp: 'none',
        keychain: undefined,
      });
    }
  });

  it('supports env overrides for hardened runtime, timestamp, and keychain', () => {
    const devWithOverrides = resolveMacSigningConfig(['node', 'package-mac.mjs'], {
      [MAC_SIGNING_ENV_KEYS.identity]: 'Developer ID Application: Example Dev (TEAM123456)',
      [MAC_SIGNING_ENV_KEYS.hardenedRuntime]: '0',
      [MAC_SIGNING_ENV_KEYS.timestamp]: 'none',
      [MAC_SIGNING_ENV_KEYS.keychain]: '  /path/to/custom.keychain-db  ',
    });
    assert.deepEqual(devWithOverrides, {
      mode: 'identity',
      identity: 'Developer ID Application: Example Dev (TEAM123456)',
      isDeveloperId: true,
      hardenedRuntime: false,
      timestamp: 'none',
      keychain: '/path/to/custom.keychain-db',
    });

    const localWithOverrides = resolveMacSigningConfig(['node', 'package-mac.mjs'], {
      [MAC_SIGNING_ENV_KEYS.identity]: 'Izzy Local Dev',
      [MAC_SIGNING_ENV_KEYS.hardenedRuntime]: 'TRUE',
      [MAC_SIGNING_ENV_KEYS.timestamp]: 'http://timestamp.example.test',
    });
    assert.deepEqual(localWithOverrides, {
      mode: 'identity',
      identity: 'Izzy Local Dev',
      isDeveloperId: false,
      hardenedRuntime: true,
      timestamp: 'http://timestamp.example.test',
      keychain: undefined,
    });

    const falseAndOne = resolveMacSigningConfig(['node', 'package-mac.mjs'], {
      [MAC_SIGNING_ENV_KEYS.identity]: 'Izzy Local Dev',
      [MAC_SIGNING_ENV_KEYS.hardenedRuntime]: '1',
      [MAC_SIGNING_ENV_KEYS.timestamp]: '   ',
    });
    assert.equal(falseAndOne.hardenedRuntime, true);
    assert.equal(falseAndOne.timestamp, 'none');

    const explicitFalse = resolveMacSigningConfig(['node', 'package-mac.mjs'], {
      [MAC_SIGNING_ENV_KEYS.identity]: 'Developer ID Application: Example Dev (TEAM123456)',
      [MAC_SIGNING_ENV_KEYS.hardenedRuntime]: 'false',
    });
    assert.equal(explicitFalse.hardenedRuntime, false);

    assert.throws(
      () =>
        resolveMacSigningConfig(['node', 'package-mac.mjs'], {
          [MAC_SIGNING_ENV_KEYS.identity]: 'Izzy Local Dev',
          [MAC_SIGNING_ENV_KEYS.hardenedRuntime]: 'maybe',
        }),
      /IZZY_CODESIGN_HARDENED_RUNTIME/,
    );
  });
});

describe('buildPackagerOsxSignOptions', () => {
  const entitlementsPath = '/tmp/entitlements.mac.plist';

  it('returns false in ad-hoc mode', () => {
    assert.equal(buildPackagerOsxSignOptions({ mode: 'adhoc' }, entitlementsPath), false);
  });

  it('throws if entitlementsPath is missing in identity mode', () => {
    assert.throws(
      () =>
        buildPackagerOsxSignOptions(
          {
            mode: 'identity',
            identity: 'Izzy Local Dev',
            isDeveloperId: false,
            hardenedRuntime: false,
            timestamp: 'none',
            keychain: undefined,
          },
          '',
        ),
      /entitlementsPath/,
    );
  });

  it('sets strict osx-sign flags and preserves built-in entitlements for GPU/Renderer/Plugin helpers', () => {
    const opts = buildPackagerOsxSignOptions(
      {
        mode: 'identity',
        identity: 'Developer ID Application: Example Dev (TEAM123456)',
        isDeveloperId: true,
        hardenedRuntime: true,
        timestamp: undefined,
        keychain: '/tmp/custom.keychain-db',
      },
      entitlementsPath,
    );

    assert.ok(opts && typeof opts === 'object');
    assert.equal(opts.identity, 'Developer ID Application: Example Dev (TEAM123456)');
    assert.equal(opts.identityValidation, true);
    assert.equal(opts.keychain, '/tmp/custom.keychain-db');
    assert.equal(opts.continueOnError, false);
    assert.equal(opts.preAutoEntitlements, false);
    assert.equal(opts.preEmbedProvisioningProfile, false);
    assert.equal(opts.strictVerify, true);

    const optionsForFile = opts.optionsForFile;
    assert.equal(typeof optionsForFile, 'function');

    // Scoped helpers omit entitlements so @electron/osx-sign defaults stay intact
    for (const helperPath of [
      '/out/Izzy.app/Contents/Frameworks/Izzy Helper (GPU).app',
      '/out/Izzy.app/Contents/Frameworks/Izzy Helper (GPU).app/Contents/MacOS/Izzy Helper (GPU)',
      '/out/Izzy.app/Contents/Frameworks/Izzy Helper (Renderer).app',
      '/out/Izzy.app/Contents/Frameworks/Izzy Helper (Plugin).app',
    ]) {
      assert.deepEqual(optionsForFile(helperPath), { hardenedRuntime: true });
    }

    // Main app, generic helper, and bundled native libraries get minimal entitlements
    for (const mainOrNativePath of [
      '/out/Izzy.app',
      '/out/Izzy.app/Contents/Frameworks/Izzy Helper.app',
      '/out/Izzy.app/Contents/Resources/daemon/node_modules/@img/sharp-darwin-arm64/lib/sharp-darwin-arm64.node',
      '/out/Izzy.app/Contents/Resources/daemon/node_modules/@img/sharp-libvips-darwin-arm64/lib/libvips-cpp.dylib',
    ]) {
      assert.deepEqual(optionsForFile(mainOrNativePath), {
        hardenedRuntime: true,
        entitlements: entitlementsPath,
      });
    }
  });

  it('omits keychain when undefined and passes explicit timestamp to every file', () => {
    const opts = buildPackagerOsxSignOptions(
      {
        mode: 'identity',
        identity: 'Izzy Local Dev',
        isDeveloperId: false,
        hardenedRuntime: false,
        timestamp: 'none',
        keychain: undefined,
      },
      entitlementsPath,
    );

    assert.ok(opts && typeof opts === 'object');
    assert.equal(opts.identityValidation, false);
    assert.equal('keychain' in opts, false);
    assert.deepEqual(
      opts.optionsForFile('/out/Izzy.app/Contents/Frameworks/Izzy Helper (Renderer).app'),
      { hardenedRuntime: false, timestamp: 'none' },
    );
    assert.deepEqual(opts.optionsForFile('/out/Izzy.app'), {
      hardenedRuntime: false,
      timestamp: 'none',
      entitlements: entitlementsPath,
    });
  });

  it('disables identityValidation for Apple Development certs so codesign evaluates the codesigning policy', () => {
    const opts = buildPackagerOsxSignOptions(
      {
        mode: 'identity',
        identity: 'Apple Development: Example Dev (TEAM123456)',
        isDeveloperId: false,
        hardenedRuntime: false,
        timestamp: 'none',
        keychain: undefined,
      },
      entitlementsPath,
    );

    assert.ok(opts && typeof opts === 'object');
    assert.equal(opts.identityValidation, false);
    assert.equal(opts.continueOnError, false);
  });
});

describe('entitlements.mac.plist', () => {
  it('declares only the four required minimal entitlements', async () => {
    const plistPath = path.join(desktopDir, 'entitlements.mac.plist');
    const xml = await fs.readFile(plistPath, 'utf8');
    const keys = [...xml.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]);

    assert.deepEqual(keys, [
      'com.apple.security.cs.allow-jit',
      'com.apple.security.cs.allow-unsigned-executable-memory',
      'com.apple.security.cs.disable-library-validation',
      'com.apple.security.device.audio-input',
    ]);

    for (const forbidden of [
      'com.apple.security.app-sandbox',
      'com.apple.security.device.camera',
      'com.apple.security.device.bluetooth',
      'com.apple.security.device.print',
      'com.apple.security.device.usb',
      'com.apple.security.personal-information.location',
      'com.apple.security.personal-information.photos-library',
    ]) {
      assert.equal(xml.includes(forbidden), false, `unexpected entitlement: ${forbidden}`);
    }
  });
});
