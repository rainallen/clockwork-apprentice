import type { RunState } from '../run/types';
import { deserializeRun, serializeRun } from '../run/runState';
import { RUN_STORAGE_KEY } from './keys';

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null; // 隐私模式下不要炸
  }
}

export function saveRun(run: RunState): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(RUN_STORAGE_KEY, serializeRun(run));
    return true;
  } catch {
    return false;
  }
}

export function loadRun(): RunState | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(RUN_STORAGE_KEY);
    return raw ? deserializeRun(raw) : null;
  } catch {
    return null;
  }
}

export function clearRun(): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(RUN_STORAGE_KEY);
  } catch {
    // 清不掉也没关系：重开一局会覆盖写入
  }
}
