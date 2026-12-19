// [VSIX-PRUNE] One-click prune of inactive agents and old messages.

import * as vscode from 'vscode';
import type { AgentIdentity, AppState, Message } from '../state/types';
import type { DialogService } from '../services/dialogService';
import type { FailureContext } from './commandFailure';
import type { LogFn } from '../services/logging';
import type { StoreManager } from '../services/storeManager';
import { attemptOrReport } from './commandFailure';
import { getDialogService } from '../services/dialogService';

export const PRUNE_COMMAND: string = 'tooManyCooks.pruneInactive';
export const PRUNE_CONFIRM: string = 'Prune';
export const NOTHING_TO_PRUNE: string = 'Nothing to prune';
const PRUNE_PLACEHOLDER: string = 'Prune agents and messages idle for more than…';
const PRUNE_FAILED: string = 'Failed to prune inactive agents';
const MS_PER_HOUR: number = 3_600_000;
const HOURS_PER_DAY: number = 24;
const DAYS_PER_WEEK: number = 7;
const SIX: number = 6;

interface IdleWindow {
  readonly label: string;
  readonly ms: number;
}

/** Fixed idle windows offered in the quick pick — no typing needed. */
export const IDLE_WINDOWS: readonly IdleWindow[] = [
  { label: '1 hour', ms: MS_PER_HOUR },
  { label: '6 hours', ms: SIX * MS_PER_HOUR },
  { label: '1 day', ms: HOURS_PER_DAY * MS_PER_HOUR },
  { label: '1 week', ms: DAYS_PER_WEEK * HOURS_PER_DAY * MS_PER_HOUR },
];

interface PruneCounts {
  readonly agents: number;
  readonly messages: number;
}

/** Mirror the server's [ADMIN-PRUNE] rule: messages older than the cutoff, plus idle
 *  agents that no newer message refers to (so pruning never loses a newer message)
 *  and that hold no open session ([ADMIN-PRUNE-CONNECTED]). */
export function countPrunable(state: Readonly<AppState>, before: number): PruneCounts {
  const kept: readonly Message[] = state.messages.filter((msg: Readonly<Message>): boolean => { return msg.createdAt >= before; });
  const referenced: ReadonlySet<string> = new Set(kept.flatMap((msg: Readonly<Message>): readonly string[] => { return [msg.fromAgent, msg.toAgent]; }));
  const agents: number = state.agents.filter((agent: Readonly<AgentIdentity>): boolean => {
    return agent.lastActive < before && !referenced.has(agent.agentName) && !state.connectedAgents.includes(agent.agentName);
  }).length;
  return { agents, messages: state.messages.length - kept.length };
}

export function describeCounts(counts: Readonly<PruneCounts>): string {
  return `${String(counts.agents)} agent(s), ${String(counts.messages)} message(s)`;
}

async function pickCutoff(storeManager: Readonly<StoreManager>, dialogs: Readonly<DialogService>): Promise<number | null> {
  const now: number = Date.now();
  const labels: readonly string[] = IDLE_WINDOWS.map((win: Readonly<IdleWindow>): string => {
    return `${win.label} — ${describeCounts(countPrunable(storeManager.state, now - win.ms))}`;
  });
  const choice: string | undefined = await dialogs.showQuickPick(labels, { placeHolder: PRUNE_PLACEHOLDER });
  const picked: IdleWindow | null = typeof choice === 'string' ? IDLE_WINDOWS[labels.indexOf(choice)] ?? null : null;
  return picked === null ? null : now - picked.ms;
}

async function confirmAndPrune(storeManager: Readonly<StoreManager>, logFn: LogFn, before: number): Promise<void> {
  const dialogs: DialogService = getDialogService();
  const counts: PruneCounts = countPrunable(storeManager.state, before);
  if (counts.agents === 0 && counts.messages === 0) {
    await dialogs.showInformationMessage(NOTHING_TO_PRUNE);
    return;
  }
  const confirm: string | undefined = await dialogs.showWarningMessage(
    `Prune ${describeCounts(counts)} idle since ${new Date(before).toLocaleString()}? Their locks and plans go too.`,
    { modal: true },
    PRUNE_CONFIRM,
  );
  if (confirm !== PRUNE_CONFIRM) { return; }
  const failure: FailureContext = { dialogs, logFn };
  const pruned: boolean = await attemptOrReport(failure, PRUNE_FAILED, async (): Promise<void> => {
    await storeManager.pruneInactive(before);
  });
  if (!pruned) { return; }
  logFn(`Pruned ${describeCounts(counts)} before ${String(before)}`);
  await dialogs.showInformationMessage(`Pruned ${describeCounts(counts)}`);
}

/** Title-bar button. An absolute `before` (epoch ms) argument skips the quick pick. */
export function registerPruneCommand(storeManager: Readonly<StoreManager>, logFn: LogFn): vscode.Disposable {
  return vscode.commands.registerCommand(PRUNE_COMMAND, async (before?: unknown): Promise<void> => {
    const cutoff: number | null = typeof before === 'number'
      ? before
      : await pickCutoff(storeManager, getDialogService());
    if (cutoff === null) { return; }
    await confirmAndPrune(storeManager, logFn, cutoff);
  });
}
