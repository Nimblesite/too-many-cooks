/**
 * Runs the VSCode extension tests using @vscode/test-electron.
 * Captures all stdout/stderr to a timestamped log file.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runTests, downloadAndUnzipVSCode } = require('@vscode/test-electron');

const LOG_DIR = path.resolve(__dirname, '..', 'logs');
const LOG_FILE = path.join(
  LOG_DIR,
  `test-run-${new Date().toISOString().replace(/[:.]/g, '-')}.log`,
);

// Ensure logs directory exists
if (!fs.existsSync(LOG_DIR)) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

const logStream = fs.createWriteStream(LOG_FILE, { flags: 'a' });

function logToFile(prefix, ...args) {
  const timestamp = new Date().toISOString();
  const message = args.map(a => (typeof a === 'string' ? a : JSON.stringify(a, null, 2))).join(' ');
  const line = `[${timestamp}] [${prefix}] ${message}\n`;
  logStream.write(line);
  // Also write to original stream so terminal still shows output
  if (prefix === 'ERR') {
    process.stderr.write(line);
  } else {
    process.stdout.write(line);
  }
}

// Poll the log file for "Test run complete" and extract the failure count.
function waitForTestCompletion(timeout = 300000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const interval = setInterval(() => {
      try {
        const content = fs.readFileSync(LOG_FILE, 'utf8');
        const match = /Test run complete: (\d+) failures/.exec(content);
        if (match) {
          clearInterval(interval);
          resolve(parseInt(match[1], 10));
          return;
        }
      } catch { /* file may not exist yet */ }

      if (Date.now() - start > timeout) {
        clearInterval(interval);
        reject(new Error('Timeout waiting for test completion'));
      }
    }, 1000);
  });
}

const { ensureServer } = require('./testServer');
const { placeTestWindow } = require('./windowPlacement');

// Launched from a VS Code terminal / extension host, the env carries
// ELECTRON_RUN_AS_NODE=1 and the parent's VSCODE_* IPC vars. Inherited, they
// make the test instance run as plain Node ("Cannot find module 'vscode'") or
// talk to the parent window. Scrub them so the run is the same everywhere.
for (const key of Object.keys(process.env)) {
  if (key === 'ELECTRON_RUN_AS_NODE' || key.startsWith('VSCODE_')) {
    if (key !== 'VSCODE_EXECUTABLE_PATH') { delete process.env[key]; }
  }
}

async function main() {
  const extensionDevelopmentPath = path.resolve(__dirname, '..');
  const extensionTestsPath = path.resolve(__dirname, '../out/test/suite/index.js');

  logToFile('INFO', 'Log file:', LOG_FILE);
  logToFile('INFO', 'Extension development path:', extensionDevelopmentPath);
  logToFile('INFO', 'Extension tests path:', extensionTestsPath);

  let server = { stop: async () => undefined, workspace: null };
  try {
    server = await ensureServer(logToFile);
    // Always the isolated, cached test build (same as CI). Never the system
    // `code` CLI: with VS Code already open it hands off to the running
    // instance and exits at once, so no tests run.
    const vscodeExecutablePath = process.env.VSCODE_EXECUTABLE_PATH || await downloadAndUnzipVSCode();

    logToFile('INFO', 'VSCode executable path:', vscodeExecutablePath);
    logToFile('INFO', 'Platform:', process.platform);
    logToFile('INFO', 'CI:', process.env.CI || 'false');
    logToFile('INFO', 'DISPLAY:', process.env.DISPLAY || 'unset');

    // The extension reads its port from the tooManyCooks.port setting only, so
    // point it at the suite server through the throwaway user settings.
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmc-vsc-'));
    fs.mkdirSync(path.join(userDataDir, 'User'), { recursive: true });
    fs.writeFileSync(
      path.join(userDataDir, 'User', 'settings.json'),
      JSON.stringify({ 'tooManyCooks.port': Number(process.env.TMC_PORT) }),
    );
    const placed = placeTestWindow(userDataDir);
    logToFile('INFO', 'Test window placement:', placed === null ? 'VS Code default' : placed);

    const exitCode = await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: [
        extensionDevelopmentPath,
        '--disable-gpu',
        '--no-sandbox',
        // Short path: VS Code's IPC socket lives in the user-data dir and macOS
        // caps socket paths at 103 chars (.vscode-test/user-data is too deep).
        `--user-data-dir=${userDataDir}`,
      ],
      extensionTestsEnv: {
        VERBOSE_LOGGING: 'true',
        TMC_TEST_LOG_FILE: LOG_FILE,
        ...(process.env.TMC_PORT ? { TMC_PORT: process.env.TMC_PORT } : {}),
        // Lets a suite reach the server's own DB (e.g. to age a lock past expiry).
        ...(server.workspace ? { TMC_TEST_SERVER_WORKSPACE: server.workspace } : {}),
        ...(process.env.TMC_TEST_GREP ? { TMC_TEST_GREP: process.env.TMC_TEST_GREP } : {}),
        ...(process.env.NODE_V8_COVERAGE ? { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE } : {}),
      },
    });

    logToFile('INFO', 'CLI exit code:', exitCode);

    // Wait for the actual test results in the log file.
    logToFile('INFO', 'Waiting for test completion...');
    const failures = await waitForTestCompletion();
    logToFile('INFO', 'Test failures:', failures);

    // Dump the full log to console so CI/terminal shows everything
    try {
      const fullLog = fs.readFileSync(LOG_FILE, 'utf8');
      process.stdout.write('\n=== FULL TEST LOG ===\n');
      process.stdout.write(fullLog);
      process.stdout.write('=== END TEST LOG ===\n\n');
    } catch { /* ignore */ }

    await server.stop();
    logStream.end();
    process.exit(failures > 0 ? 1 : 0);
  } catch (err) {
    logToFile('ERR', 'Failed:', String(err));
    await server.stop();
    logStream.end();
    process.exit(1);
  }
}

main();
