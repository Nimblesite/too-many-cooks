/// Tests for the snake_case wire deserializers the VSIX shares with the server
/// ([DEDUP-DESLOP]: state/models-json.gen.ts is a generated copy of core's
/// models-json.ts) and for state/modelParsers' array helper.

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  agentIdentityFromJson,
  agentPlanFromJson,
  agentRegistrationFromJson,
  fileLockFromJson,
  isRecord,
  lockResultFromJson,
  messageFromJson,
  stringArray,
} from '../../src/state/models-json.gen';
import { parseArray } from '../../src/state/modelParsers';
import { assertMatches } from './testSupport';

/** The extension root, from the compiled out/test/pure directory. */
const EXTENSION_ROOT: string = join(__dirname, '..', '..', '..');
const GENERATED_COPY: string = join(EXTENSION_ROOT, 'src', 'state', 'models-json.gen.ts');
const CORE_SOURCE: string = join(EXTENSION_ROOT, '..', 'too-many-cooks', 'packages', 'core', 'src', 'models-json.ts');
const COPY_BANNER: string =
  '// Copied by scripts/generate-models.sh from src/too-many-cooks/packages/core/src/models-json.ts. DO NOT EDIT.\n\n';
const CORE_IMPORT: string = '"./types.gen.js"';
const VSIX_IMPORT: string = '"./types.gen"';

/** Values the record guard must reject. */
const NON_RECORD_VALUES: readonly unknown[] = [null, [], 'string', 42, undefined, true];
/** Wrong-typed values for every field: each mapper must fall back, never pass them through. */
const WRONG_TYPED: readonly unknown[] = [42, 'x', true, {}, [], null, undefined];
const LOCK_JSON: Record<string, unknown> = {
  acquired_at: 1000, agent_name: 'test-agent', expires_at: 70000, file_path: '/src/test.ts', reason: 'editing', version: 3,
};
const MESSAGE_JSON: Record<string, unknown> = {
  content: 'hello', created_at: 1000, from_agent: 'sender', id: 'msg-1', is_public: false, read_at: 2000, to_agent: 'receiver', to_tag: null,
};

function extractName(raw: Readonly<Record<string, unknown>>): unknown {
  return raw.name;
}

describe('models-json.gen drift guard', () => {
  it('is byte-identical to core models-json.ts apart from the banner and import path', () => {
    const expected: string = COPY_BANNER + readFileSync(CORE_SOURCE, 'utf-8').replace(CORE_IMPORT, VSIX_IMPORT);
    assert.strictEqual(readFileSync(GENERATED_COPY, 'utf-8'), expected, 'run scripts/generate-models.sh');
  });
});

describe('[MODEL-PARSE-RECORD] isRecord', () => {
  it('accepts plain objects and rejects everything else', () => {
    assert.strictEqual(isRecord({}), true);
    assert.strictEqual(isRecord({ key: 'val' }), true);
    for (const value of NON_RECORD_VALUES) {
      assert.strictEqual(isRecord(value), false, `isRecord(${String(value)})`);
    }
  });
});

describe('stringArray', () => {
  it('keeps only string entries and empties non-arrays', () => {
    assert.deepStrictEqual(stringArray(['a', 1, null, 'b', {}, true]), ['a', 'b']);
    assert.deepStrictEqual(stringArray([]), []);
    for (const value of NON_RECORD_VALUES.filter((entry: unknown): boolean => { return !Array.isArray(entry); })) {
      assert.deepStrictEqual(stringArray(value), [], `stringArray(${String(value)})`);
    }
  });
});

describe('parseArray', () => {
  it('maps record entries, skipping non-records', () => {
    assert.deepStrictEqual(parseArray([{ name: 'a' }, 'not-record', null, [], { name: 'b' }], extractName), ['a', 'b']);
    assert.deepStrictEqual(parseArray([], extractName), []);
  });

  it('returns empty for non-arrays', () => {
    for (const value of ['not-array', null, undefined, 42, { name: 'a' }]) {
      assert.deepStrictEqual(parseArray(value, extractName), [], `parseArray(${JSON.stringify(value) ?? 'undefined'})`);
    }
  });
});

describe('agent mappers', () => {
  it('agentIdentityFromJson maps fields and tags', () => {
    const result = agentIdentityFromJson({ agent_name: 'test-agent', last_active: 2000, registered_at: 1000, tags: ['ui', 7, 'db'] });
    assert.deepStrictEqual(result, { agentName: 'test-agent', lastActive: 2000, registeredAt: 1000, tags: ['ui', 'db'] });
  });

  it('agentIdentityFromJson falls back on wrong-typed and missing fields', () => {
    for (const bad of WRONG_TYPED.filter((value: unknown): boolean => { return typeof value !== 'number' && typeof value !== 'string'; })) {
      const result = agentIdentityFromJson({ agent_name: bad, last_active: bad, registered_at: bad, tags: bad });
      assert.deepStrictEqual(result, { agentName: '', lastActive: 0, registeredAt: 0, tags: [] }, String(bad));
    }
    assert.deepStrictEqual(agentIdentityFromJson({}), { agentName: '', lastActive: 0, registeredAt: 0, tags: [] });
    assert.deepStrictEqual(agentIdentityFromJson({ agent_name: 5, registered_at: '5' }), { agentName: '', lastActive: 0, registeredAt: 0, tags: [] });
  });

  it('agentRegistrationFromJson maps and falls back', () => {
    assert.deepStrictEqual(agentRegistrationFromJson({ agent_key: 'secret-key', agent_name: 'test-agent' }), { agentKey: 'secret-key', agentName: 'test-agent' });
    assert.deepStrictEqual(agentRegistrationFromJson({ agent_key: 1, agent_name: null }), { agentKey: '', agentName: '' });
    assert.deepStrictEqual(agentRegistrationFromJson({}), { agentKey: '', agentName: '' });
  });

  it('agentPlanFromJson maps and falls back', () => {
    const result = agentPlanFromJson({ agent_name: 'test-agent', current_task: 'Reading code', goal: 'Fix bugs', updated_at: 5000 });
    assertMatches(result, { agentName: 'test-agent', currentTask: 'Reading code', goal: 'Fix bugs', updatedAt: 5000 });
    assert.deepStrictEqual(agentPlanFromJson({ agent_name: 1, current_task: [], goal: {}, updated_at: '5000' }), {
      agentName: '', currentTask: '', goal: '', updatedAt: 0,
    });
  });
});

describe('lock mappers', () => {
  it('fileLockFromJson maps every field', () => {
    assertMatches(fileLockFromJson(LOCK_JSON), {
      acquiredAt: 1000, agentName: 'test-agent', expiresAt: 70000, filePath: '/src/test.ts', reason: 'editing', version: 3,
    });
  });

  it('fileLockFromJson nulls a missing or wrong-typed reason and zeroes bad numbers', () => {
    for (const reason of [null, 42, undefined, true]) {
      assert.strictEqual(fileLockFromJson({ ...LOCK_JSON, reason }).reason, null, String(reason));
    }
    assert.deepStrictEqual(fileLockFromJson({}), { acquiredAt: 0, agentName: '', expiresAt: 0, filePath: '', reason: null, version: 0 });
  });

  it('lockResultFromJson maps a granted lock', () => {
    assert.deepStrictEqual(lockResultFromJson({ acquired: true, error: null, lock: LOCK_JSON }), {
      acquired: true,
      error: null,
      lock: { acquiredAt: 1000, agentName: 'test-agent', expiresAt: 70000, filePath: '/src/test.ts', reason: 'editing', version: 3 },
    });
  });

  it('lockResultFromJson maps a refusal and rejects non-record locks', () => {
    for (const lock of [null, [], 'lock', 42]) {
      const result = lockResultFromJson({ acquired: false, error: 'Held by other', lock });
      assert.deepStrictEqual(result, { acquired: false, error: 'Held by other', lock: null }, String(lock));
    }
    assert.deepStrictEqual(lockResultFromJson({ acquired: 'yes', error: 7 }), { acquired: false, error: null, lock: null });
  });
});

describe('messageFromJson', () => {
  it('maps every field', () => {
    assertMatches(messageFromJson(MESSAGE_JSON), {
      content: 'hello', createdAt: 1000, fromAgent: 'sender', id: 'msg-1', isPublic: false, readAt: 2000, toAgent: 'receiver', toTag: null,
    });
  });

  it('[MSG-VISIBILITY] is_public is true only for true or SQLite 1', () => {
    for (const isPublic of [true, 1]) {
      assert.strictEqual(messageFromJson({ ...MESSAGE_JSON, is_public: isPublic }).isPublic, true, String(isPublic));
    }
    for (const isPublic of [false, 0, 2, 'true', null, undefined]) {
      assert.strictEqual(messageFromJson({ ...MESSAGE_JSON, is_public: isPublic }).isPublic, false, String(isPublic));
    }
  });

  it('[AGENT-TAGS] to_tag and read_at are nullable', () => {
    assert.strictEqual(messageFromJson({ ...MESSAGE_JSON, to_tag: 'ui' }).toTag, 'ui');
    assert.strictEqual(messageFromJson({ ...MESSAGE_JSON, to_tag: 3 }).toTag, null);
    assert.strictEqual(messageFromJson({ ...MESSAGE_JSON, read_at: null }).readAt, null);
    assert.strictEqual(messageFromJson({ ...MESSAGE_JSON, read_at: '2000' }).readAt, null);
  });

  it('falls back on an empty record', () => {
    assert.deepStrictEqual(messageFromJson({}), {
      content: '', createdAt: 0, fromAgent: '', id: '', isPublic: false, readAt: null, toAgent: '', toTag: null,
    });
  });
});
