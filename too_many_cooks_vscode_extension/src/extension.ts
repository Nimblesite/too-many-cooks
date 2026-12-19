// Too Many Cooks VSCode Extension - TypeScript.
// Visualizes the Too Many Cooks multi-agent coordination system.
//
// Spec: docs/spec.md [VSIX-CONNECTION-SWITCHER]

import * as vscode from 'vscode';

import type { LaunchResolver, LocalLaunchSpec } from './services/connectionManager';
import {
  registerCopyAgentNameCommand,
  registerCopyLockCommands,
  registerCopyMessageAsQuoteCommand,
  registerCopyMessageContentCommand,
  registerCopyMessageIdCommand,
  registerCopyMessageRecipientCommand,
  registerCopyMessageSenderCommand,
  registerCopyMessagesCommand,
} from './ui/messageCommands';
import { registerDeleteAgentCommand, registerDeleteAllAgentsCommand } from './ui/deleteAgentCommands';
import { restoreLastConnection, showConnectionPicker } from './ui/connectionPicker';
import { AgentsTreeProvider } from './ui/tree/agentsTreeProvider';
import type { ConnectionPickerDeps } from './ui/connectionPicker';
import { DashboardPanel } from './ui/webview/dashboardPanel';
import type { DialogService } from './services/dialogService';
import { LocksTreeProvider } from './ui/tree/locksTreeProvider';
import { MessagesTreeProvider } from './ui/tree/messagesTreeProvider';
import { StatusBarManager } from './ui/statusBar';
import { StoreManager } from './services/storeManager';
import type { TestAPI } from './testApi';
import type { TreeSorts } from './ui/tree/treeSort';
import { createConnectionManager } from './services/connectionManager';
import { createMcpConfigManager } from './services/mcpConfigManager';
import { createTestAPI } from './testApi';
import { createTreeSorts } from './ui/tree/treeSort';
import { getDialogService } from './services/dialogService';
import { getFilePathFromItem } from './ui/tree/treeItemUtils';
import { registerPruneCommand } from './ui/pruneCommand';
import { registerResetKeyCommand } from './ui/resetKeyCommand';
import { registerSendMessageCommand } from './ui/sendMessageCommand';
import { registerSortCommands } from './ui/sortCommands';
import { reportFailure } from './ui/commandFailure';
import { resolveServerLaunch } from './services/serverResolver';
import { runDetached } from './services/logging';
import { shipwrightVscodeApi } from './services/shipwrightVscodeApi';

 
const DEFAULT_PORT: number = 4040;

const logMessages: string[] = [];
let outputChannel: vscode.OutputChannel | null = null;

function log(message: string): void {
  const timestamp: string = new Date().toISOString();
  const fullMessage: string = `[${timestamp}] ${message}`;
  outputChannel?.appendLine(fullMessage);
  logMessages.push(fullMessage);
  process.stdout.write(`[EXT] ${fullMessage}\n`);
}

function resolvePort(): number {
  const envPort: string | undefined = process.env.TMC_PORT;
  if (typeof envPort === 'string' && envPort.length > 0) { return parseInt(envPort, 10); }
  const config: vscode.WorkspaceConfiguration = vscode.workspace.getConfiguration('tooManyCooks');
  return config.get<number>('port') ?? DEFAULT_PORT;
}

 
/** [SWR-IDE-RESOLUTION] Launch the bundled, version-verified server binary. */
function bundledServerLauncher(context: vscode.ExtensionContext): LaunchResolver {
  return async (): Promise<LocalLaunchSpec> => {
    return await resolveServerLaunch(context.extensionPath, shipwrightVscodeApi);
  };
}

export function activate(context: vscode.ExtensionContext): TestAPI {
  outputChannel = vscode.window.createOutputChannel('Too Many Cooks');
  outputChannel.show(true);
  log('Extension activating...');

  const config: vscode.WorkspaceConfiguration = vscode.workspace.getConfiguration('tooManyCooks');
  const autoConnect: boolean = config.get<boolean>('autoConnect') ?? true;
  const workspaceFolder: string = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '.';
  log(`Using workspace folder: ${workspaceFolder}`);

  const storeManager: StoreManager = new StoreManager(workspaceFolder, log, resolvePort());
  const connectionManager: ReturnType<typeof createConnectionManager> = createConnectionManager(workspaceFolder, log, bundledServerLauncher(context));
  const mcpConfigManager: ReturnType<typeof createMcpConfigManager> = createMcpConfigManager(workspaceFolder, log);

  const pickerDeps: ConnectionPickerDeps = {
    connectionManager,
    globalState: context.globalState,
    log,
    mcpConfigManager,
    storeManager,
  };

  const providers: Providers = createSortedProviders(context, storeManager);
  const statusBar: StatusBarManager = new StatusBarManager(storeManager);
  registerAllCommands(context, storeManager, pickerDeps);
  log('Extension activated');

  if (autoConnect) {
    startAutoConnect(pickerDeps, storeManager);
  }

  context.subscriptions.push({
    dispose: (): void => {
      connectionManager.disconnect();
      storeManager.disconnect();
      statusBar.dispose();
      providers.agentsProvider.dispose();
      providers.locksProvider.dispose();
      providers.messagesProvider.dispose();
    },
  });

  return createTestAPI({
    agentsProvider: providers.agentsProvider,
    locksProvider: providers.locksProvider,
    logMessages,
    messagesProvider: providers.messagesProvider,
    storeManager,
  });
}

export function deactivate(): void {
  log('Extension deactivating');
}

interface Providers {
  readonly agentsProvider: AgentsTreeProvider;
  readonly agentsTreeView: vscode.TreeView<unknown>;
  readonly locksProvider: LocksTreeProvider;
  readonly messagesProvider: MessagesTreeProvider;
  readonly messagesTreeView: vscode.TreeView<unknown>;
}

/** [VSIX-SORT] Tree providers sharing one persisted sort state, plus their Sort… commands. */
function createSortedProviders(context: vscode.ExtensionContext, storeManager: StoreManager): Providers {
  const sorts: TreeSorts = createTreeSorts(context.workspaceState);
  const providers: Providers = createProviders(storeManager, sorts);
  context.subscriptions.push(...registerSortCommands(sorts, {
    agents: providers.agentsProvider,
    locks: providers.locksProvider,
    messages: providers.messagesProvider,
  }));
  return providers;
}

function createProviders(storeManager: StoreManager, sorts: TreeSorts): Providers {
  const agentsProvider: AgentsTreeProvider = new AgentsTreeProvider(storeManager, sorts);
  const locksProvider: LocksTreeProvider = new LocksTreeProvider(storeManager, sorts);
  const messagesProvider: MessagesTreeProvider = new MessagesTreeProvider(storeManager, sorts);
  const agentsTreeView: vscode.TreeView<unknown> = vscode.window.createTreeView(
    'tooManyCooksAgents',
    {
      canSelectMany: true,
      showCollapseAll: true,
      treeDataProvider: agentsProvider,
    },
  );
  vscode.window.createTreeView('tooManyCooksLocks', { treeDataProvider: locksProvider });
  const messagesTreeView: vscode.TreeView<unknown> = vscode.window.createTreeView(
    'tooManyCooksMessages',
    {
      canSelectMany: true,
      treeDataProvider: messagesProvider,
    },
  );
  return { agentsProvider, agentsTreeView, locksProvider, messagesProvider, messagesTreeView };
}

function startAutoConnect(pickerDeps: ConnectionPickerDeps, storeManager: StoreManager): void {
  runDetached(autoConnectOnActivation(pickerDeps, storeManager), log, 'Auto-connect failed');
}

async function autoConnectOnActivation(
  pickerDeps: ConnectionPickerDeps,
  storeManager: Readonly<StoreManager>,
): Promise<void> {
  try {
    await restoreLastConnection(pickerDeps);
    log('Auto-connect: restore attempted');
  } catch (err: unknown) {
    log(`Auto-connect restore FAILED: ${String(err)}`);
  }
  if (!storeManager.isConnected) {
    try {
      await storeManager.connect();
      log('Auto-connect: SUCCESS');
    } catch (err: unknown) {
      log(`Auto-connect FAILED: ${String(err)}`);
    }
  }
}

 
function registerAllCommands(
  context: vscode.ExtensionContext,
  sm: Readonly<StoreManager>,
  pickerDeps: ConnectionPickerDeps,
): void {
  context.subscriptions.push(registerChooseConnectionCommand(pickerDeps));
  context.subscriptions.push(registerConnectCommand(sm));
  context.subscriptions.push(registerDisconnectCommand(sm));
  context.subscriptions.push(registerRefreshCommand(sm));
  context.subscriptions.push(registerDashboardCommand(sm));
  context.subscriptions.push(registerDeleteLockCommand(sm));
  context.subscriptions.push(registerDeleteAgentCommand(sm, log));
  context.subscriptions.push(registerDeleteAllAgentsCommand(sm, log));
  context.subscriptions.push(registerPruneCommand(sm, log));
  context.subscriptions.push(registerResetKeyCommand(sm, log));
  context.subscriptions.push(registerSendMessageCommand(sm, log));
  context.subscriptions.push(registerCopyMessageContentCommand());
  context.subscriptions.push(registerCopyMessageAsQuoteCommand());
  context.subscriptions.push(registerCopyMessageIdCommand());
  context.subscriptions.push(registerCopyMessageSenderCommand());
  context.subscriptions.push(registerCopyMessageRecipientCommand());
  context.subscriptions.push(registerCopyMessagesCommand());
  context.subscriptions.push(registerCopyAgentNameCommand());
  context.subscriptions.push(...registerCopyLockCommands());
}

function registerChooseConnectionCommand(deps: ConnectionPickerDeps): vscode.Disposable {
  return vscode.commands.registerCommand('tooManyCooks.chooseConnection', async (): Promise<void> => {
    await showConnectionPicker(deps);
  });
}

function registerConnectCommand(storeManager: Readonly<StoreManager>): vscode.Disposable {
  return vscode.commands.registerCommand('tooManyCooks.connect', async (): Promise<void> => {
    const dialogs: DialogService = getDialogService();
    try {
      await storeManager.connect();
      log('Connected successfully');
      await dialogs.showInformationMessage('Connected to Too Many Cooks server');
    } catch (err: unknown) {
      await reportFailure({ dialogs, logFn: log }, 'Failed to connect', err);
    }
  });
}

function registerDisconnectCommand(storeManager: Readonly<StoreManager>): vscode.Disposable {
  return vscode.commands.registerCommand('tooManyCooks.disconnect', async (): Promise<void> => {
    const dialogs: DialogService = getDialogService();
    storeManager.disconnect();
    await dialogs.showInformationMessage('Disconnected from Too Many Cooks server');
  });
}

function registerRefreshCommand(storeManager: Readonly<StoreManager>): vscode.Disposable {
  return vscode.commands.registerCommand('tooManyCooks.refresh', async (): Promise<void> => {
    const dialogs: DialogService = getDialogService();
    try {
      await storeManager.refreshStatus();
    } catch (err: unknown) {
      await dialogs.showErrorMessage(`Failed to refresh: ${String(err)}`);
    }
  });
}

function registerDashboardCommand(storeManager: Readonly<StoreManager>): vscode.Disposable {
  return vscode.commands.registerCommand('tooManyCooks.showDashboard', (): void => {
    DashboardPanel.createOrShow(storeManager, log);
  });
}

function registerDeleteLockCommand(storeManager: Readonly<StoreManager>): vscode.Disposable {
  return vscode.commands.registerCommand(
    'tooManyCooks.deleteLock',
     
    async (item?: vscode.TreeItem): Promise<void> => {
      const dialogs: DialogService = getDialogService();
      const filePath: string | null = getFilePathFromItem(item);
      if (filePath === null) {
        await dialogs.showErrorMessage('No lock selected');
        return;
      }
      const confirm: string | undefined = await dialogs.showWarningMessage(
        `Force release lock on ${filePath}?`,
        { modal: true },
        'Release',
      );
      if (confirm !== 'Release') { return; }
      try {
        await storeManager.forceReleaseLock(filePath);
        log(`Force released lock: ${filePath}`);
        await dialogs.showInformationMessage(`Lock released: ${filePath}`);
      } catch (err: unknown) {
        await reportFailure({ dialogs, logFn: log }, 'Failed to release lock', err);
      }
    },
  );
}


