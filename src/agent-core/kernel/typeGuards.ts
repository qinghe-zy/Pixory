/**
 * 纯内核基础类型守卫（零宿主依赖）
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
