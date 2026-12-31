/**
 * 专注全屏（答题 / 练习 / 复习作答会话）· 纯函数判断。
 * 独立成文件、不依赖 store / localStorage / React，保证可在 node 环境直接单测。
 *
 * 口径：进入作答会话默认进入专注全屏——`focusFull` 未设置（undefined）视为 true；
 * 只有用户在会话内显式点过退出（false）才退出；之后再点「专注全屏」恢复 true。
 */
export interface FocusFullSessionLike {
  focusFull?: boolean;
}

/** 当前作答会话是否处于专注全屏态；session 为空（未在作答会话）返回 false。 */
export function isFocusFull(session: FocusFullSessionLike | null | undefined): boolean {
  return Boolean(session && session.focusFull !== false);
}
