// TreeDataProvider for file locks view. [LOCK-EXPIRE]

import * as vscode from 'vscode';
import { LOCK_SORTS, type TreeSorts, sortOption } from './treeSort';
import type { FileLock } from '../../state/types';
import { LockTreeItem } from './lockTreeItem';
import type { StoreManager } from '../../services/storeManager';
import { StoreTreeProviderBase } from './storeTreeProviderBase';
import { getLockExpiresIn } from './lockTiming';
import { selectActiveLocks } from '../../state/selectors';

const ACTIVE_SECTION_LABEL: string = 'Active';

export class LocksTreeProvider extends StoreTreeProviderBase<LockTreeItem> {
  public constructor(storeManager: Readonly<StoreManager>, private readonly sorts: TreeSorts) {
    super(storeManager);
  }

  public getChildren(element?: LockTreeItem): LockTreeItem[] {
    if (typeof element === 'undefined') {
      return this.getRootItems();
    }

    if (element.isCategory) {
      return this.getCategoryChildren();
    }

    return [];
  }

  private getRootItems(): LockTreeItem[] {
    const locks: readonly FileLock[] = selectActiveLocks(this.storeManager.state);
    if (locks.length === 0) {
      return [new LockTreeItem({
        collapsibleState: vscode.TreeItemCollapsibleState.None,
        isCategory: false,
        label: 'No locks',
        lock: null,
      })];
    }
    return [createCategoryItem(
      `${ACTIVE_SECTION_LABEL} (${String(locks.length)})`,
      vscode.TreeItemCollapsibleState.Expanded,
    )];
  }

  private getCategoryChildren(): LockTreeItem[] {
    const now: number = Date.now();
    const locks: readonly FileLock[] = selectActiveLocks(this.storeManager.state);
    return [...locks]
      .sort(sortOption(LOCK_SORTS, this.sorts.get('locks')).compare)
      .map((lock: Readonly<FileLock>): LockTreeItem => { return createLockItem(lock, now); });
  }
}

function createCategoryItem(
  label: string,
  collapsibleState: vscode.TreeItemCollapsibleState,
): LockTreeItem {
  const item: LockTreeItem = new LockTreeItem({
    collapsibleState,
    isCategory: true,
    label,
    lock: null,
  });
  item.iconPath = new vscode.ThemeIcon('folder');
  item.contextValue = 'category';
  return item;
}

function createLockItem(lock: Readonly<FileLock>, now: number): LockTreeItem {
  const expiresIn: number = getLockExpiresIn(lock, now);
  const item: LockTreeItem = new LockTreeItem({
    collapsibleState: vscode.TreeItemCollapsibleState.None,
    isCategory: false,
    label: lock.filePath,
    lock,
  });
  item.description = `${lock.agentName} - ${String(expiresIn)}s`;
  item.contextValue = 'lock';
  item.tooltip = createLockTooltip(lock);
  item.command = {
    arguments: [vscode.Uri.file(lock.filePath)],
    command: 'vscode.open',
    title: 'Open File',
  };
  item.iconPath = new vscode.ThemeIcon('lock');
  return item;
}

function createLockTooltip(lock: Readonly<FileLock>): vscode.MarkdownString {
  const expiresIn: number = getLockExpiresIn(lock, Date.now());
  const md: vscode.MarkdownString = new vscode.MarkdownString();
  md.appendMarkdown(`**${lock.filePath}**\n\n`);
  md.appendMarkdown(`- **Agent:** ${lock.agentName}\n`);
  md.appendMarkdown('- **Status:** Active\n');
  md.appendMarkdown(`- **Expires in:** ${String(expiresIn)}s\n`);
  if (lock.reason !== null) {
    md.appendMarkdown(`- **Reason:** ${lock.reason}\n`);
  }
  return md;
}
