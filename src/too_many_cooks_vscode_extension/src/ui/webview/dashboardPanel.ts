// Dashboard webview panel showing agent coordination status.

import * as vscode from 'vscode';
import type { AgentIdentity, AgentPlan, AppState, FileLock, Message } from '../../state/types';
import { type LogFn, runDetached } from '../../services/logging';
import { messageTarget, tagHue } from '../tags';
import { selectAgents, selectLocks, selectMessages, selectPlans } from '../../state/selectors';
import type { StoreManager } from '../../services/storeManager';
import { getDashboardHtml } from './dashboardHtml';

export class DashboardPanel {
  private static currentPanel: DashboardPanel | null = null;

  private readonly panel: vscode.WebviewPanel;
  private readonly unsubscribe: () => void;

  private constructor(
    panel: vscode.WebviewPanel,
    storeManager: Readonly<StoreManager>,
    log: LogFn,
  ) {
    this.panel = panel;
    this.panel.onDidDispose((): void => { this.dispose(); });
    this.panel.webview.html = getDashboardHtml();

    this.unsubscribe = storeManager.subscribe((): void => {
      runDetached(this.panel.webview.postMessage({ data: buildWebviewData(storeManager.state), type: 'update' }), log, 'Dashboard update failed');
    });
  }

  public static createOrShow(storeManager: Readonly<StoreManager>, log: LogFn): void {
    const column: vscode.ViewColumn | undefined = vscode.window.activeTextEditor?.viewColumn;

    if (DashboardPanel.currentPanel !== null) {
      DashboardPanel.currentPanel.panel.reveal(column);
      return;
    }

    const resolvedColumn: vscode.ViewColumn = column ?? vscode.ViewColumn.One;
    const panel: vscode.WebviewPanel = vscode.window.createWebviewPanel(
      'tooManyCooksDashboard',
      'Too Many Cooks Dashboard',
      resolvedColumn,
      { enableScripts: true, retainContextWhenHidden: true },
    );

    DashboardPanel.currentPanel = new DashboardPanel(panel, storeManager, log);
  }

  public dispose(): void {
    DashboardPanel.currentPanel = null;
    this.unsubscribe();
    this.panel.dispose();
  }
}

/** [VSIX-TAG-CHIPS] A chip: the tag and its stable hue. */
function tagChip(tag: string): Record<string, unknown> {
  return { hue: tagHue(tag), name: tag };
}

/** The data the dashboard webview renders (exported so E2E can assert exactly what it gets). */
export function buildWebviewData(state: Readonly<AppState>): Record<string, unknown> {
  return {
    agents: selectAgents(state).map(
      (agent: Readonly<AgentIdentity>): Record<string, unknown> => {
        return {
          agentName: agent.agentName,
          lastActive: agent.lastActive,
          registeredAt: agent.registeredAt,
          tags: agent.tags.map(tagChip),
        };
      },
    ),
    locks: selectLocks(state).map(
      (lock: Readonly<FileLock>): Record<string, unknown> => {
        return {
          acquiredAt: lock.acquiredAt,
          agentName: lock.agentName,
          expiresAt: lock.expiresAt,
          filePath: lock.filePath,
          reason: lock.reason,
        };
      },
    ),
    messages: selectMessages(state).map(
      (msg: Readonly<Message>): Record<string, unknown> => {
        return {
          content: msg.content,
          createdAt: msg.createdAt,
          fromAgent: msg.fromAgent,
          id: msg.id,
          isPublic: msg.isPublic,
          readAt: msg.readAt,
          target: messageTarget(msg),
          toAgent: msg.toAgent,
          toTag: msg.toTag === null ? null : tagChip(msg.toTag),
        };
      },
    ),
    plans: selectPlans(state).map(
      (plan: Readonly<AgentPlan>): Record<string, unknown> => {
        return {
          agentName: plan.agentName,
          currentTask: plan.currentTask,
          goal: plan.goal,
          updatedAt: plan.updatedAt,
        };
      },
    ),
  };
}