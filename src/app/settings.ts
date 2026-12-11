import { FEEDBACK_STORAGE_KEY } from './keys';

/**
 * 四项开关：音效 / 战斗音乐 / 屏幕震动 / 伤害飘字。全部持久化，刷新后保持。
 * 音乐单列一项，是因为有人只想关掉循环 BGM 但保留打击音效。
 */
export interface FeedbackPrefs {
  sfx: boolean;
  music: boolean;
  shake: boolean;
  numbers: boolean;
}

export const DEFAULT_PREFS: FeedbackPrefs = { sfx: true, music: true, shake: true, numbers: true };

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null; // 隐私模式下不要炸
  }
}

export function loadFeedbackPrefs(): FeedbackPrefs {
  const store = storage();
  if (!store) return { ...DEFAULT_PREFS };
  try {
    const raw = store.getItem(FEEDBACK_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return { ...DEFAULT_PREFS };
    const record = parsed as Record<string, unknown>;
    return {
      sfx: typeof record.sfx === 'boolean' ? record.sfx : DEFAULT_PREFS.sfx,
      music: typeof record.music === 'boolean' ? record.music : DEFAULT_PREFS.music,
      shake: typeof record.shake === 'boolean' ? record.shake : DEFAULT_PREFS.shake,
      numbers: typeof record.numbers === 'boolean' ? record.numbers : DEFAULT_PREFS.numbers,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveFeedbackPrefs(prefs: FeedbackPrefs): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 存不下就只在本次会话生效，不打断游戏
  }
}
