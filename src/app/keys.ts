/** 一处集中放 localStorage 的键，避免各模块各写一份字符串。 */

/** 战斗存档（结构版本变更时跟着升；M2 起牌库进存档，v2 一律不兼容）。 */
export const SAVE_STORAGE_KEY = 'clockwork-apprentice:save:v3';

/** 反馈开关（音效/屏震/飘字）。 */
export const FEEDBACK_STORAGE_KEY = 'clockwork-apprentice:prefs:v1';
