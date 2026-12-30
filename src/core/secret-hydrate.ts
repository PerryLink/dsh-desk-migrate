import type { SecretFinding } from './engine.js';

export interface HydrationEntry {
  itemId: string;
  sourcePath: string;
  patternName: string;
  redactedPreview: string;
  keyseamRef: string;
  keyseamPlaceholder: string;
  nativeCredentialAlias: string;
  nativeCredentialPlaceholder: string;
  targetSurface: 'dsh-keyseam' | 'dsh-native-credentials' | 'both';
}

export interface HydrationManifest {
  totalSecrets: number;
  zeroPlaintextGuaranteed: true;
  recommendedBackends: readonly ['os-keyring', '1password-cli', 'bitwarden-cli'];
  entries: HydrationEntry[];
  steps: string[];
}

/**
 * Convert a `keyseam://migrated/...` URI into a DSH native `${credential:REF}` safe alias (`[A-Z0-9_]`).
 */
export function toNativeCredentialAlias(keyseamRef: string): string {
  const normalized = keyseamRef
    .replace(/^keyseam:\/\//i, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
    .slice(0, 64);
  return normalized.length > 0 ? normalized : 'MIGRATED_CREDENTIAL';
}

/**
 * Build a zero-plaintext dual-track hydration plan bridging `${KEYSEAM_REF:...}`
 * (for PerryLink plugins) and DSH native `${credential:REF}` (for built-in MCP / providers).
 */
export function buildHydrationManifest(findings: readonly SecretFinding[]): HydrationManifest {
  const entries: HydrationEntry[] = findings.map((f) => {
    const alias = toNativeCredentialAlias(f.recommendedKeyseamRef);
    const isProviderOrMcp =
      f.patternName === 'openai_or_deepseek_sk' || f.patternName === 'bearer_token';
    return {
      itemId: f.itemId,
      sourcePath: f.sourcePath,
      patternName: f.patternName,
      redactedPreview: f.redactedPreview,
      keyseamRef: f.recommendedKeyseamRef,
      keyseamPlaceholder: `\${KEYSEAM_REF:${f.recommendedKeyseamRef}}`,
      nativeCredentialAlias: alias,
      nativeCredentialPlaceholder: `\${credential:${alias}}`,
      targetSurface: isProviderOrMcp ? 'both' : 'dsh-keyseam',
    };
  });

  const steps: string[] =
    entries.length === 0
      ? ['No stripped secrets require hydration.']
      : [
          '1. Keep all migrated config files using placeholders only — never paste plaintext keys back into JSON/YAML.',
          '2. For PerryLink plugins (dsh-keyseam), hydrate each `keyseamRef` into OS Keyring / 1Password CLI / Bitwarden CLI with explicit `allowedHosts` and `allowedPlugins`.',
          '3. For DSH built-in MCP servers or model providers, register the corresponding `nativeCredentialAlias` in DSH credentials so `${credential:<ALIAS>}` resolves in host memory.',
        ];

  return {
    totalSecrets: entries.length,
    zeroPlaintextGuaranteed: true,
    recommendedBackends: ['os-keyring', '1password-cli', 'bitwarden-cli'],
    entries,
    steps,
  };
}
