import { z } from 'zod';

import {
  truncateToolOutput,
  type AgentSpace,
  type PixoryPluginModule,
} from '../../agent-core';

export interface SpillEntry {
  spillId: string;
  space: AgentSpace;
  threadId: string;
  runId: string;
  callId: string;
  toolName: string;
  content: string;
  totalCodePoints: number;
  createdAt: number;
}

export interface SpillStore {
  put(entry: Omit<SpillEntry, 'createdAt' | 'totalCodePoints'>): Promise<SpillEntry> | SpillEntry;
  get(space: AgentSpace, spillId: string): Promise<SpillEntry | null> | SpillEntry | null;
  clearThread(space: AgentSpace, threadId: string): Promise<void> | void;
  clearSpace(space: AgentSpace): Promise<void> | void;
}

export class InMemorySpillStore implements SpillStore {
  private readonly entries = new Map<string, SpillEntry>();
  private readonly maxEntries: number;

  public constructor(maxEntries = 128) {
    this.maxEntries = Math.max(8, maxEntries);
  }

  private compositeKey(space: AgentSpace, spillId: string): string {
    return `${space}::${spillId}`;
  }

  public put(entry: Omit<SpillEntry, 'createdAt' | 'totalCodePoints'>): SpillEntry {
    const key = this.compositeKey(entry.space, entry.spillId);
    const fullEntry: SpillEntry = {
      ...entry,
      totalCodePoints: Array.from(entry.content).length,
      createdAt: Date.now(),
    };
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, fullEntry);
    return fullEntry;
  }

  public get(space: AgentSpace, spillId: string): SpillEntry | null {
    const entry = this.entries.get(this.compositeKey(space, spillId));
    if (!entry || entry.space !== space) {
      return null;
    }
    return entry;
  }

  public clearThread(space: AgentSpace, threadId: string): void {
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.space === space && entry.threadId === threadId) {
        this.entries.delete(key);
      }
    }
  }

  public clearSpace(space: AgentSpace): void {
    const prefix = `${space}::`;
    for (const key of Array.from(this.entries.keys())) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
      }
    }
  }

  public size(space?: AgentSpace): number {
    if (!space) return this.entries.size;
    let count = 0;
    const prefix = `${space}::`;
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) count += 1;
    }
    return count;
  }
}

export interface SpillStorageDriver {
  writeText(filePath: string, text: string): Promise<void> | void;
  readText(filePath: string): Promise<string> | string;
  deleteFile(filePath: string): Promise<void> | void;
  deleteDir(dirPath: string): Promise<void> | void;
  exists(targetPath: string): Promise<boolean> | boolean;
  ensureDir(dirPath: string): Promise<void> | void;
  getBaseDir?(space: AgentSpace): string;
}

export interface FileBackedSpillStoreOptions {
  maxMemoryEntries?: number;
  driver?: SpillStorageDriver;
  baseDir?: string;
}

export class FileBackedSpillStore implements SpillStore {
  private readonly memoryStore: InMemorySpillStore;
  private readonly driver?: SpillStorageDriver;
  private readonly baseDir?: string;

  public constructor(options?: FileBackedSpillStoreOptions) {
    this.memoryStore = new InMemorySpillStore(options?.maxMemoryEntries ?? 64);
    this.driver = options?.driver;
    this.baseDir = options?.baseDir;
  }

  private resolveFilePath(space: AgentSpace, spillId: string): string | null {
    const safeId = spillId.replace(/[^a-zA-Z0-9_-]/g, '_');
    if (this.baseDir) {
      return `${this.baseDir}/${space}/${safeId}.json`;
    }
    if (this.driver?.getBaseDir) {
      return `${this.driver.getBaseDir(space)}/spill_${space}/${safeId}.json`;
    }
    return null;
  }

  private resolveDirPath(space: AgentSpace): string | null {
    if (this.baseDir) {
      return `${this.baseDir}/${space}`;
    }
    if (this.driver?.getBaseDir) {
      return `${this.driver.getBaseDir(space)}/spill_${space}`;
    }
    return null;
  }

  public async put(entry: Omit<SpillEntry, 'createdAt' | 'totalCodePoints'>): Promise<SpillEntry> {
    const memoryEntry = this.memoryStore.put(entry);
    if (this.driver) {
      const filePath = this.resolveFilePath(entry.space, entry.spillId);
      const dirPath = this.resolveDirPath(entry.space);
      if (filePath && dirPath) {
        try {
          await this.driver.ensureDir(dirPath);
          await this.driver.writeText(filePath, JSON.stringify(memoryEntry));
        } catch (err) {
          void err;
        }
      }
    }
    return memoryEntry;
  }

  public async get(space: AgentSpace, spillId: string): Promise<SpillEntry | null> {
    const cached = this.memoryStore.get(space, spillId);
    if (cached) {
      return cached;
    }
    if (this.driver) {
      const filePath = this.resolveFilePath(space, spillId);
      if (filePath) {
        try {
          const exists = await this.driver.exists(filePath);
          if (exists) {
            const raw = await this.driver.readText(filePath);
            const parsed = JSON.parse(raw) as SpillEntry;
            if (parsed && parsed.space === space && parsed.spillId === spillId) {
              this.memoryStore.put(parsed);
              return parsed;
            }
          }
        } catch (err) {
          void err;
        }
      }
    }
    return null;
  }

  public async clearThread(space: AgentSpace, threadId: string): Promise<void> {
    this.memoryStore.clearThread(space, threadId);
  }

  public async clearSpace(space: AgentSpace): Promise<void> {
    this.memoryStore.clearSpace(space);
    if (this.driver) {
      const dirPath = this.resolveDirPath(space);
      if (dirPath) {
        try {
          await this.driver.deleteDir(dirPath);
        } catch (err) {
          void err;
        }
      }
    }
  }

  public size(space?: AgentSpace): number {
    return this.memoryStore.size(space);
  }
}

function sliceByCodePointsHeadTail(text: string, maxChars: number): string {
  const cps = Array.from(text);
  if (cps.length <= maxChars) {
    return text;
  }
  const headLen = Math.max(1, Math.floor(maxChars * 0.6));
  const tailLen = Math.max(1, maxChars - headLen);
  return `${cps.slice(0, headLen).join('')}\n... [省略中间内容] ...\n${cps.slice(cps.length - tailLen).join('')}`;
}

const spillReadInputSchema = z.object({
  spillId: z.string().min(1).max(160),
  offsetChars: z.number().int().min(0).optional(),
  limitChars: z.number().int().min(100).max(20000).optional(),
});

const spillPolicySettingsSchema = z.object({
  inlineMaxChars: z.number().int().min(1000).max(50000).optional(),
});

export interface SpillPolicyPluginOptions {
  store?: SpillStore;
  inlineMaxChars?: number;
}

/**
 * §24.4-4 可恢复大输出落盘策略插件（对标 dsh-spill-policy）：
 * - 在 tools/post-execute (prepend: true) 拦截超出内联上限的工具返回；
 * - 全文写入按空间/线程隔离的 SpillStore，向模型返回头尾切片 + `spill://<spillId>` 读取指针；
 * - 注册并发安全的只读工具 `spill_read`，且严格隔离在当前 space 内读取；
 * - 落盘失败时无感降级到 `truncateToolOutput`。
 */
export function createSpillPolicyPlugin(options?: SpillPolicyPluginOptions): PixoryPluginModule {
  const defaultStore = options?.store ?? new InMemorySpillStore();

  return {
    id: 'pixory.spill-policy',
    apiVersion: 1,
    name: '大输出可恢复溢出策略（Spill Policy）',
    version: '1.0.0',
    category: 'system',
    spacePolicy: 'all',
    settingsSchema: spillPolicySettingsSchema,
    apply(ctx, config) {
      const parsed = spillPolicySettingsSchema.safeParse(config ?? {});
      const inlineMaxChars = parsed.success && parsed.data.inlineMaxChars
        ? parsed.data.inlineMaxChars
        : options?.inlineMaxChars ?? 12_000;
      const space = ctx.space;
      const store = options?.store ?? defaultStore;

      ctx.tools.register({
        id: 'spill_read',
        name: 'spill_read',
        description: '按字符偏移分页读取被溢出存储保存的完整工具返回内容（仅限当前空间与会话）',
        inputSchema: spillReadInputSchema,
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        isConcurrencySafe: () => true,
        async execute(args, execCtx) {
          const cleanId = args.spillId.replace(/^spill:\/\//, '').trim();
          const entry = await store.get(execCtx.space, cleanId);
          if (!entry) {
            return {
              ok: false,
              llmContent: `未找到当前空间下对应的溢出记录: ${cleanId}`,
              provenance: 'local_derived',
              error: {
                code: 'SPILL_NOT_FOUND',
                message: `未找到溢出记录: ${cleanId}`,
                retryable: false,
              },
            };
          }
          const cps = Array.from(entry.content);
          const offset = Math.max(0, Math.min(cps.length, args.offsetChars ?? 0));
          const limit = Math.max(100, Math.min(20_000, args.limitChars ?? 6_000));
          const slice = cps.slice(offset, offset + limit).join('');
          const nextOffset = offset + limit;
          return {
            ok: true,
            llmContent: JSON.stringify({
              spillId: entry.spillId,
              toolName: entry.toolName,
              offsetChars: offset,
              returnedChars: Array.from(slice).length,
              totalChars: cps.length,
              hasMore: nextOffset < cps.length,
              ...(nextOffset < cps.length ? { nextOffsetChars: nextOffset } : {}),
              content: slice,
            }),
            provenance: 'local_derived',
          };
        },
      });

      ctx.on(
        'tools/post-execute',
        async (exec, out, next) => {
          const decision = await next();
          if (decision.kind === 'block') {
            return decision;
          }
          const rawContent = decision.content ?? out.llmContent;
          const totalCodePoints = Array.from(rawContent).length;
          if (totalCodePoints <= inlineMaxChars || exec.toolName === 'spill_read') {
            return decision;
          }

          const spillId = `${exec.runId}_${exec.callId}`;
          try {
            const saved = await store.put({
              spillId,
              space,
              threadId: exec.threadId,
              runId: exec.runId,
              callId: exec.callId,
              toolName: exec.toolName,
              content: rawContent,
            });
            const previewBudget = Math.max(400, inlineMaxChars - 320);
            const preview = sliceByCodePointsHeadTail(rawContent, previewBudget);
            const pointerNote =
              `\n\n[完整输出共 ${saved.totalCodePoints} 字符，已保存至 spill://${saved.spillId}。如需查看细节请调用 spill_read({ spillId: "${saved.spillId}", offsetChars: 0 })]`;
            return {
              kind: 'accept',
              content: `${preview}${pointerNote}`,
              ...(decision.additionalContexts ? { additionalContexts: decision.additionalContexts } : {}),
            };
          } catch {
            // 落盘失败时安全退回内置头尾截断，不中断 Agent 主循环
            return {
              kind: 'accept',
              content: truncateToolOutput(rawContent, inlineMaxChars).text,
              ...(decision.additionalContexts ? { additionalContexts: decision.additionalContexts } : {}),
            };
          }
        },
        { prepend: true },
      );

      ctx.effect(() => {
        return store.clearSpace(space);
      });
    },
  };
}

export const spillPolicyPlugin: PixoryPluginModule = createSpillPolicyPlugin();
