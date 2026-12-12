import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";

export type PetActivityKind = "waiting" | "failed" | "running" | "review";

export interface PetActivity {
  readonly kind: PetActivityKind;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
}

// Asking for the user outranks a failure, which outranks work and finished turns, like Codex.
const PRIORITY: Record<PetActivityKind, number> = { waiting: 0, failed: 1, running: 2, review: 3 };

export function petActivityKind(
  thread: EnvironmentThreadShell,
  isOpen: boolean,
): PetActivityKind | null {
  switch (resolveThreadListRowStatus(thread)) {
    case "approval":
    case "input":
    case "request":
      return "waiting";
    case "failed":
    case "limited":
      return "failed";
    case "preparing":
    case "working":
    case "waiting":
      return "running";
    case "ready":
      // The open thread is being read, so its finished turn is not news.
      return !isOpen && hasUnseenCompletion(thread) ? "review" : null;
    default:
      return null;
  }
}

export function resolvePetActivity(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  openThread: { readonly environmentId: string; readonly threadId: string } | null,
): readonly PetActivity[] {
  const active: (PetActivity & { updatedAt: string })[] = [];
  for (const thread of threads) {
    const kind = petActivityKind(
      thread,
      openThread?.environmentId === thread.environmentId && openThread.threadId === thread.id,
    );
    if (kind === null) continue;
    active.push({
      kind,
      environmentId: thread.environmentId,
      threadId: thread.id,
      title: thread.title,
      instanceId: thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId,
      model: thread.modelSelection.model,
      updatedAt: thread.updatedAt,
    });
  }
  return active.sort(
    (a, b) => PRIORITY[a.kind] - PRIORITY[b.kind] || b.updatedAt.localeCompare(a.updatedAt),
  );
}

export function samePetActivity(
  left: readonly PetActivity[],
  right: readonly PetActivity[],
): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => {
      const next = right[index]!;
      return (
        item.kind === next.kind &&
        item.model === next.model &&
        item.instanceId === next.instanceId &&
        item.environmentId === next.environmentId &&
        item.threadId === next.threadId &&
        item.title === next.title
      );
    })
  );
}
