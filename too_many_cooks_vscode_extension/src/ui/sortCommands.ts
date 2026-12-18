// [VSIX-SORT] "Sort…" title-bar commands for the Agents, Messages and File Locks views.
// A key argument applies directly; otherwise a quick pick lists the view's orders
// With the current one marked. The choice persists per view.

import * as vscode from 'vscode';
import {
  AGENT_SORTS,
  LOCK_SORTS,
  MESSAGE_SORTS,
  type SortOption,
  type SortedView,
  type TreeSorts,
} from './tree/treeSort';

const CURRENT_MARK: string = '$(check)';
const PLACEHOLDER: string = 'Sort by…';

/** A view's sort command, its options, and the provider to re-render. */
interface SortTarget {
  readonly commandId: string;
  readonly keys: readonly string[];
  readonly labels: readonly string[];
  readonly refresh: () => void;
  readonly view: SortedView;
}

function targetFor<T>(base: Pick<SortTarget, 'commandId' | 'refresh' | 'view'>, options: ReadonlyArray<SortOption<T>>): SortTarget {
  return {
    ...base,
    keys: options.map((option: SortOption<T>): string => { return option.key; }),
    labels: options.map((option: SortOption<T>): string => { return option.label; }),
  };
}

async function pickKey(target: SortTarget, current: string): Promise<string | null> {
  const items: vscode.QuickPickItem[] = target.keys.map((key: string, index: number): vscode.QuickPickItem => {
    const label: string = target.labels[index] ?? key;
    return { description: key === current ? CURRENT_MARK : '', label };
  });
  const picked: vscode.QuickPickItem | undefined = await vscode.window.showQuickPick(items, { placeHolder: PLACEHOLDER });
  return target.keys[items.findIndex((item: vscode.QuickPickItem): boolean => { return item === picked; })] ?? null;
}

function registerSortCommand(target: SortTarget, sorts: TreeSorts): vscode.Disposable {
  return vscode.commands.registerCommand(target.commandId, async (key?: unknown): Promise<void> => {
    const current: string = sorts.get(target.view) ?? target.keys[0] ?? '';
    const chosen: string | null = typeof key === 'string' ? key : await pickKey(target, current);
    if (chosen === null || !target.keys.includes(chosen)) { return; }
    await sorts.set(target.view, chosen);
    target.refresh();
  });
}

/** Providers the sort commands re-render. */
export interface SortableProviders {
  readonly agents: { readonly refresh: () => void };
  readonly locks: { readonly refresh: () => void };
  readonly messages: { readonly refresh: () => void };
}

export function registerSortCommands(sorts: TreeSorts, providers: SortableProviders): readonly vscode.Disposable[] {
  return [
    registerSortCommand(targetFor({ commandId: 'tooManyCooks.sortAgents', refresh: (): void => { providers.agents.refresh(); }, view: 'agents' }, AGENT_SORTS), sorts),
    registerSortCommand(targetFor({ commandId: 'tooManyCooks.sortMessages', refresh: (): void => { providers.messages.refresh(); }, view: 'messages' }, MESSAGE_SORTS), sorts),
    registerSortCommand(targetFor({ commandId: 'tooManyCooks.sortLocks', refresh: (): void => { providers.locks.refresh(); }, view: 'locks' }, LOCK_SORTS), sorts),
  ];
}
