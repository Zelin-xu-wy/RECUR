/**
 * RECUR · 环境光点层（Round 9）
 * - 不渲染 DOM：只负责在挂载期间打开引擎的低密度漂浮光点（空状态 / 背景氛围）
 * - 答题专注态、reduce-motion 下由引擎自动收敛；卸载时关闭环境光点
 */
import { useEffect } from 'react';
import { setAmbient } from './motion-fx';

export function AmbientFX() {
  useEffect(() => {
    setAmbient(true);
    return () => setAmbient(false);
  }, []);
  return null;
}
