import type { BattleState } from '../core/types';
import { SAVE_STORAGE_KEY } from '../app/keys';
import { deserializeBattle, serializeBattle } from './save';

export const SAVE_KEY = SAVE_STORAGE_KEY;

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null; // 隐私模式 / 被策略禁用时不要炸
  }
}

export function saveToStorage(state: BattleState): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(SAVE_KEY, serializeBattle(state));
    return true;
  } catch {
    return false;
  }
}

export function loadFromStorage(): BattleState | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(SAVE_KEY);
    return raw ? deserializeBattle(raw) : null;
  } catch {
    return null;
  }
}

export function clearStorage(): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(SAVE_KEY);
  } catch {
    // 清不掉也没关系：新开一局会覆盖写入
  }
}
