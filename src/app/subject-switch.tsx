import { SUBJECT_ORDER, SUBJECT_SHORT, type SubjectKey } from '../content/bank';
import { setCurrentSubject, useApp } from '../state/store';
import { cx } from '../ui/components';

/**
 * 五科切换 segmented 控件：今日页 / 题库页 / 错题本 / 掌握度共用。
 * 选中值写入 store.currentSubject（持久化），全链路按该学科过滤。
 */
export function SubjectSwitch({ align = 'start' }: { align?: 'start' | 'center' }) {
  const s = useApp();
  return (
    <div className={cx('segmented subject-switch', align === 'center' && 'is-center')} role="tablist" aria-label="学科切换">
      {SUBJECT_ORDER.map((k: SubjectKey) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={s.currentSubject === k}
          className={cx('segmented-item', s.currentSubject === k && 'is-on')}
          onClick={() => setCurrentSubject(k)}
        >
          {SUBJECT_SHORT[k]}
        </button>
      ))}
    </div>
  );
}
