import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  BookPages,
  BookX,
  ChevronLeft,
  CircleUserRound,
  Clock,
  Gauge,
  House,
  Menu,
  PencilLine,
  Scroll,
  Speaker,
} from '../ui/icons';
import {
  backFromDetail,
  backToToday,
  checkStudyReminder,
  exitPractice,
  finishSummary,
  getState,
  jumpTo,
  leaveDiagnose,
  navigate,
  resetDemo,
  resumeStudyFocus,
  setAnomaly,
  setReduceMotion,
  setReduceTransparency,
  setTheme,
  startQuickPractice,
  useApp,
  isFocusFull,
} from '../state/store';
import type { Route } from '../state/store';
import { enterStudyKiosk, exitStudyKiosk } from '../state/kiosk';
import {
  STUDY_REMINDER_SLOTS,
  dayStartMs,
  hasStudyReminder,
  studyGoalStatus,
  studyReminderText,
} from '../domain/studyTime';
import type { StudyReminderSlot } from '../domain/studyTime';
import { addDays, learningDay } from '../domain/schedule';
import { ASSET_MODE } from '../ui/assetMode';
import { getAiStatusLabel } from '../ai';
import { Sheet, Toast, cx } from '../ui/components';
import { playSound } from '../ui/sound';
import { E01Page, DiagnosePage, VariantsPage } from './pages-flow';
import { E02Page, RecognizingPage, ReviewConfirmPage } from './pages-capture';
import { EmptyPage, RuleDialog } from './pages-edge';
import { LibraryPage, MasteryPage } from './pages-library';
import { MePage } from './pages-me';
import { PracticePage, SummaryPage } from './pages-practice';
import { TodayPage, TodayRail } from './pages-today';
import { BankPage } from './pages-bank';
import { BuilderPage } from './pages-builder';
import { VoicePage } from './pages-voice';
import { StudyPage } from './pages-study';
import { VocabPage } from './pages-vocab';
import { computeLayout, useViewport } from './layout';
import type { LayoutMode } from './layout';
import { useFxReveal, useGlassPointer, useGlassScroll, useNavIndicator, useRouteFx, useRouteScroll } from '../ui/motion';
import { Particles } from '../ui/Particles';
import { AmbientFX } from '../ui/AmbientFX';
import { LaunchIntro } from '../ui/LaunchIntro';
import { MotionR10 } from '../ui/MotionR10';
import { ArtBackdrop } from '../ui/Artwork';
import '../styles/motion-plus.css';
import '../styles/motion-r10.css';
import { currentState, isOverlayState, pushRoute, replaceRoot } from '../ui/history';
import type { RouteEntry } from '../ui/history';

/* #11 原生桥守卫：jsdom / vitest 无桥时返回 null，所有调用静默跳过，不能弄红测试。 */
interface ReminderBridge {
  scheduleReminder?: (atMillis: number, title: string, text: string, id: number) => 'ok' | 'needs_permission' | 'failed';
  cancelReminder?: (id: number) => 'ok' | 'failed';
  requestNotificationPermission?: () => void;
}

function getReminderBridge(): ReminderBridge | null {
  try {
    const w = window as unknown as { RECURNative?: ReminderBridge };
    return w.RECURNative && typeof w.RECURNative === 'object' ? w.RECURNative : null;
  } catch {
    return null;
  }
}

type NavKey = 'today' | 'bank' | 'vocab' | 'mistakes' | 'practice' | 'study' | 'mastery' | 'voice' | 'me';

interface NavItem {
  key: NavKey;
  label: string;
  icon: typeof House;
}

const NAV_ITEMS: NavItem[] = [
  { key: 'today', label: '今日', icon: House },
  { key: 'bank', label: '题库', icon: BookPages },
  { key: 'vocab', label: '背诵', icon: Scroll },
  { key: 'mistakes', label: '错题', icon: BookX },
  { key: 'practice', label: '练习', icon: PencilLine },
  { key: 'study', label: '学习记录', icon: Clock },
  { key: 'mastery', label: '掌握度', icon: Gauge },
  { key: 'voice', label: '语音库', icon: Speaker },
  { key: 'me', label: '我的', icon: CircleUserRound },
];

/** 手机底部 tabbar 主位（最多 5 个）：其余入口在侧栏/菜单 */
const TABBAR_ITEMS: NavItem[] = NAV_ITEMS.filter((n) => ['today', 'bank', 'vocab', 'practice', 'me'].includes(n.key));

const TITLES: Record<Route, string> = {
  today: '今日',
  recognizing: '正在识别',
  'review-confirm': '识别确认',
  diagnose: '确认卡点',
  variants: '同类题推荐',
  practice: '练习',
  summary: '本次小结',
  mistakes: '错题本',
  'mistake-detail': '错题详情',
  mastery: '掌握度',
  me: '我的',
  e01: '同类题',
  e02: '识别不确定',
  empty: '今日',
  bank: '题库',
  builder: '自定义组卷',
  voice: '语音',
  study: '学习记录',
  vocab: '背诵',
};

function navKeyOf(route: Route): NavKey {
  if (route === 'bank' || route === 'builder') return 'bank';
  if (route === 'vocab') return 'vocab';
  if (route === 'voice') return 'voice';
  if (route === 'mistakes' || route === 'mistake-detail') return 'mistakes';
  if (route === 'practice' || route === 'summary') return 'practice';
  if (route === 'study') return 'study';
  if (route === 'mastery') return 'mastery';
  if (route === 'me') return 'me';
  return 'today';
}

function goNav(key: NavKey): void {
  if (key === 'practice') {
    const st = getState();
    // 有进行中的练习（含单题/题库练习）就继续，不因为切到过其它页而覆盖成新组卷
    if (st.session && !st.session.finished) {
      navigate('practice');
      return;
    }
    void startQuickPractice();
    return;
  }
  navigate(key);
}

function goBack(route: Route): void {
  // 返回上一页：返回音效 + 短震感同帧触发（与 Android 系统返回键的 popstate 路径一致）
  playSound('nav');
  if (route === 'practice') exitPractice();
  else if (route === 'summary') finishSummary();
  else if (route === 'mistake-detail') backFromDetail();
  else if (route === 'builder') navigate('bank');
  else if (route === 'today' || route === 'empty') backToToday();
  else navigate('today');
}

/** 浏览器/平板返回键逐级退回前，清理当前流程的临时状态（练习/总结/详情/诊断） */
function cleanupForRoute(prev: Route): void {
  switch (prev) {
    case 'practice':
      exitPractice();
      break;
    case 'summary':
      finishSummary();
      break;
    case 'mistake-detail':
      backFromDetail();
      break;
    case 'diagnose':
      leaveDiagnose();
      break;
    default:
      break;
  }
}

function Sidenav({ layout, active }: { layout: LayoutMode; active: NavKey }) {
  const tablet = layout === 'tablet-h' || layout === 'tablet-v';
  const items = tablet ? NAV_ITEMS : NAV_ITEMS;
  const { listRef, pos } = useNavIndicator(active);
  return (
    <aside className="sidenav" aria-label="主导航">
      <div className="brand">
        <span className="brand-name">{'RECUR'}</span>
        {!tablet ? <span className="brand-sub">RECUR · 天津单招</span> : null}
      </div>
      <nav className="nav" ref={listRef}>
        {pos.ready ? (
          <span
            className="nav-indicator"
            aria-hidden="true"
            style={{ transform: pos.transform, width: pos.width, height: pos.height }}
          />
        ) : null}
        {items.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            data-nav={key}
            className={cx('nav-item', active === key && 'is-active')}
            data-sound={key === 'me' ? 'none' : undefined}
            aria-current={active === key ? 'page' : undefined}
            onClick={() => goNav(key)}
            title={label}
          >
            <Icon size={20} aria-hidden="true" />
            <span className="nav-label">{label}</span>
          </button>
        ))}
      </nav>
      <div className="sidenav-foot">
        <span className={cx('ai-state', 'is-on')}>
          {getAiStatusLabel()}
        </span>
        <span>五科真题库 · 已接入</span>
        <span className="sidenav-mode">{ASSET_MODE.label.split('（')[0]}</span>
      </div>
    </aside>
  );
}

function PhoneTopbar() {
  return (
    <header className="topbar">
      <span className="topbar-brand">RECUR</span>
      <span className="topbar-tag">
        {getAiStatusLabel()}
      </span>
    </header>
  );
}

function CompactTopbar({ route, onMenu }: { route: Route; onMenu: () => void }) {
  const canBack = route !== 'today' && route !== 'empty';
  return (
    <header className="topbar topbar-compact">
      {canBack ? (
        <button type="button" className="icon-btn" aria-label="返回" onClick={() => goBack(route)}>
          <ChevronLeft size={22} aria-hidden="true" />
        </button>
      ) : (
        <span className="topbar-brand">RECUR</span>
      )}
      <span className="topbar-title">{TITLES[route]}</span>
      <span className="topbar-tag">{getAiStatusLabel()}</span>
      <button type="button" className="icon-btn" aria-label="打开导航菜单" onClick={onMenu}>
        <Menu size={20} aria-hidden="true" />
      </button>
    </header>
  );
}

function Tabbar({ active }: { active: NavKey }) {
  const { listRef, pos } = useNavIndicator(active);
  return (
    <nav className="tabbar glass" aria-label="底部导航" ref={listRef}>
      {pos.ready ? (
        <span
          className="nav-indicator"
          aria-hidden="true"
          style={{ transform: pos.transform, width: pos.width, height: pos.height }}
        />
      ) : null}
      {TABBAR_ITEMS.map(({ key, label, icon: Icon }) => (
        <button
          key={key}
          type="button"
          data-nav={key}
          className={cx('tab-item', active === key && 'is-active')}
          data-sound={key === 'me' ? 'none' : undefined}
          aria-current={active === key ? 'page' : undefined}
          onClick={() => goNav(key)}
        >
          <Icon size={22} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

export function App() {
  const s = useApp();
  const { w, h } = useViewport();
  const layout = computeLayout(w, h);
  const [menuOpen, setMenuOpen] = useState(false);
  const active = navKeyOf(s.route);
  useGlassPointer();
  useGlassScroll();
  useRouteScroll(s.route);
  useFxReveal(s.route);

  // 切页方向（tab 序号：往右的 tab → fwd，新页从右轻滑入；往左 → back）
  const TAB_ORDER: Record<string, number> = { today: 0, bank: 1, vocab: 2, voice: 3, me: 4 };
  const dirPrevRoute = useRef(s.route);
  const dirRef = useRef<'fwd' | 'back'>('fwd');
  if (dirPrevRoute.current !== s.route) {
    const a = TAB_ORDER[dirPrevRoute.current];
    const b = TAB_ORDER[s.route];
    dirRef.current = a != null && b != null && b < a ? 'back' : 'fwd';
    dirPrevRoute.current = s.route;
  }
  useRouteFx(s.route, dirRef.current);

  const routeRef = useRef(s.route);
  routeRef.current = s.route;

  // 根条目 replace，不写入空历史；路由变化后集中推栈（同一 route 不重复 push）
  useEffect(() => {
    replaceRoot(getState().route);
  }, []);

  useEffect(() => {
    const st = currentState();
    if (isOverlayState(st)) return;
    if (st && (st as RouteEntry).route === s.route) return;
    pushRoute(s.route);
  }, [s.route]);

  // 浏览器/平板返回键：弹层条目由组件自己关闭；普通路由逐级退回并清理流程状态
  useEffect(() => {
    const onPop = (ev: PopStateEvent) => {
      const st = ev.state;
      // 外来锚点 / 未知条目（state 为空）：不是本应用压的路由条目，直接忽略，别当「返回今日」处理
      if (st == null) return;
      if (isOverlayState(st)) return;
      const prev = routeRef.current;
      const target = (st as RouteEntry | null)?.route ?? 'today';
      cleanupForRoute(prev);
      // 浏览器/平板返回键：真正发生路由回退时给返回音效 + 短震感
      if (target !== prev) playSound('nav');
      if (getState().route !== target) navigate(target as Route);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Android 壳层系统返回键统一入口：弹层/非根页由前端消费并给返回音效+短震；根页返回 exit 交壳层退出
  useEffect(() => {
    const w = window as unknown as { __recurBack?: () => string };
    w.__recurBack = () => {
      const st = currentState();
      if (isOverlayState(st)) {
        playSound('nav');
        window.history.back();
        return 'handled';
      }
      const cur = routeRef.current;
      if (cur === 'today' || cur === 'empty') return 'exit';
      if (window.history.length > 1 && !(st && (st as RouteEntry).__root)) {
        window.history.back();
        return 'handled';
      }
      goBack(cur);
      return 'handled';
    };
    return () => {
      delete w.__recurBack;
    };
  }, []);

  // 主题 / 降级写到 <html>，让 body 背景也一致
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = s.settings.theme;
    root.dataset.reduceTransparency = String(s.settings.reduceTransparency);
    root.dataset.reduceMotion = String(s.settings.reduceMotion);
  }, [s.settings.theme, s.settings.reduceTransparency, s.settings.reduceMotion]);

  // 每日 4 小时学习目标：前台每 30 秒检查一次，20:00 / 21:30 / 22:30 未达标各提醒一次；
  // 未到槽位同时调度到系统本地通知（#11 原生桥），前台已提醒的槽位取消对应通知，避免重复弹。
  useEffect(() => {
    const SLOT_ID: Record<StudyReminderSlot, number> = { evening: 1, late: 2, final: 3 };

    const scheduleUpcoming = () => {
      const bridge = getReminderBridge();
      if (!bridge) return;
      const now = Date.now();
      const study = getState().study;
      const today = learningDay(now);
      for (const slotDef of STUDY_REMINDER_SLOTS) {
        for (const offsetDay of [0, 1]) {
          const d = addDays(today, offsetDay);
          const at = dayStartMs(d) + slotDef.atMinute * 60_000;
          if (at <= now) continue; // 已到槽位不补调度
          if (hasStudyReminder(study, d, slotDef.slot)) continue; // 今天已提醒过
          const status = studyGoalStatus(study, d, now);
          if (status.reached) continue; // 已达标不提醒
          const id = SLOT_ID[slotDef.slot] + offsetDay * 10; // 今天 1/2/3，明天 11/12/13
          if (typeof bridge.requestNotificationPermission === 'function') {
            try { bridge.requestNotificationPermission(); } catch { /* 静默 */ }
          }
          const text = studyReminderText(status, slotDef.slot);
          try {
            bridge.scheduleReminder?.(at, 'RECUR 学习提醒', text, id);
          } catch {
            /* 桥缺失 / needs_permission / 异常：静默不抛错 */
          }
        }
      }
    };

    const check = () => {
      scheduleUpcoming();
      const fired = checkStudyReminder();
      if (!fired) return;
      const bridge = getReminderBridge();
      if (bridge && typeof bridge.cancelReminder === 'function') {
        try { bridge.cancelReminder(SLOT_ID[fired.slot]); } catch { /* 静默 */ }
      }
    };

    scheduleUpcoming();
    const first = window.setTimeout(check, 2500);
    const timer = window.setInterval(check, 30_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);

  // 回前台（含从系统勿扰设置页返回）静默重检：有活动记录就重新探一次勿扰桥、重取 WakeLock；无活动会话则复位，不弹打扰提示
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') resumeStudyFocus(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // r10 Kiosk：进入作答专注会话（practice 路由 + 有会话）时尝试进入 Device Owner Lock Task；
  // 离开练习路由 / 会话结束即退出。非 DO / 无桥时壳层与 kiosk.ts 全部 no-op，不抛错、不阻塞 UI。
  useEffect(() => {
    const inFocus = s.route === 'practice' && isFocusFull(s.session);
    if (inFocus) {
      void enterStudyKiosk();
    } else {
      void exitStudyKiosk();
    }
    return () => {
      void exitStudyKiosk();
    };
  }, [s.route, s.session]);

  // 地址栏 hash 直达：#bank / #voice / #mistakes …（截图、真机外部唤起、深链共用）
  useEffect(() => {
    const apply = () => {
      const h = window.location.hash.replace(/^#/, '');
      const allowed = ['today', 'bank', 'builder', 'vocab', 'voice', 'mistakes', 'mastery', 'me', 'practice', 'study', 'diagnose', 'variants', 'review-confirm', 'summary'];
      if (allowed.includes(h)) navigate(h as Route);
    };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, []);

  // 工作台 → iframe 指令
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as { type?: string; cmd?: string; [k: string]: unknown } | null;
      if (!data || data.type !== 'recur:cmd') return;
      switch (data.cmd) {
        case 'navigate': {
        const to = data.to as Route;
        // 流程类目标（练习/诊断/同类题等）走 jumpTo 的会话准备；普通页面路由直接 navigate
        const flowTargets = new Set(['capture', 'review-confirm', 'diagnose', 'variants', 'practice', 'feedback', 'summary']);
        if (flowTargets.has(to)) jumpTo(to as Parameters<typeof jumpTo>[0]);
        else navigate(to);
        break;
      }
        case 'setTheme':
          setTheme(data.theme === 'dark' ? 'dark' : 'light');
          break;
        case 'setAnomaly':
          setAnomaly(data.key as 'aiUnavailable' | 'validationFailed' | 'noVariants' | 'lowConfidence', Boolean(data.on));
          break;
        case 'setReduceTransparency':
          setReduceTransparency(Boolean(data.on));
          break;
        case 'setReduceMotion':
          setReduceMotion(Boolean(data.on));
          break;
        case 'reset':
          resetDemo();
          break;
        default:
          break;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // 向工作台回报实际字体、资产模式与偏好（供资产模式徽标实证）
  useEffect(() => {
    const parent = window.parent;
    if (!parent || parent === window) return;
    const send = () => {
      const font = getComputedStyle(document.body).fontFamily;
      let interLoaded = false;
      let notoLoaded = false;
      try {
        interLoaded = document.fonts.check('17px "Inter Variable"');
        notoLoaded = document.fonts.check('17px "Noto Sans SC"');
      } catch {
        /* ignore */
      }
      parent.postMessage(
        {
          type: 'recur:hello',
          font,
          interLoaded,
          notoLoaded,
          assetMode: ASSET_MODE.mode,
          theme: s.settings.theme,
          reduceTransparency: s.settings.reduceTransparency,
          reduceMotion: s.settings.reduceMotion,
          anomalies: s.anomalies,
          embed: true,
        },
        '*',
      );
    };
    send();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(send).catch(() => undefined);
    }
    const t = setTimeout(send, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.settings.theme, s.settings.reduceTransparency, s.settings.reduceMotion, s.anomalies]);

  const isParchment = s.route === 'today' || s.route === 'empty';

  let page: ReactNode;
  switch (s.route) {
    case 'today':
      page = <TodayPage layout={layout} />;
      break;
    case 'recognizing':
      page = <RecognizingPage />;
      break;
    case 'review-confirm':
      page = <ReviewConfirmPage layout={layout} />;
      break;
    case 'diagnose':
      page = <DiagnosePage layout={layout} />;
      break;
    case 'variants':
      page = <VariantsPage layout={layout} />;
      break;
    case 'practice':
      page = <PracticePage layout={layout} />;
      break;
    case 'summary':
      page = <SummaryPage layout={layout} />;
      break;
    case 'mistakes':
    case 'mistake-detail':
      page = <LibraryPage layout={layout} route={s.route} />;
      break;
    case 'mastery':
      page = <MasteryPage layout={layout} />;
      break;
    case 'study':
      page = <StudyPage />;
      break;
    case 'me':
      page = <MePage layout={layout} />;
      break;
    case 'e01':
      page = <E01Page />;
      break;
    case 'e02':
      page = <E02Page />;
      break;
    case 'voice':
      page = <VoicePage />;
      break;
    case 'bank':
      page = <BankPage layout={layout} />;
      break;
    case 'vocab':
      page = <VocabPage />;
      break;
    case 'builder':
      page = <BuilderPage layout={layout} />;
      break;
    case 'empty':
      page = <EmptyPage />;
      break;
    default:
      page = <TodayPage layout={layout} />;
  }

  const showRail = (layout === 'win' || layout === 'tablet-h') && s.route === 'today';
  // 专注全屏只在作答会话内、且仍在练习页生效；退出练习 / 结束会话 / 跳到总结页自动收起
  const focusFull = s.route === 'practice' && isFocusFull(s.session);

  return (
    <div
      className="app"
      data-route={s.route}
      data-layout={layout}
      data-theme={s.settings.theme}
      data-reduce-transparency={String(s.settings.reduceTransparency)}
      data-reduce-motion={String(s.settings.reduceMotion)}
      data-focus-full={String(focusFull)}
    >
      <ArtBackdrop variant="auto" />
      {layout !== 'phone' && layout !== 'compact' ? <Sidenav layout={layout} active={active} /> : null}
      <div className="center">
        {layout === 'phone' ? <PhoneTopbar /> : null}
        {layout === 'compact' ? <CompactTopbar route={s.route} onMenu={() => setMenuOpen(true)} /> : null}
        <main className={cx('main', isParchment && 'bg-parchment')}>
          <div key={s.route} className="page-enter" data-dir={dirRef.current}>
            {page}
          </div>
        </main>
        {layout === 'phone' ? <Tabbar active={active} /> : null}
      </div>
      {showRail ? (
        <aside className="rail" aria-label="学习概览">
          <TodayRail />
        </aside>
      ) : null}
      <Particles />
      <AmbientFX />
      <MotionR10 route={s.route} dir={dirRef.current} />
      <Toast message={s.toast} />
      <RuleDialog />

      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title="去哪里？">
        <div className="menu-list">
          {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              className="menu-item"
              onClick={() => {
                setMenuOpen(false);
                goNav(key);
              }}
            >
              <Icon size={20} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <p className="caption menu-note">
          五科真题库已接入 · 诊断、同类题与判题走 DeepSeek，未配 Key 时本地规则兜底
        </p>
      </Sheet>
      <LaunchIntro />
    </div>
  );
}