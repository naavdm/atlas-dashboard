import type { Steps } from "./usage-steps";
import type { UsageRow, usageRow } from "./connections";

// The same row validators are used for old plain JSON and the compact
// representation. Names, timestamps and session hashes are preserved exactly.
// No request body or credential is combined with this private response.
type Schema = typeof usageRow;
type Field = keyof UsageRow;
type Column = { values: unknown[]; indices?: number[] };
type Table = { count: number; columns: Partial<Record<Field, Column>> };
const fields = (schema: Schema) => Object.keys(schema.shape) as Field[];
const limit = 10000;
export const compactThreshold = 64;

export function packUsage(rows: UsageRow[], schema: Schema): Table {
  const count = rows.length;
  if (!count || count > limit) throw invalid();
  const columns: Table["columns"] = {};
  for (const field of fields(schema)) {
    const initial = rows[0][field];
    if (rows.every((r) => r[field] === initial)) {
      if (initial !== undefined) columns[field] = { values: [initial] };
      continue;
    }
    // Response ids and timestamps are normally unique. Other fields, including
    // directory fingerprints, often repeat across thousands of responses.
    if (field === "id" || field === "at") {
      columns[field] = { values: rows.map((r) => r[field]) };
      continue;
    }
    const values: unknown[] = [];
    const seen = new Map<unknown, number>();
    let absent = false;
    const indices = rows.map((row) => {
      const value = row[field];
      if (value === undefined) {
        absent = true;
        return -1;
      }
      // The only arrays in this schema are fixed-width hex path digests.
      const key = Array.isArray(value) ? value.join("/") : value;
      const prior = seen.get(key);
      if (prior !== undefined) return prior;
      const index = values.length;
      seen.set(key, index);
      values.push(value);
      return index;
    });
    columns[field] =
      absent || values.length * 2 < count ? { values, indices } : { values: rows.map((r) => r[field]) };
  }
  return { count, columns };
}

const object = (value: unknown) => !!value && typeof value === "object" && !Array.isArray(value);
const invalid = () => new Error("Invalid usage history.");

export function* unpackUsage(input: unknown, schema: Schema): Steps<UsageRow[]> {
  if (!object(input) || Object.keys(input as object).length !== 2) throw invalid();
  const { count, columns } = input as Table;
  if (!Number.isInteger(count) || count < 1 || count > limit || !object(columns)) throw invalid();
  for (const field of Object.keys(columns)) if (!Object.hasOwn(schema.shape, field)) throw invalid();
  const rows = Array.from({ length: count }, () => ({}) as Record<string, unknown>);
  for (const field of fields(schema)) {
    const validator = schema.shape[field];
    const column = columns[field];
    const optional = validator.isOptional();
    if (column === undefined && optional) continue;
    if (!column || !object(column) || !Array.isArray(column.values)) throw invalid();
    const { indices } = column;
    if (
      Object.keys(column).length !== (indices === undefined ? 1 : 2) ||
      column.values.length < 1 ||
      column.values.length > count
    )
      throw invalid();
    if (indices !== undefined && (!Array.isArray(indices) || indices.length !== count)) throw invalid();
    // Validate each distinct value once, including nested array and string
    // limits. A sparse optional column never turns an omitted value into null.
    const values = validator.array().parse(column.values);
    if (indices === undefined && values.length !== 1 && values.length !== count) throw invalid();
    for (let i = 0; i < count; i++) {
      const index = indices ? indices[i] : values.length === 1 ? 0 : i;
      if (index === -1 && optional) continue;
      if (!Number.isInteger(index) || index < 0 || index >= values.length) throw invalid();
      rows[i][field] = values[index];
    }
    if (count >= 512) yield;
  }
  return rows as UsageRow[];
}
