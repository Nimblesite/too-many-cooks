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

/** The key and label of a sort option, whatever rows it compares. */
type SortLabel = Pick<SortOption<unknown>, 'key' | 'label'>;

/** Each view's Sort… command and its options (first = default). */
const SORT_VIEWS: ReadonlyArray<{ readonly commandId: string; readonly options: readonly SortLabel[]; readonly view: SortedView }> = [
  { commandId: 'tooManyCooks.sortAgents', options: AGENT_SORTS, view: 'agents' },
  { commandId: 'tooManyCooks.sortMessages', options: MESSAGE_SORTS, view: 'messages' },
  { commandId: 'tooManyCooks.sortLocks', options: LOCK_SORTS, view: 'locks' },
];

function targetFor(base: Pick<SortTarget, 'commandId' | 'refresh' | 'view'>, options: readonly SortLabel[]): SortTarget {
  return {
    ...base,
    keys: options.map((option: SortLabel): string => { return option.key; }),
    labels: options.map((option: SortLabel): string => { return option.label; }),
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

/** Providers the sort commands re-render, by view. */
export type SortableProviders = Readonly<Record<SortedView, { readonly refresh: () => void }>>;

export function registerSortCommands(sorts: TreeSorts, providers: SortableProviders): readonly vscode.Disposable[] {
  return SORT_VIEWS.map(({ commandId, options, view }): vscode.Disposable => {
    return registerSortCommand(targetFor({ commandId, refresh: (): void => { providers[view].refresh(); }, view }, options), sorts);
  });
}
