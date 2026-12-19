// TreeDataProvider for agents view.

import * as vscode from 'vscode';
import { AGENT_SORTS, type TreeSorts, sortOption } from './treeSort';
import type { AgentDetails, FileLock, Message } from '../../state/types';
import { AgentTreeItem } from './agentTreeItem';
import { MessageTreeItem } from './messageTreeItem';
import type { StoreManager } from '../../services/storeManager';
import { StoreTreeProviderBase } from './storeTreeProviderBase';
import { createMessageItems } from './messagesTreeProvider';
import { getLockExpiresIn } from './lockTiming';
import { selectAgentDetails } from '../../state/selectors';
import { tagLabels } from '../tags';

// [ADMIN-PRUNE-CONNECTED] Connected: green person (prune keeps it). Disconnected: unplugged.
export const CONNECTED_AGENT_ICON: string = 'person';
export const DISCONNECTED_AGENT_ICON: string = 'debug-disconnect';
const CONNECTED_COLOR: string = 'testing.iconPassed';

/** Agents view rows: agent tree items plus message rows under each agent's Messages node. */
export type AgentsViewItem = AgentTreeItem | MessageTreeItem;

export class AgentsTreeProvider extends StoreTreeProviderBase<AgentsViewItem> {
  public constructor(storeManager: Readonly<StoreManager>, private readonly sorts: TreeSorts) {
    super(storeManager);
  }

 
  public getChildren(element?: AgentsViewItem): AgentsViewItem[] {
    const details: readonly AgentDetails[] = selectAgentDetails(this.storeManager.state);
    if (typeof element === 'undefined') {
      return [...details].sort(sortOption(AGENT_SORTS, this.sorts.get('agents')).compare).map((detail: Readonly<AgentDetails>): AgentTreeItem => { return createAgentItem(detail); });
    }
    if (element instanceof MessageTreeItem) { return []; }
    const found: AgentDetails | undefined = details.find(
      (detail: Readonly<AgentDetails>): boolean => { return detail.agent.agentName === element.agentName; },
    );
    if (typeof found === 'undefined') { return []; }
    return agentItemChildren(element, found);
  }
}

function agentItemChildren(element: Readonly<AgentTreeItem>, detail: Readonly<AgentDetails>): AgentsViewItem[] {
  switch (element.itemType) {
    case 'agent': return createAgentChildren(detail);
    case 'messageSummary': return createMessageItems(agentMessages(detail));
    default: return [];
  }
}

/** [VSIX-AGENT-MESSAGES] Every message the agent sent or received, once each. */
function agentMessages(detail: Readonly<AgentDetails>): Message[] {
  const byId: Map<string, Message> = new Map<string, Message>();
  for (const msg of [...detail.sentMessages, ...detail.receivedMessages]) { byId.set(msg.id, msg); }
  return [...byId.values()];
}

function formatCount(count: number, noun: string): string {
  return count > 1 ? `${String(count)} ${noun}s` : `${String(count)} ${noun}`;
}

function countUnreadMessages(detail: Readonly<AgentDetails>): number {
  return detail.receivedMessages.filter(
    (msg: Readonly<Message>): boolean => { return msg.readAt === null; },
  ).length;
}

function createAgentItem(detail: Readonly<AgentDetails>): AgentTreeItem {
  const lockCount: number = detail.locks.length;
  const msgCount: number = detail.sentMessages.length + detail.receivedMessages.length;
  const parts: string[] = [];
  if (lockCount > 0) {
    parts.push(formatCount(lockCount, 'lock'));
  }
  if (msgCount > 0) {
    parts.push(formatCount(msgCount, 'msg'));
  }

  const activity: string = parts.length > 0 ? parts.join(', ') : 'idle';
  // [VSIX-TAG-CHIPS] Tags lead the description.
  const desc: string = detail.agent.tags.length > 0 ? `${tagLabels(detail.agent.tags)} · ${activity}` : activity;

  const item: AgentTreeItem = new AgentTreeItem({
    agentName: detail.agent.agentName,
    collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
    itemType: 'agent',
    label: detail.agent.agentName,
  });
  item.description = desc;
  item.iconPath = detail.connected
    ? new vscode.ThemeIcon(CONNECTED_AGENT_ICON, new vscode.ThemeColor(CONNECTED_COLOR))
    : new vscode.ThemeIcon(DISCONNECTED_AGENT_ICON);
  item.contextValue = 'deletableAgent';
  item.tooltip = createAgentTooltip(detail);
  return item;
}

function createAgentTooltip(detail: Readonly<AgentDetails>): vscode.MarkdownString {
  const { agent }: Readonly<AgentDetails> = detail;
  const regDate: Date = new Date(agent.registeredAt);
  const activeDate: Date = new Date(agent.lastActive);

  const md: vscode.MarkdownString = new vscode.MarkdownString();
  md.appendMarkdown(`**Agent:** ${agent.agentName}\n\n`);
  md.appendMarkdown(`**Registered:** ${String(regDate)}\n\n`);
  md.appendMarkdown(`**Last Active:** ${String(activeDate)}\n\n`);
  md.appendMarkdown(`**Connected:** ${detail.connected ? 'yes' : 'no'}\n\n`);

  if (detail.plan !== null) {
    md.appendMarkdown('---\n\n');
    md.appendMarkdown(`**Goal:** ${detail.plan.goal}\n\n`);
    md.appendMarkdown(`**Current Task:** ${detail.plan.currentTask}\n\n`);
  }

  appendLocksTooltip(md, detail);
  appendMessagesTooltip(md, detail);

  return md;
}

 
function appendLocksTooltip(md: vscode.MarkdownString, detail: Readonly<AgentDetails>): void {
  if (detail.locks.length === 0) {
    return;
  }
  md.appendMarkdown('---\n\n');
  md.appendMarkdown(`**Locks (${String(detail.locks.length)}):**\n`);
  for (const lock of detail.locks) {
    md.appendMarkdown(`- \`${lock.filePath}\` (active)\n`);
  }
}

 
function appendMessagesTooltip(md: vscode.MarkdownString, detail: Readonly<AgentDetails>): void {
  const unread: number = countUnreadMessages(detail);
  if (detail.sentMessages.length === 0 && detail.receivedMessages.length === 0) {
    return;
  }
  md.appendMarkdown('\n---\n\n');
   
  let unreadStr: string = '';
  if (unread > 0) {
    unreadStr = ` **(${String(unread)} unread)**`;
  }
  md.appendMarkdown(
    `**Messages:** ${String(detail.sentMessages.length)} sent, ` +
    `${String(detail.receivedMessages.length)} received${unreadStr}\n`,
  );
}

function createAgentChildren(detail: Readonly<AgentDetails>): AgentTreeItem[] {
  const children: AgentTreeItem[] = [];
  const now: number = Date.now();

  if (detail.plan !== null) {
    children.push(createPlanChild(detail));
  }

  for (const lock of detail.locks) {
    children.push(createLockChild(lock, detail.agent.agentName, now));
  }

  return appendMessageSummaryChild(children, detail);
}

function createPlanChild(detail: Readonly<AgentDetails>): AgentTreeItem {
  const item: AgentTreeItem = new AgentTreeItem({
    agentName: detail.agent.agentName,
    collapsibleState: vscode.TreeItemCollapsibleState.None,
    itemType: 'plan',
    label: `Goal: ${detail.plan?.goal ?? ''}`,
  });
  item.description = `Task: ${detail.plan?.currentTask ?? ''}`;
  item.iconPath = new vscode.ThemeIcon('target');
  return item;
}

function createLockChild(
  lock: Readonly<FileLock>,
  agentName: string,
  now: number,
): AgentTreeItem {
  const expiresIn: number = getLockExpiresIn(lock, now);
  const item: AgentTreeItem = new AgentTreeItem({
    agentName,
    collapsibleState: vscode.TreeItemCollapsibleState.None,
    filePath: lock.filePath,
    itemType: 'lock',
    label: lock.filePath,
  });
  item.description = lock.reason === null
    ? `${String(expiresIn)}s`
    : `${String(expiresIn)}s (${lock.reason})`;
  item.iconPath = new vscode.ThemeIcon('lock');
  item.contextValue = 'lock';
  return item;
}

function appendMessageSummaryChild(
  children: readonly AgentTreeItem[],
  detail: Readonly<AgentDetails>,
): AgentTreeItem[] {
  const unread: number = countUnreadMessages(detail);
  if (detail.sentMessages.length === 0 && detail.receivedMessages.length === 0) {
    return [...children];
  }
  const sent: number = detail.sentMessages.length;
  const recv: number = detail.receivedMessages.length;
   
  let unreadStr: string = '';
  if (unread > 0) {
    unreadStr = ` (${String(unread)} unread)`;
  }
  const item: AgentTreeItem = new AgentTreeItem({
    agentName: detail.agent.agentName,
    collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
    itemType: 'messageSummary',
    label: 'Messages',
  });
  item.description = `${String(sent)} sent, ${String(recv)} received${unreadStr}`;
  item.iconPath = new vscode.ThemeIcon('mail');
  return [...children, item];
}
