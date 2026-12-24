import { markNetwork, useSyncStore, withPending } from './offline';
import type { Task } from './types';

/** Same order as the server: open first, then by due date (none last), newest first. */
export function sortTasks(list: Task[]): Task[] {
  return [...list].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    if (a.due_at !== b.due_at) {
      if (!a.due_at) return 1;
      if (!b.due_at) return -1;
      return a.due_at.localeCompare(b.due_at);
    }
    return (b.created_at ?? '').localeCompare(a.created_at ?? '');
  });
}

/** Saved copy for a list (or null), with changes still waiting to upload. */
export function cachedTasks(key: string, belongs: (t: Task) => boolean): Task[] | null {
  const saved = useSyncStore.getState().tasks[key];
  return saved ? sortTasks(withPending('tasks', saved, belongs)) : null;
}

/**
 * Runs the server query; on success saves a copy for offline use.
 * Offline it returns the saved copy instead. Pending changes are always included.
 */
export async function loadTasksOffline(
  key: string,
  query: PromiseLike<{ data: unknown; error: unknown }>,
  belongs: (t: Task) => boolean
): Promise<{ tasks: Task[]; offline: boolean }> {
  let data: unknown = null;
  let error: unknown = null;
  try {
    ({ data, error } = await query);
  } catch (e) {
    error = e;
  }
  markNetwork(error);
  if (error || !data) return { tasks: cachedTasks(key, belongs) ?? [], offline: true };
  const rows = data as Task[];
  useSyncStore.getState().cacheSet('tasks', key, rows);
  return { tasks: sortTasks(withPending('tasks', rows, belongs)), offline: false };
}
