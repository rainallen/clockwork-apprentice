/** 一处集中放 localStorage 的键，避免各模块各写一份字符串。 */

/** 战斗存档（结构版本变更时跟着升；v5 起敌方 gimmick 状态入档，与 STATE_VERSION=5 对齐）。 */
export const SAVE_STORAGE_KEY = 'clockwork-apprentice:save:v5';

/** 跑图存档（M3 起：地图、队伍、金币、已走节点）。 */
export const RUN_STORAGE_KEY = 'clockwork-apprentice:run:v1';

/** 局外进度（M4：解锁点数、已解锁蓝图与卡牌）。 */
export const META_STORAGE_KEY = 'clockwork-apprentice:meta:v1';

/** 反馈开关（音效/屏震/飘字/音乐）。 */
export const FEEDBACK_STORAGE_KEY = 'clockwork-apprentice:prefs:v1';
