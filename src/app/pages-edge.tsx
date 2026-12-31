import { CalendarDays, Plus, Sparkles } from '../ui/icons';
import { captureDemo, openCapture, setRuleSheet, today, useApp } from '../state/store';
import { Button, Chip, Dialog } from '../ui/components';
import { EmptyArt } from '../ui/Artwork';
import { CaptureSheet } from './pages-capture';

/** E03 · 首次空状态（仅空状态预览态可达；不写 localStorage 主状态） */
export function EmptyPage() {
  const L = today();
  const [, mo, da] = L.split('-').map(Number);
  return (
    <div className="page page-today-inner page-empty">
      <header className="today-head">
        <div className="today-head-text">
          <h1 className="h1">今天，先收第一道不会的题。</h1>
          <p className="lead today-lead">
            错题本还是空的。把不会的题收进来，确认卡在哪一步，系统会安排同类题和到期复习。
          </p>
          <div className="meta-line">
            <span className="meta-date">
              <CalendarDays size={15} aria-hidden="true" />
              {mo}月{da}日
            </span>
            <span>天津单招 · 数学</span>
            <Chip>五科真题库已接入</Chip>
            <Chip tone="active">空状态预览 · 不改写本地数据</Chip>
          </div>
        </div>
      </header>

      <section className="card task-card empty-card" aria-labelledby="empty-title">
        <div className="task-card-main">
          <h2 className="h3" id="empty-title">
            还没有错题
          </h2>
          <p className="task-meta">不用先建计划。收一道今天不会的题，卡点确认后，它会自动排进复习。</p>
          <p className="caption empty-caption">收题之后，这里会出现：今日到期、继续上次、错题本和按知识点的掌握度。</p>
          <div className="empty-actions">
            <Button onClick={openCapture} icon={<Plus size={18} aria-hidden="true" />}>
              收一道不会的题
            </Button>
            <Button variant="secondary" onClick={captureDemo} icon={<Sparkles size={17} aria-hidden="true" />}>
              随机抽一道真题体验
            </Button>
          </div>
        </div>
        <EmptyArt kind="mistakes" className="empty-art" />
      </section>

      <p className="caption">
        这里是“首次使用”的空状态预览：当前页面只在内存里操作，不会改写本地保存的数据；点工作台上的“空状态预览”可以退出。
      </p>
      <CaptureSheet />
    </div>
  );
}

/** 规则说明弹层（今日右栏 / 我的 / 工作台共用） */
export function RuleDialog() {
  const s = useApp();
  return (
    <Dialog
      open={s.ruleSheetOpen}
      onClose={() => setRuleSheet(false)}
      title="规则说明"
      actions={<Button onClick={() => setRuleSheet(false)}>知道了</Button>}
    >
      <div className="rule-dialog">
        <h3 className="label">状态</h3>
        <ul className="rule-list">
          <li>
            <strong>待确认</strong>：题收进来了、卡点还没确认。不入统计、不安排复习。
          </li>
          <li>
            <strong>待消灭</strong>：已确认卡点；掌握进度 0 或 1。
          </li>
          <li>
            <strong>观察中</strong>：已连续独立做对 2 次（掌握进度 2），3 天后再复习一次。
          </li>
          <li>
            <strong>已消灭</strong>：连续 3 个学习日各独立做对 1 次，不再强制安排复习。
          </li>
        </ul>
        <h3 className="label">什么算“独立做对”</h3>
        <p className="body">没看提示、答对，并且自评“真会了”。三者缺一，只算“辅助完成”，不计独立。</p>
        <h3 className="label">下次复习日</h3>
        <ul className="rule-list">
          <li>确认卡点 / 辅助完成 / 自评还犹豫 / 答错：排到下一个学习日。</li>
          <li>独立做对第 1 次：下一个学习日；第 2 次：3 天后（观察中）；第 3 次：已消灭。</li>
          <li>同一道题每天只计 1 次进度，多练不重复加分。</li>
          <li>连续跳过 2 次：顺延 1 天。</li>
          <li>提前重做（再练一道、先重做原题）只记作答，不推进进度。</li>
          <li>编辑卡点只改文案、错因、主知识点，不动进度和下次复习日。</li>
        </ul>
        <h3 className="label">学习日</h3>
        <p className="body">按北京时间（Asia/Shanghai）自然日切换：每天 00:00 起算新的学习日，凌晨时段不再回算前一天。</p>
        <p className="caption">规则与产品企划书 §5.6 一致；题库为内置五科真题库；卡点候选与同类题走 DeepSeek，未配 Key 时本地规则兜底。</p>
      </div>
    </Dialog>
  );
}