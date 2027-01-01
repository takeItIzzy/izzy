export const MAC_SIGNING_ENV_KEYS = Object.freeze({
  identity: 'IZZY_CODESIGN_IDENTITY',
  hardenedRuntime: 'IZZY_CODESIGN_HARDENED_RUNTIME',
  timestamp: 'IZZY_CODESIGN_TIMESTAMP',
  keychain: 'IZZY_CODESIGN_KEYCHAIN',
});

const ELECTRON_SCOPED_HELPER_MARKERS = ['(GPU).app', '(Renderer).app', '(Plugin).app'];

/**
 * @typedef {{ mode: 'adhoc' }} AdhocMacSigningConfig
 */

/**
 * @typedef {{
 *   mode: 'identity',
 *   identity: string,
 *   isDeveloperId: boolean,
 *   hardenedRuntime: boolean,
 *   timestamp: string | undefined,
 *   keychain: string | undefined,
 * }} IdentityMacSigningConfig
 */

/**
 * @typedef {AdhocMacSigningConfig | IdentityMacSigningConfig} MacSigningConfig
 */

/**
 * Parses the `--sign-identity` CLI flag from argv.
 * Returns `undefined` when the flag is absent; throws when present without a non-empty value.
 *
 * @param {readonly string[]} argv
 * @returns {string | undefined}
 */
function parseSignIdentityArg(argv) {
  /** @type {string | undefined} */
  let value = undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--sign-identity') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--') || next.trim() === '') {
        throw new Error('Missing or empty value for --sign-identity');
      }
      value = next;
      i += 1;
    } else if (typeof arg === 'string' && arg.startsWith('--sign-identity=')) {
      const raw = arg.slice('--sign-identity='.length);
      if (raw.trim() === '') {
        throw new Error('Missing or empty value for --sign-identity');
      }
      value = raw;
    }
  }
  return value;
}

/**
 * Parses a boolean environment variable override.
 *
 * @param {string | undefined} raw
 * @param {string} key
 * @param {boolean} defaultValue
 * @returns {boolean}
 */
function parseBooleanEnv(raw, key, defaultValue) {
  if (raw === undefined || raw.trim() === '') {
    return defaultValue;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === '1' || normalized === 'true') return true;
  if (normalized === '0' || normalized === 'false') return false;
  throw new Error(
    `Invalid ${key} value: "${raw}" (expected one of: 1, true, 0, false)`,
  );
}

/**
 * Returns whether a path belongs to an Electron helper bundle that should keep
 * `@electron/osx-sign`'s narrower built-in entitlements.
 *
 * @param {string} filePath
 * @returns {boolean}
 */
function isElectronScopedHelperPath(filePath) {
  return ELECTRON_SCOPED_HELPER_MARKERS.some((marker) => filePath.includes(marker));
}

/**
 * Resolves macOS code signing configuration from CLI arguments and environment variables.
 * Never scans the local keychain: defaults to ad-hoc unless an identity is explicitly provided.
 *
 * @param {readonly string[]} [argv]
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {MacSigningConfig}
 */
export function resolveMacSigningConfig(argv = process.argv, env = process.env) {
  const cliIdentity = parseSignIdentityArg(argv);
  const rawIdentity =
    cliIdentity !== undefined ? cliIdentity : env[MAC_SIGNING_ENV_KEYS.identity];
  const identity = typeof rawIdentity === 'string' ? rawIdentity.trim() : '';

  if (!identity || identity === '-' || /^ad-hoc$/i.test(identity)) {
    return { mode: 'adhoc' };
  }

  const isDeveloperId = /^Developer ID Application:/i.test(identity);
  const hardenedRuntime = parseBooleanEnv(
    env[MAC_SIGNING_ENV_KEYS.hardenedRuntime],
    MAC_SIGNING_ENV_KEYS.hardenedRuntime,
    isDeveloperId,
  );
  const rawTimestamp = env[MAC_SIGNING_ENV_KEYS.timestamp];
  const timestamp =
    typeof rawTimestamp === 'string' && rawTimestamp.trim() !== ''
      ? rawTimestamp.trim()
      : isDeveloperId
        ? undefined
        : 'none';
  const rawKeychain = env[MAC_SIGNING_ENV_KEYS.keychain];
  const keychain =
    typeof rawKeychain === 'string' && rawKeychain.trim() !== ''
      ? rawKeychain.trim()
      : undefined;

  return {
    mode: 'identity',
    identity,
    isDeveloperId,
    hardenedRuntime,
    timestamp,
    keychain,
  };
}

/**
 * Builds the `osxSign` option passed to `@electron/packager`.
 * Returns `false` for ad-hoc mode.
 *
 * @param {MacSigningConfig} signingConfig
 * @param {string} entitlementsPath
 * @returns {false | Record<string, unknown>}
 */
export function buildPackagerOsxSignOptions(signingConfig, entitlementsPath) {
  if (!signingConfig || signingConfig.mode === 'adhoc') {
    return false;
  }
  if (!entitlementsPath) {
    throw new Error('Missing entitlementsPath for identity signing');
  }

  return {
    identity: signingConfig.identity,
    identityValidation: signingConfig.isDeveloperId,
    ...(signingConfig.keychain ? { keychain: signingConfig.keychain } : {}),
    continueOnError: false,
    preAutoEntitlements: false,
    preEmbedProvisioningProfile: false,
    strictVerify: true,
    /**
     * @param {string} filePath
     */
    optionsForFile(filePath) {
      const base = {
        hardenedRuntime: signingConfig.hardenedRuntime,
        ...(signingConfig.timestamp !== undefined ? { timestamp: signingConfig.timestamp } : {}),
      };
      if (isElectronScopedHelperPath(String(filePath))) {
        return base;
      }
      return {
        ...base,
        entitlements: entitlementsPath,
      };
    },
  };
}
