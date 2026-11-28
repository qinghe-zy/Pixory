/**
 * 交互式代码与图形工件沙箱插件（artifact-studio）
 *
 * 复用 sandboxAssembler 与 fuzzyPatcher 差分机制：
 * 1. 支持创建（artifact_create）、SEARCH/REPLACE 或 hunk 修补（artifact_patch）、行切片读取（artifact_read）；
 * 2. 若当前运行处于外部污点状态（taintLevel === 1），自动升级并固化严格污点 CSP 策略；
 * 3. 与 ArtifactStoreAdapter 解耦，自带双空间隔离的内存兜底存储，确保零配置亦可完整运作。
 */
import { z } from 'zod';
import {
  PLUGIN_API_VERSION,
  type AgentArtifactRef,
  type AgentToolOutput,
  type PixoryPluginModule,
  type PluginContext,
} from '../../agent-core/kernel/types';
import type { ArtifactStoreAdapter } from '../../services/agent/host/agentHostPorts';
import {
  applySearchReplacePatch,
  buildSandboxAssembly,
} from '../../services/sandbox/sandboxAssembler';
import { applyBatchSafely } from '../../services/sandbox/diff/fuzzyPatcher';

const settingsSchema = z.object({
  strictCspWhenTainted: z.boolean().default(true),
});

export const CLEAN_ARTIFACT_CSP = "default-src 'self' 'unsafe-inline' data: blob:;";
export const TAINTED_ARTIFACT_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none';";

function createStandaloneArtifactStore(): ArtifactStoreAdapter {
  const store = new Map<string, {
    id: string;
    space: 'normal' | 'personal';
    title: string;
    kind: 'sandbox_html' | 'sandbox_svg' | 'document';
    language: string;
    code: string;
    baseUrl?: string;
    tainted: boolean;
    cspPolicy: string;
    version: number;
    updatedAt: string;
  }>();
  const keyFor = (space: 'normal' | 'personal', id: string) => `${space}:${id}`;

  return {
    async create(input) {
      const id = input.artifactId || `art_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const entry = {
        id,
        space: input.space,
        title: input.title,
        kind: input.kind,
        language: input.language,
        code: input.code,
        baseUrl: input.baseUrl,
        tainted: input.tainted,
        cspPolicy: input.cspPolicy,
        version: 1,
        updatedAt: new Date().toISOString(),
      };
      store.set(keyFor(input.space, id), entry);
      return entry;
    },
    async patch(input) {
      const k = keyFor(input.space, input.artifactId);
      const existing = store.get(k);
      if (!existing) throw new Error(`未找到 Artifact (${input.artifactId})`);
      const next = {
        ...existing,
        title: input.title ?? existing.title,
        code: input.code !== undefined ? input.code : existing.code,
        tainted: input.tainted !== undefined ? (existing.tainted || input.tainted) : existing.tainted,
        cspPolicy:
          (input.tainted !== undefined ? (existing.tainted || input.tainted) : existing.tainted)
            ? TAINTED_ARTIFACT_CSP
            : existing.cspPolicy,
        version: existing.version + 1,
        updatedAt: new Date().toISOString(),
      };
      store.set(k, next);
      return next;
    },
    async get(space, artifactId) {
      return store.get(keyFor(space, artifactId)) ?? null;
    },
  };
}

function resolveArtifactKind(language: string): 'sandbox_html' | 'sandbox_svg' | 'document' {
  const lower = language.toLowerCase();
  if (lower === 'svg') return 'sandbox_svg';
  if (lower === 'html' || lower === 'htm') return 'sandbox_html';
  return 'document';
}

function normalizeArtifactLanguage(
  rawLang: string | undefined,
  code: string,
): 'html' | 'svg' | 'markdown' | 'mermaid' | 'json' | 'text' {
  const lower = (rawLang || '').trim().toLowerCase();
  if (lower === 'html' || lower === 'htm' || lower === 'html5' || lower === 'xhtml') return 'html';
  if (lower === 'svg' || lower === 'xml+svg' || lower === 'image/svg+xml') return 'svg';
  if (lower === 'markdown' || lower === 'md') return 'markdown';
  if (lower === 'mermaid') return 'mermaid';
  if (lower === 'json') return 'json';
  if (lower === 'text' || lower === 'txt' || lower === 'plain') return 'text';
  const trimmed = code.trimStart();
  if (/^<svg\b/i.test(trimmed)) return 'svg';
  if (/^(?:<!doctype\s+html\b|<html\b|<head\b|<body\b|<style\b|<div\b|<section\b|<canvas\b)/i.test(trimmed)) {
    return 'html';
  }
  return 'html';
}

export function createArtifactStudioPlugin(injectedStore?: ArtifactStoreAdapter): PixoryPluginModule {
  const store = injectedStore ?? createStandaloneArtifactStore();

  return {
    id: 'artifact-studio',
    apiVersion: PLUGIN_API_VERSION,
    name: '交互式工件工作台',
    version: '1.0.0',
    icon: 'layers',
    category: 'capability',
    spacePolicy: 'all',
    settingsSchema,

    apply(ctx: PluginContext, rawConfig: Record<string, unknown>): void {
      const cfg = settingsSchema.parse(rawConfig ?? {});

      ctx.tools.register({
        id: 'artifact-studio:artifact_create',
        name: 'artifact_create',
        description: '创建交互式 HTML / SVG / Markdown / Mermaid 工件卡片并生成预览组装元数据。',
        inputSchema: z.object({
          title: z.string().optional(),
          language: z.string().optional(),
          code: z.string().max(300_000).optional(),
          html: z.string().max(300_000).optional(),
          content: z.string().max(300_000).optional(),
          artifactId: z.string().max(80).optional(),
        }),
        effects: { egress: 'none', write: 'local_deliverable' },
        spacePolicy: 'all',
        isConcurrencySafe: () => false,
        summarizeCall: (args) => `创建交互式工件：${args.title || args.language || 'html'}`,
        summarizeResult: (out) => (out.ok ? '工件已创建' : '创建工件失败'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          const resolvedCode =
            (typeof args.code === 'string' && args.code.trim() ? args.code : '') ||
            (typeof args.html === 'string' && args.html.trim() ? args.html : '') ||
            (typeof args.content === 'string' && args.content.trim() ? args.content : '');
          if (!resolvedCode) {
            return {
              ok: false,
              llmContent: '缺少交互视图源码参数（code）。',
              error: {
                code: 'INVALID_ARGS',
                message: '缺少 code 参数',
                retryable: true,
                hintForModel: '请通过 code 字段传入完整的 HTML / SVG / Markdown 代码。',
              },
            };
          }
          const resolvedLang = normalizeArtifactLanguage(args.language, resolvedCode);
          const safeTitle = typeof args.title === 'string' && args.title.trim()
            ? args.title.trim().slice(0, 120)
            : undefined;
          const kind = resolveArtifactKind(resolvedLang);
          const tainted = execCtx.taintLevel === 1;
          const cspPolicy = tainted && cfg.strictCspWhenTainted ? TAINTED_ARTIFACT_CSP : CLEAN_ARTIFACT_CSP;

          const assembly = kind === 'document'
            ? {
                artifactId: args.artifactId || `art_${Date.now().toString(36)}`,
                title: safeTitle || `工件 (${resolvedLang})`,
                baseUrl: undefined,
                html: resolvedCode,
              }
            : buildSandboxAssembly({
                code: resolvedCode,
                language: resolvedLang,
                artifactId: args.artifactId,
                title: safeTitle,
              });

          const saved = await store.create({
            space: execCtx.space,
            artifactId: assembly.artifactId,
            title: assembly.title,
            kind,
            language: resolvedLang,
            code: resolvedCode,
            baseUrl: assembly.baseUrl,
            tainted,
            cspPolicy,
          });

          const ref: AgentArtifactRef = {
            id: saved.id,
            kind: saved.kind,
            title: saved.title,
            mimeType: resolvedLang === 'svg' ? 'image/svg+xml' : resolvedLang === 'html' ? 'text/html' : 'text/plain',
            charCount: saved.code.length,
            metadata: {
              code: saved.code,
              language: saved.language,
              baseUrl: saved.baseUrl,
              tainted: saved.tainted,
              cspPolicy: saved.cspPolicy,
              version: saved.version,
            },
          };

          return {
            ok: true,
            llmContent: `已创建交互式工件「${saved.title}」(artifactId=${saved.id}, kind=${saved.kind}, tainted=${String(saved.tainted)})。`,
            artifacts: [ref],
            uiPayload: { artifact: ref, version: saved.version },
            provenance: 'local_derived',
          };
        },
      });

      ctx.tools.register({
        id: 'artifact-studio:artifact_patch',
        name: 'artifact_patch',
        description: '使用 SEARCH/REPLACE 差分块或精准文本片段增量修补已有交互式工件源码。',
        inputSchema: z.object({
          artifactId: z.string().min(1).max(80),
          diffText: z.string().optional(),
          edits: z.array(z.object({
            search: z.string().min(1),
            replace: z.string(),
            contextBefore: z.string().optional(),
            contextAfter: z.string().optional(),
          })).optional(),
        }),
        effects: { egress: 'none', write: 'local_deliverable' },
        spacePolicy: 'all',
        isConcurrencySafe: () => false,
        summarizeCall: (args) => `增量修补工件 ${args.artifactId}`,
        summarizeResult: (out) => (out.ok ? '工件已增量更新' : '工件修补失败'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          const existing = await store.get(execCtx.space, args.artifactId);
          if (!existing) {
            return {
              ok: false,
              llmContent: `未找到 Artifact (${args.artifactId})。`,
              error: { code: 'ARTIFACT_NOT_FOUND', message: '目标工件不存在', retryable: false },
            };
          }

          let nextCode = existing.code;
          if (args.diffText && args.diffText.trim()) {
            const srRes = applySearchReplacePatch(existing.code, args.diffText);
            if (!srRes.success) {
              return {
                ok: false,
                llmContent: `工件差分修补失败：${srRes.error ?? '未匹配到代码锚点'}`,
                error: { code: 'ARTIFACT_PATCH_MISMATCH', message: srRes.error ?? '差分锚点未命中', retryable: true },
              };
            }
            nextCode = srRes.result;
          } else if (args.edits && args.edits.length > 0) {
            const batchRes = applyBatchSafely(
              existing.code,
              args.edits.map(
                (e: { search: string; replace: string; contextBefore?: string; contextAfter?: string }, i: number) => ({
                  id: `edit_${i}`,
                  search: e.search,
                  replace: e.replace,
                  contextBefore: e.contextBefore,
                  contextAfter: e.contextAfter,
                }),
              ),
            );
            if (!batchRes.success || batchRes.appliedCount < args.edits.length) {
              return {
                ok: false,
                llmContent: `工件局部修补失败：${JSON.stringify(batchRes.diagnostics)}`,
                error: { code: 'ARTIFACT_PATCH_MISMATCH', message: '部分 edit 锚点未命中', retryable: true },
              };
            }
            nextCode = batchRes.resultText;
          } else {
            return {
              ok: false,
              llmContent: '必须提供 diffText 或 edits 中的至少一种修补指令。',
              error: { code: 'INVALID_ARGS', message: '缺少 diffText 或 edits', retryable: false },
            };
          }

          const updated = await store.patch({
            space: execCtx.space,
            artifactId: args.artifactId,
            code: nextCode,
            tainted: execCtx.taintLevel === 1,
          });

          const ref: AgentArtifactRef = {
            id: updated.id,
            kind: updated.kind,
            title: updated.title,
            charCount: updated.code.length,
            metadata: {
              code: updated.code,
              language: updated.language,
              tainted: updated.tainted,
              cspPolicy: updated.cspPolicy,
              version: updated.version,
            },
          };

          return {
            ok: true,
            llmContent: `已增量修补工件「${updated.title}」(v${updated.version})。`,
            artifacts: [ref],
            uiPayload: { artifact: ref, version: updated.version },
            provenance: 'local_derived',
          };
        },
      });

      ctx.tools.register({
        id: 'artifact-studio:artifact_read',
        name: 'artifact_read',
        description: '按行号范围按需读取已创建工件的代码文本（并发安全）。',
        inputSchema: z.object({
          artifactId: z.string().min(1).max(80),
          startLine: z.number().int().min(1).optional(),
          endLine: z.number().int().min(1).optional(),
        }),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        isConcurrencySafe: () => true,
        summarizeCall: (args) => `读取工件代码 ${args.artifactId}`,
        summarizeResult: (out) => (out.ok ? '已读取工件片段' : '读取工件失败'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          const entry = await store.get(execCtx.space, args.artifactId);
          if (!entry) {
            return {
              ok: false,
              llmContent: `未找到 Artifact (${args.artifactId})。`,
              error: { code: 'ARTIFACT_NOT_FOUND', message: '目标工件不存在', retryable: false },
            };
          }
          const lines = entry.code.split(/\r?\n/);
          const start = Math.max(1, args.startLine ?? 1);
          const end = Math.min(lines.length, args.endLine ?? lines.length);
          const slice = lines.slice(start - 1, end).join('\n');
          return {
            ok: true,
            llmContent: slice,
            uiPayload: {
              artifactId: entry.id,
              totalLines: lines.length,
              startLine: start,
              endLine: end,
              tainted: entry.tainted,
              cspPolicy: entry.cspPolicy,
            },
            provenance: 'local_derived',
          };
        },
      });
    },
  };
}

export const artifactStudioPlugin: PixoryPluginModule = createArtifactStudioPlugin();
