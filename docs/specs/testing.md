# Testing

Black-box, end-to-end tests. Interact via MCP protocol (HTTP) or VSCode UI, verify results. No mocking internals.

**Backend contracts:**
- `[DB-ERROR-PATHS]`: every public SQLite DB method returns an exact `DbError` on validation failures, misses, corrupt rows, an unwritable path, or use after `close()`. It never throws. Test: `db_sqlite_error_paths_test.ts`.
- `[CLOUD-API-CONTRACT]`: the cloud DB client (`db-cloud.ts`) sends each `TooManyCooksDb` call to its endpoint with the exact body, and maps each response or error envelope back exactly. Tests: `db_cloud_api_contract_test.ts`, `db_cloud_messages_plans_test.ts`.
- `[BACKEND-E2E]`: through `createBackend` in cloud mode, everything the cloud receives is ciphertext, everything read back is plaintext, and an undecryptable payload surfaces as `DECRYPTION_FAILED`. Test: `backend_cloud_e2e_test.ts`.

**Shared test helpers** (one implementation each, never copied):
- `[TEST-HTTP-SERVER]`: the throwaway HTTP server for pure VSIX suites.
- `[TEST-MESSAGE-ROW]`: the messages-tree row contract.
- `[TEST-RECONNECT-RESTORE]`: rehydrating server state after a reconnect.
- `[TEST-SUITE-SESSION]`: the suite-scoped agent's setup and teardown.
- `[TEST-WAIT-EACH]`: waiting for every row.
- `[MODEL-PARSE-RECORD]`: the parser-module record contract.
- `[TEST-SUPPORT]`: website test support.

**Coverage scope `[COVERAGE-CLOUD-EXCLUDED]`.** The gate measures local mode only: every file is 100% covered. Cloud code is paused (`[CLOUD-PAUSE]`) and kept in its own files, excluded from the calculation. On the server that is `cloud-config`, `crypto`, `db-cloud` and `encryption-middleware` (`src/too-many-cooks/.c8rc.json`); in the VSIX it is `src/**/cloud*` (`test:coverage*` scripts in its `package.json`). Cloud code never goes in a local-mode file. When the pause lifts, remove the exclusions.

**External IDs.** `[SWR-*]` IDs are defined by the [Shipwright](https://github.com/Nimblesite/Shipwright) deployment contract. `[MAKE-*]`, `[GITHUB-*]`, `[GITIGNORE-RULES]`, `[TEST-RULES]` and `[COVERAGE-THRESHOLDS-JSON]` are defined by the AgentPMO repo standards. Bracketed log prefixes such as `[TEST-SUITE]`, `[UNIT-*]` and `[AGENT-PUSH]` are log tags, not spec IDs.

**Process and overview IDs.** `[RELEASE-GATES]`, `[RELEASE-READINESS]`, `[RELEASE-DRY-RUN]` and `[RELEASE-TYPES-VSCODE]` are enforced by the workflows that cite them (`release.yml`, `vsix-platforms.yml`), not by a test file. `[ARCH-OVERVIEW]` is descriptive, and `[COVERAGE-CLOUD-EXCLUDED]` is enforced by the coverage config. Every other spec ID is cited by at least one test (`/spec-check`).

| Test suite | Location |
|------------|----------|
| Data layer (contract, run against SQLite) | `src/too-many-cooks/packages/core/src/db-contract/`, `src/too-many-cooks/packages/too-many-cooks/test/db-contract_test.ts` |
| MCP server (integration) | `src/too-many-cooks/packages/too-many-cooks/test/` |
| MCP tools `[TOOL-REGISTER]` / `[TOOL-LOCK]` | `src/too-many-cooks/packages/too-many-cooks/test/integration_register_test.ts`, `src/too-many-cooks/packages/too-many-cooks/test/integration_locks_test.ts` |
| MCP tools `[TOOL-MESSAGE]` / `[TOOL-PLAN]` / `[TOOL-STATUS]` | `src/too-many-cooks/packages/too-many-cooks/test/message_handler_test.ts`, `src/too-many-cooks/packages/too-many-cooks/test/plan_handler_test.ts`, `src/too-many-cooks/packages/too-many-cooks/test/status_handler_test.ts` |
| Pushed events `[EVENTS-PUSH]` / `[EVENTS-NO-POLL]` | `src/too-many-cooks/packages/too-many-cooks/test/agent_streaming_e2e_test.ts`, `src/too-many-cooks/packages/too-many-cooks/test/notifications_test.ts` |
| Active agents `[CONN-LIFECYCLE]` / `[CONN-ACTIVE]` | `src/too-many-cooks/packages/too-many-cooks/test/active_state_test.ts` |
| Session identity `[SESSION-IDENTITY]` | `src/too-many-cooks/packages/too-many-cooks/test/authentication_test.ts` |
| Tool schemas | `src/too-many-cooks/packages/too-many-cooks/test/tool_schemas_test.ts` |
| VSCode extension | `src/too_many_cooks_vscode_extension/test/suite/` |
| Process isolation `[SERVER-NO-KILL]` / `[SERVER-PORT-CONFLICT]` | `src/too-many-cooks/packages/too-many-cooks/test/server_no_cross_kill_test.ts` |
| Bad TMC_PORT refused `[SERVER-PORT-VALID]` | `src/too-many-cooks/packages/too-many-cooks/test/server_port_env_test.ts` |
| Single instance per folder `[SERVER-SINGLE-INSTANCE]` | `src/too-many-cooks/packages/too-many-cooks/test/server_single_instance_test.ts` |
| Startup faults and failed requests `[SERVER-STARTUP-FAULTS]` `[SERVER-REQUEST-FAULT]` | `src/too-many-cooks/packages/too-many-cooks/test/server_startup_faults_test.ts` |
| Stray throws and rejections, EPIPE faults `[SERVER-CRASH-LOG]` `[SERVER-EPIPE]` | `src/too-many-cooks/packages/too-many-cooks/test/server_crash_handlers_test.ts` |
| Dead stdio pipes `[SERVER-EPIPE]` | `src/too-many-cooks/packages/too-many-cooks/test/server_epipe_test.ts` |
| Tree-view sort order `[VSIX-SORT]` | `src/too_many_cooks_vscode_extension/test/suite/agentsTreeSort.test.ts` |
| Connection picker cloud prompts `[VSIX-CONNECTION-SWITCHER]` | `src/too_many_cooks_vscode_extension/test/suite/connectionPickerCloud.test.ts` |
| Admin REST routes `[ADMIN-HTTP]` | `src/too-many-cooks/packages/too-many-cooks/test/admin_http_e2e_test.ts` |
| Prune inactive `[ADMIN-PRUNE]` / `[ADMIN-PRUNE-CONNECTED]` / `[VSIX-PRUNE]` | `src/too-many-cooks/packages/core/src/db-contract/prune.test.ts`, `src/too-many-cooks/packages/too-many-cooks/test/prune_connected_wire_test.ts`, `src/too_many_cooks_vscode_extension/test/suite/pruneInactive.test.ts` |
| Agent Messages node `[VSIX-AGENT-MESSAGES]` | `src/too_many_cooks_vscode_extension/test/suite/agentMessagesNode.test.ts` |
| Locks tree sort `[VSIX-SORT]` | `src/too_many_cooks_vscode_extension/test/suite/locksTreeSort.test.ts` |
| Selectable sort `[VSIX-SORT]` | `src/too_many_cooks_vscode_extension/test/suite/sortCommands.test.ts` |
| Copy from lock rows `[VSIX-COPY-LOCK]` | `src/too_many_cooks_vscode_extension/test/suite/copyLockCommands.test.ts` |
| Reset agent key `[VSIX-RESET-KEY]` | `src/too_many_cooks_vscode_extension/test/suite/resetAgentKey.test.ts` |
| Homepage film `[WEB-VIDEO]` | `src/website/tests/home-video.spec.js` |
