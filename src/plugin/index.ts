import type { Context } from '@deepseek-ai/cordis';
import { createDeskMigrateTools } from './tools.js';

export const name = 'dsh-desk-migrate';
export const inject = ['tools'] as const;

interface ToolRegistryLike {
  register(tool: unknown): (() => void) | void;
}

export interface DeskMigratePluginConfig {
  /** When true, only read-only inspection tools are registered (omits apply/rollback). */
  readOnly?: boolean;
}

export function apply(ctx: Context, config?: DeskMigratePluginConfig): void {
  const fiber = (ctx as unknown as { fiber?: { isDisposed?: boolean; signal?: AbortSignal; uid?: number | null } }).fiber;
  if (fiber?.isDisposed || fiber?.signal?.aborted || fiber?.uid === null) {
    return;
  }

  const readOnly = Boolean(config?.readOnly);

  ctx.effect(() => {
    const registry = (ctx as unknown as { tools?: ToolRegistryLike }).tools;
    if (!registry || typeof registry.register !== 'function') {
      return () => {};
    }
    const disposers: Array<() => void> = [];
    for (const tool of createDeskMigrateTools({ readOnly })) {
      const dispose = registry.register(tool);
      if (typeof dispose === 'function') {
        disposers.push(dispose);
      }
    }
    return () => {
      for (let i = disposers.length - 1; i >= 0; i -= 1) {
        disposers[i]();
      }
    };
  }, 'dsh-desk-migrate: tools');
}
