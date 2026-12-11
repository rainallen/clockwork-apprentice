import { createMeta, deserializeMeta, serializeMeta, type MetaState } from '../meta/unlocks';
import { META_STORAGE_KEY } from '../app/keys';

/**
 * 局外进度的持久化。跨局、跨刷新都留着；整局失败也不清——
 * 「局外只解锁」是设计文档 Q12 的承诺，输了也得有进展。
 */

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadMeta(): MetaState {
  const store = storage();
  if (!store) return createMeta();
  try {
    const raw = store.getItem(META_STORAGE_KEY);
    if (!raw) return createMeta();
    // 坏档不静默迁移：读不出来就当新档，但不清掉旧数据（留给人工排查）
    return deserializeMeta(raw) ?? createMeta();
  } catch {
    return createMeta();
  }
}

export function saveMeta(meta: MetaState): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(META_STORAGE_KEY, serializeMeta(meta));
    return true;
  } catch {
    return false;
  }
}

export function clearMeta(): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(META_STORAGE_KEY);
  } catch {
    // 清不掉就留着，下次写入会覆盖
  }
}
