import { useEffect, useId, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info } from './icons';
import { statusLabel, statusTone } from '../domain/types';
import type { Mistake } from '../domain/types';
import { currentState, isOverlayState, pushOverlay, popOverlay } from './history';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/* ------------------------------ Button ------------------------------ */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'quiet' | 'tertiary' | 'danger';
  size?: 'md' | 'sm';
  block?: boolean;
  icon?: ReactNode;
};

export function Button({ variant = 'primary', size = 'md', block, icon, className, children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={cx('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', block && 'btn-block', className)}
      {...rest}
    >
      {icon ? <span className="btn-icon" aria-hidden="true">{icon}</span> : null}
      <span>{children}</span>
    </button>
  );
}

/* ------------------------------ Chips ------------------------------ */

export function Chip({ children, tone, className }: { children: ReactNode; tone?: string; className?: string }) {
  return <span className={cx('chip', tone && `tone-${tone}`, className)}>{children}</span>;
}

export function StatusChip({ mistake, className }: { mistake: Pick<Mistake, 'status' | 'streak'>; className?: string }) {
  return (
    <span className={cx('chip', `tone-${statusTone(mistake)}`, className)}>
      <span className="chip-dot" aria-hidden="true" />
      {statusLabel(mistake)}
    </span>
  );
}

export function MockTag({ children }: { children: ReactNode }) {
  return <span className="chip chip-mock">{children}</span>;
}

/* ------------------------------ Form bits ------------------------------ */

export function FieldError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p className="field-error" role="alert">
      <AlertCircle size={16} aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'ok' | 'warn' | 'error' }) {
  const Icon = tone === 'ok' ? CheckCircle2 : tone === 'warn' || tone === 'error' ? AlertCircle : Info;
  return (
    <div className={cx('note', `note-${tone}`)} role={tone === 'error' ? 'alert' : undefined}>
      <Icon size={17} aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  describedBy,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  describedBy?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      className={cx('switch', checked && 'is-on')}
      data-sound="toggle"
      onClick={() => onChange(!checked)}
    >
      <span className="switch-thumb" aria-hidden="true" />
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={cx('segmented-item', value === o.value && 'is-on')}
          data-sound="segment"
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------ Overlays ------------------------------ */

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** 弹层通用无障碍 + 历史栈 + 退场延迟：
 * Esc 关闭、Tab 焦点陷阱、打开时聚焦首个可操作项、关闭后焦点归还；
 * 打开时压一条 overlay 历史（安卓返回键退栈关闭而不是退页）；关闭先播退场动画再卸载。 */
function useOverlay(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const openRef = useRef(open);
  openRef.current = open;
  const overlayKey = useId();
  const [closing, setClosing] = useState(false);
  const [render, setRender] = useState(open);

  const close = () => {
    // 栈顶是本弹层条目 → 退栈，popstate 回调里真正关闭；否则直接关闭
    if (isOverlayState(currentState())) {
      popOverlay();
    } else {
      closeRef.current();
    }
  };

  // 弹层历史条目：打开压栈，popstate 命中本弹层时关闭
  useEffect(() => {
    if (!open) return;
    pushOverlay(overlayKey);
    const onPop = (ev: PopStateEvent) => {
      // history.back() 退栈后 ev.state 是下层路由条目（不再是 overlay）；
      // 只要本弹层仍处于打开状态，即视为由本弹层退栈触发，执行关闭。
      if (openRef.current && (!isOverlayState(ev.state) || ev.state.key === overlayKey)) {
        closeRef.current();
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [open, overlayKey]);

  // 退场延迟卸载：open=false 后先播 160ms 关闭动画，再卸载 DOM
  useEffect(() => {
    if (open) {
      setRender(true);
      setClosing(false);
      return;
    }
    if (!render) return;
    setClosing(true);
    const t = window.setTimeout(() => {
      setRender(false);
      setClosing(false);
    }, 160);
    return () => window.clearTimeout(t);
  }, [open, render]);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key !== 'Tab') return;
      const root = ref.current;
      if (!root) return;
      const nodes = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (nodes.length === 0) {
        e.preventDefault();
        root.focus();
        return;
      }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = active ? root.contains(active) : false;
      if (e.shiftKey && (!inside || active === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    const focusTimer = window.setTimeout(() => {
      const root = ref.current;
      if (!root) return;
      const auto = root.querySelector<HTMLElement>('[data-autofocus]') ?? root.querySelector<HTMLElement>(FOCUSABLE);
      (auto ?? root).focus?.();
    }, 30);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey, true);
      window.clearTimeout(focusTimer);
      prev?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return { ref, closing, render, close };
}

export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const { ref, closing, render, close } = useOverlay(open, onClose);
  if (!render) return null;
  return (
    <div
      className={cx('sheet-scrim', closing && 'closing')}
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <section
        className={cx('sheet', wide && 'sheet-wide', closing && 'closing')}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={ref}
      >
        <header className="sheet-head">
          <h2 className="h3">{title}</h2>
          <button type="button" className="sheet-close" onClick={close} aria-label="关闭">
            ×
          </button>
        </header>
        <div className="sheet-body">{children}</div>
        {footer ? <footer className="sheet-foot">{footer}</footer> : null}
      </section>
    </div>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const { ref, closing, render, close } = useOverlay(open, onClose);
  if (!render) return null;
  return (
    <div
      className={cx('dialog-scrim', closing && 'closing')}
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <section
        className={cx('dialog', closing && 'closing')}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={ref}
      >
        <h2 className="h3">{title}</h2>
        <div className="dialog-body">{children}</div>
        {actions ? <div className="dialog-actions">{actions}</div> : null}
      </section>
    </div>
  );
}

export function Toast({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="toast glass" role="status" aria-live="polite">
      {message}
    </div>
  );
}

/** 本地规则兜底标识：未连接 DeepSeek 时显示 */
export function PrototypeTag() {
  return <span className="proto-tag">本地规则兜底</span>;
}