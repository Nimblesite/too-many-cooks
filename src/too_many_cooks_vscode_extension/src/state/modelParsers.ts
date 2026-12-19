// Wire JSON helper the shared deserializers don't cover. Every model mapper is in
// Models-json.gen.ts, copied from core by scripts/generate-models.sh ([DEDUP-DESLOP]),
// So the VSIX parses the wire exactly as the server does.

import { isRecord } from './models-json.gen';

/** Records of an array field, each mapped by `mapper`; non-records and non-arrays are skipped. */
export function parseArray<T>(data: unknown, mapper: (raw: Record<string, unknown>) => T): T[] {
  return Array.isArray(data) ? data.filter((item: unknown): item is Record<string, unknown> => { return isRecord(item); }).map(mapper) : [];
}
