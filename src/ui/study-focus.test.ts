import { describe, expect, it, vi } from 'vitest';
import {
  enterStudyFocus,
  exitStudyFocus,
  openNotificationPolicySettings,
  parseFocusBridgeResult,
  studyFocusMessage,
  type StudyFocusNative,
} from './study-focus';

describe('学习专注桥 · 壳层返回值解析', () => {
  it('01 字符串协议："ok" / "needs_permission" / "unsupported" / 未知', () => {
    expect(parseFocusBridgeResult('ok')).toEqual({ ok: true, status: 'ok' });
    expect(parseFocusBridgeResult(' OK ')).toEqual({ ok: true, status: 'ok' });
    expect(parseFocusBridgeResult('needs_permission')).toEqual({ ok: false, status: 'needs_permission' });
    expect(parseFocusBridgeResult('denied')).toEqual({ ok: false, status: 'needs_permission' });
    expect(parseFocusBridgeResult('unsupported')).toEqual({ ok: false, status: 'unsupported' });
    expect(parseFocusBridgeResult('boom')).toEqual({ ok: false, status: 'error', message: 'boom' });
  });

  it('02 对象协议与 undefined：{ok,status,message} 可解析；无返回值视为 ok（调用未抛错）', () => {
    expect(parseFocusBridgeResult({ ok: true })).toEqual({ ok: true, status: 'ok', message: undefined });
    expect(parseFocusBridgeResult({ ok: false, status: 'needs_permission', message: '去授权' })).toEqual({
      ok: false,
      status: 'needs_permission',
      message: '去授权',
    });
    expect(parseFocusBridgeResult({ status: 'unsupported', message: 'no' })).toEqual({
      ok: false,
      status: 'unsupported',
      message: 'no',
    });
    expect(parseFocusBridgeResult(undefined)).toEqual({ ok: true, status: 'ok' });
    expect(parseFocusBridgeResult(null).status).toBe('error');
  });
});

describe('学习专注桥 · 进入 / 退出', () => {
  it('03 壳层返回 ok → native（系统勿扰已开启）；退出调用 exitStudyFocus', async () => {
    const native: StudyFocusNative = { enterStudyFocus: vi.fn(() => 'ok'), exitStudyFocus: vi.fn(() => 'ok') };
    const r = await enterStudyFocus(native);
    expect(r.mode).toBe('native');
    expect(r.message).toContain('通知已屏蔽');
    expect(native.enterStudyFocus).toHaveBeenCalledTimes(1);

    await exitStudyFocus(native);
    expect(native.exitStudyFocus).toHaveBeenCalledTimes(1);
  });

  it('04 壳层返回 needs_permission → needs_permission（不谎称已屏蔽）', async () => {
    const native: StudyFocusNative = { enterStudyFocus: () => 'needs_permission' };
    const r = await enterStudyFocus(native);
    expect(r.mode).toBe('needs_permission');
    expect(r.message).toContain('无法屏蔽');
    expect(r.message).toContain('勿扰权限');
  });

  it('05 壳层不支持 → web；无壳层 → web；均明确提示无法屏蔽系统通知', async () => {
    const unsupported: StudyFocusNative = { enterStudyFocus: () => 'unsupported' };
    const r1 = await enterStudyFocus(unsupported);
    expect(r1.mode).toBe('web');
    expect(r1.message).toContain('无法屏蔽');

    const r2 = await enterStudyFocus(null);
    expect(r2.mode).toBe('web');
    expect(r2.message).toContain('无法屏蔽系统通知');
  });

  it('06 壳层抛异常 / 返回错误 → failed，不抛给页面', async () => {
    const boom: StudyFocusNative = {
      enterStudyFocus: () => {
        throw new Error('security exception');
      },
    };
    const r1 = await enterStudyFocus(boom);
    expect(r1.mode).toBe('failed');
    expect(r1.message).toContain('调用失败');

    const err: StudyFocusNative = { enterStudyFocus: () => 'error: denied by system' };
    const r2 = await enterStudyFocus(err);
    expect(r2.mode).toBe('failed');
  });

  it('07 退出时壳层抛异常不阻塞；打开勿扰权限页有桥返回 true、无桥返回 false', async () => {
    const broken: StudyFocusNative = {
      exitStudyFocus: () => {
        throw new Error('gone');
      },
    };
    await expect(exitStudyFocus(broken)).resolves.toBeUndefined();

    const open = vi.fn();
    expect(openNotificationPolicySettings({ openNotificationPolicySettings: open })).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
    expect(openNotificationPolicySettings(null)).toBe(false);
  });

  it('08 状态文案如实区分 native / web / needs_permission / failed / pending', () => {
    expect(studyFocusMessage('native')).toContain('通知已屏蔽');
    expect(studyFocusMessage('web')).toContain('无法屏蔽系统通知');
    expect(studyFocusMessage('needs_permission')).toContain('勿扰权限');
    expect(studyFocusMessage('failed')).toContain('未屏蔽');
    expect(studyFocusMessage('pending')).toContain('正在请求');
  });
});