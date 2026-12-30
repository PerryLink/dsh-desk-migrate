import {
  scanMigrateSources,
  type DiscoveredItem,
  type MigrateSourceKind,
  type SecretFinding,
} from './engine.js';
import { probeLocalLspServers, type LspProbeResult } from './lsp-probe.js';
import { generateCordisPatch, type CordisPatchPlan, type PatchGenOptions } from './patch-gen.js';
import { buildHydrationManifest, type HydrationManifest } from './secret-hydrate.js';

export interface DoctorInput {
  sourceRoots: Array<{ source: MigrateSourceKind; rootDir: string }>;
  envPath?: string;
  platform?: NodeJS.Platform;
  patchOptions?: PatchGenOptions;
}

export interface DoctorReport {
  summary: {
    sourcesDetected: MigrateSourceKind[];
    totalItems: number;
    byCategory: Record<string, number>;
    lspServerCount: number;
    secretsDetected: number;
    restartsRequired: 1;
  };
  items: DiscoveredItem[];
  secretFindings: SecretFinding[];
  lspServers: LspProbeResult[];
  hydrationManifest: HydrationManifest;
  cordisPatch: CordisPatchPlan;
  successionNotice: string;
}

/**
 * One-shot read-only Migration Doctor: scans external agent/IDE sources,
 * probes local PATH LSP servers, generates a zero-plaintext dual-track hydration plan,
 * and outputs a single merged `cordis.patch.yml` (reducing 6-9 restarts to 1).
 */
export function runMigrationDoctor(input: DoctorInput): DoctorReport {
  const scan = scanMigrateSources({ sourceRoots: input.sourceRoots });
  const lspServers = probeLocalLspServers(input.envPath, input.platform);
  const hydrationManifest = buildHydrationManifest(scan.secretFindings);
  const cordisPatch = generateCordisPatch({
    items: scan.items,
    lspServers,
    secretCount: scan.secretFindings.length,
    options: input.patchOptions,
  });

  const byCategory: Record<string, number> = {};
  const sourceSet = new Set<MigrateSourceKind>();
  for (const item of scan.items) {
    sourceSet.add(item.source);
    byCategory[item.category] = (byCategory[item.category] ?? 0) + 1;
  }

  return {
    summary: {
      sourcesDetected: [...sourceSet],
      totalItems: scan.items.length,
      byCategory,
      lspServerCount: lspServers.length,
      secretsDetected: scan.secretFindings.length,
      restartsRequired: 1,
    },
    items: scan.items,
    secretFindings: scan.secretFindings,
    lspServers,
    hydrationManifest,
    cordisPatch,
    successionNotice:
      'dsh-desk-migrate v0.2.0 is the unified migration entrypoint succeeding dsh-claude-move (Timed-Sunset: 2027-06-18).',
  };
}
