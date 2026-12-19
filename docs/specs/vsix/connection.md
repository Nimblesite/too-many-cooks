# VSIX connection

## `[VSIX-CONNECTION-SWITCHER]` — Choose Connection Mode
**Choose Connection Mode** offers three choices:
- **Start Local Server** spawns the bundled server on the configured port (`tooManyCooks.port`, default 4040), writes HTTP Streamable MCP config for every detected agent, and connects.
- **Connect to TMC Cloud** asks for API URL, API key, tenant ID, workspace ID and passphrase. Cancelling any prompt aborts with no change. Agents get stdio MCP config carrying the cloud credentials; key and passphrase live in the OS keychain.
- **Disconnect** stops the server, disconnects the store and removes the agent MCP configs.

The chosen target is saved and restored on activation. A failure shows an error and leaves the previous state in place.

## `[VSIX-RESTORE]` — Restore the last connection on activation
The picker saves the chosen target in `globalState`, and **Disconnect** clears it. On activation, `restoreLastConnection` replays the saved target before auto-connect runs:
- Nothing saved: nothing is spawned, written or logged.
- A saved local target re-runs Start Local Server on the configured port.
- A failed restore, such as a port held by another process (`[CONN-LOCAL-PORT-IN-USE]`), is logged rather than thrown. The saved target is kept, and auto-connect still runs.

Test: `restoreLastConnection.test.ts`.

## `[CONN-LOCAL-SPAWN]` — Start Local Server from a clean machine
**Choose Connection Mode → Start Local Server** spawns the server binary bundled in the VSIX. That server creates its own database. The extension then writes the agent MCP config and connects. Nothing else may have started a server first. Test: `startLocalServerPicker.test.ts`.

## `[CONN-LOCAL-PORT-IN-USE]` — Name the port occupant
If the configured port is already held, Start Local Server fails loudly. The error names the port and the occupying process, and says whether that process answers as a Too Many Cooks server. Only a TMC status payload (`agents` list) counts as TMC; any other server answering 200 does not. The extension never spawns a doomed server or latches onto the occupant. Test: `connectionManagerPortInUse.test.ts`.

## `[SWITCHER-CLOUD-DECRYPT]` — Cloud status is decrypted before display
In cloud mode, `/admin/status` locks, messages and plans pass through the workspace decryptor injected with `StoreManager.setDecryptor` before reaching the store. Lock reasons, message content and plan goals and tasks are decrypted; names, ids and timestamps are never touched. Each of the three decryptor methods shares one contract: a collection that fails to decrypt keeps its original rows rather than dropping them, and the other collections still decrypt. With no decryptor, rows are stored as served. Test: `src/too_many_cooks_vscode_extension/test/pure/connectionSwitcherCloud.test.ts`.
