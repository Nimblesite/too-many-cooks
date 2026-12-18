/// Test: admin stream survives /admin/reset.
///
/// BUG: /admin/reset clears hub.servers and hub.transports,
/// which kills the admin event push for any connected
/// VSIX clients. After reset, no admin events are delivered
/// via Streamable HTTP until the client reconnects.
///
/// This test proves that an admin stream established
/// BEFORE a reset continues to receive events AFTER the
/// reset — exactly like the VSIX extension's lifecycle.


import { describe, it } from 'node:test';
import assert from 'node:assert';

import { resetServerViaAdmin } from './support/server_process.js';
import { extractEventType } from './support/sse.js';
import { firstStreamEvent, streamingSuite } from './support/streaming.js';

const EVENT_TIMEOUT_MS = 2000;
const STREAMING = streamingSuite({ eventTimeoutMs: EVENT_TIMEOUT_MS, name: 'admin-reset-stream', port: 4047, tmpPrefix: '/tmp/tmc-admin-reset-stream-' });
const { baseUrl: BASE_URL, connectAdminStream, newMcpClient, waitForEvents } = STREAMING;
const EVENT_AGENT_REGISTERED = 'agent_registered';


// ============================================================
// Helpers
// ============================================================

// ============================================================
// Tests
// ============================================================

describe('admin_reset_stream_test', () => {
  STREAMING.bind();

  it('admin stream receives events AFTER /admin/reset', async () => {
    // 1. Open admin stream (like VSIX does on connect)
    const stream = await connectAdminStream();

    // 2. Reset server (like VSIX streaming test suiteSetup)
    await resetServerViaAdmin(BASE_URL);

    // 3. Consume any events from the reset itself
    //    (state_reset is sent BEFORE hub.servers is cleared)
    await waitForEvents(stream, 1);

    // 4. Create MCP session and register agent AFTER reset
    const mcpClient = newMcpClient();
    await mcpClient.initSession();
    await mcpClient.callTool('register', { name: 'post-reset-agent' });

    // 5. ASSERT: stream MUST still receive the
    //    agent_registered event (sent AFTER reset cleared
    //    hub.servers). This is the bug: after reset clears
    //    hub.servers, pushEvent iterates an empty map and
    //    delivers nothing.
    assert.strictEqual(
      extractEventType(await firstStreamEvent(stream, EVENT_TIMEOUT_MS)),
      EVENT_AGENT_REGISTERED,
    );
  });
});
