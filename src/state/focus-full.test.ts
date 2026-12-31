import { describe, expect, it } from 'vitest';
import { isFocusFull } from './focus-full';

describe('isFocusFull（作答会话专注全屏默认态）', () => {
  it('未在作答会话（session 为空）返回 false', () => {
    expect(isFocusFull(null)).toBe(false);
    expect(isFocusFull(undefined)).toBe(false);
  });

  it('focusFull 未设置（undefined / {}）默认进入专注全屏', () => {
    expect(isFocusFull({})).toBe(true);
    expect(isFocusFull({ focusFull: undefined })).toBe(true);
    expect(isFocusFull({ focusFull: true })).toBe(true);
  });

  it('显式退出（focusFull === false）返回 false；再点进入恢复 true', () => {
    const exited = { focusFull: false };
    expect(isFocusFull(exited)).toBe(false);
    // 与 toggleFocusFull 的取反口径对齐：false → 下一次进入为 true
    expect(isFocusFull({ focusFull: !isFocusFull(exited) })).toBe(true);
  });
});
