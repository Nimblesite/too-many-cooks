// TreeDataProvider for messages view.

import * as vscode from 'vscode';
import { type Comparator, MESSAGE_SORTS, type TreeSorts, sortOption } from './treeSort';
import { getRelativeTime, getRelativeTimeShort } from './relativeTime';
import { messageTarget, messageTargetLong } from '../tags';
import type { Message } from '../../state/types';
import { MessageTreeItem } from './messageTreeItem';
import type { StoreManager } from '../../services/storeManager';
import { StoreTreeProviderBase } from './storeTreeProviderBase';
import { selectMessages } from '../../state/selectors';

export class MessagesTreeProvider extends StoreTreeProviderBase<MessageTreeItem> {
  public constructor(storeManager: Readonly<StoreManager>, private readonly sorts: TreeSorts) {
    super(storeManager);
  }

 
  public getChildren(element?: MessageTreeItem): MessageTreeItem[] {
    if (typeof element !== 'undefined') {
      return [];
    }

    const allMessages: readonly Message[] = selectMessages(this.storeManager.state);

    if (allMessages.length === 0) {
      return [new MessageTreeItem('No messages', vscode.TreeItemCollapsibleState.None, null)];
    }

    return createMessageItems(allMessages, sortOption(MESSAGE_SORTS, this.sorts.get('messages')).compare);
  }
}

/** [VSIX-SORT] Sorted message rows (default newest first); shared by the Messages view and agent Messages nodes. */
export function createMessageItems(
  messages: readonly Message[],
  compare: Comparator<Message> = sortOption(MESSAGE_SORTS, null).compare,
): MessageTreeItem[] {
  return [...messages]
    .sort(compare)
    .map((msg: Readonly<Message>): MessageTreeItem => { return createMessageItem(msg); });
}

export function createMessageItem(msg: Readonly<Message>): MessageTreeItem {
  const target: string = messageTarget(msg);
  const relativeTime: string = getRelativeTimeShort(msg.createdAt);
   
  let statusPart: string = '';
  if (msg.readAt === null) {
    statusPart = ' [unread]';
  }

  const item: MessageTreeItem = new MessageTreeItem(
    `${msg.fromAgent} \u2192 ${target} | ${relativeTime}${statusPart}`,
    vscode.TreeItemCollapsibleState.None,
    msg,
  );
  item.description = msg.content;
  item.contextValue = 'message';
  item.tooltip = createTooltip(msg);

  // [VSIX-TAG-CHIPS] Unread wins; otherwise a globe for public, a lock for private.
  item.iconPath = msg.readAt === null
    ? new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor('charts.yellow'))
    : new vscode.ThemeIcon(msg.isPublic ? 'globe' : 'lock');

  return item;
}

function createTooltip(msg: Readonly<Message>): vscode.MarkdownString {
  const target: string = messageTargetLong(msg);
  const quotedContent: string = msg.content.split('\n').join('\n> ');
  const sentDate: Date = new Date(msg.createdAt);
  const relativeTime: string = getRelativeTime(msg.createdAt);

  const md: vscode.MarkdownString = new vscode.MarkdownString();
  md.isTrusted = true;
  md.appendMarkdown(`### ${msg.fromAgent} \u2192 ${target}\n\n`);
  md.appendMarkdown(`> ${quotedContent}\n\n`);
  md.appendMarkdown('---\n\n');
  md.appendMarkdown(`**Sent:** ${String(sentDate)} (${relativeTime})\n\n`);
  md.appendMarkdown(`**Visibility:** ${msg.isPublic ? 'public' : 'private'}\n\n`);

  if (msg.readAt === null) {
    md.appendMarkdown('**Status:** Unread\n\n');
  } else {
    const readDate: Date = new Date(msg.readAt);
    md.appendMarkdown(`**Read:** ${String(readDate)}\n\n`);
  }

  md.appendMarkdown(`*ID: ${msg.id}*`);
  return md;
}
