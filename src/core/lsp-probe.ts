import { existsSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';

export interface LspProbeResult {
  languageId: string;
  binaryName: string;
  resolvedPath: string;
  recommendedPlugin: 'dsh-lsp-actions';
  configSnippet: {
    command: string;
    args: string[];
  };
}

interface LspCandidateSpec {
  languageId: string;
  binaries: Array<{ name: string; args: string[] }>;
}

const LSP_CANDIDATES: readonly LspCandidateSpec[] = [
  {
    languageId: 'typescript',
    binaries: [
      { name: 'typescript-language-server', args: ['--stdio'] },
      { name: 'vtsls', args: ['--stdio'] },
    ],
  },
  {
    languageId: 'python',
    binaries: [
      { name: 'pyright-langserver', args: ['--stdio'] },
      { name: 'basedpyright-langserver', args: ['--stdio'] },
      { name: 'ruff', args: ['server'] },
    ],
  },
  {
    languageId: 'rust',
    binaries: [{ name: 'rust-analyzer', args: [] }],
  },
  {
    languageId: 'go',
    binaries: [{ name: 'gopls', args: [] }],
  },
  {
    languageId: 'cpp',
    binaries: [{ name: 'clangd', args: [] }],
  },
  {
    languageId: 'java',
    binaries: [{ name: 'jdtls', args: [] }],
  },
];

function findBinaryInDirs(
  binaryName: string,
  dirs: readonly string[],
  platform: NodeJS.Platform,
): string | null {
  const extensions = platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of dirs) {
    if (!dir) continue;
    for (const ext of extensions) {
      const candidate = join(dir, `${binaryName}${ext}`);
      try {
        if (existsSync(candidate) && statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // Ignore unreadable PATH segments
      }
    }
  }
  return null;
}

/**
 * Pure read-only PATH probe for local LSP binaries (never executes subprocesses).
 */
export function probeLocalLspServers(
  envPath: string = process.env.PATH ?? '',
  platform: NodeJS.Platform = process.platform,
): LspProbeResult[] {
  const sep = platform === 'win32' ? ';' : delimiter;
  const dirs = envPath
    .split(sep)
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);

  const results: LspProbeResult[] = [];
  for (const spec of LSP_CANDIDATES) {
    for (const bin of spec.binaries) {
      const resolved = findBinaryInDirs(bin.name, dirs, platform);
      if (resolved) {
        results.push({
          languageId: spec.languageId,
          binaryName: bin.name,
          resolvedPath: resolved,
          recommendedPlugin: 'dsh-lsp-actions',
          configSnippet: {
            command: bin.name,
            args: [...bin.args],
          },
        });
        break;
      }
    }
  }
  return results;
}
