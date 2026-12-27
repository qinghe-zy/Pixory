export const MAX_SQLITE_IN_CHUNK_SIZE = 400;

export function chunkSqliteValues<T>(
  values: readonly T[],
  chunkSize = MAX_SQLITE_IN_CHUNK_SIZE,
): T[][] {
  const safeSize = Math.max(1, Math.floor(chunkSize));
  const chunks: T[][] = [];
  for (let offset = 0; offset < values.length; offset += safeSize) {
    chunks.push(values.slice(offset, offset + safeSize));
  }
  return chunks;
}

/**
 * Builds a SQLite `IN (...)` predicate that never exceeds SQLite's bind variable limit (999).
 * Uses standard `?` placeholders for <= 400 values and switches to single-parameter `json_each(?)`
 * for arbitrary-length arrays.
 */
const SAFE_SQL_COLUMN_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;

export function buildSafeSqliteInClause(
  columnExpression: string,
  values: readonly (number | string)[],
  options?: { numeric?: boolean; chunkSize?: number },
): { clause: string; values: Array<number | string> } {
  if (!SAFE_SQL_COLUMN_IDENTIFIER_RE.test(columnExpression)) {
    throw new Error(`Unsafe SQL column expression: ${columnExpression}`);
  }
  const uniqueValues = Array.from(new Set(values));
  if (uniqueValues.length === 0) {
    return { clause: '1 = 0', values: [] };
  }
  const threshold = options?.chunkSize ?? MAX_SQLITE_IN_CHUNK_SIZE;
  if (uniqueValues.length <= threshold) {
    return {
      clause: `${columnExpression} IN (${uniqueValues.map(() => '?').join(', ')})`,
      values: uniqueValues,
    };
  }
  const valueExpr = options?.numeric ? 'CAST(value AS INTEGER)' : 'value';
  return {
    clause: `${columnExpression} IN (SELECT ${valueExpr} FROM json_each(?))`,
    values: [JSON.stringify(uniqueValues)],
  };
}
