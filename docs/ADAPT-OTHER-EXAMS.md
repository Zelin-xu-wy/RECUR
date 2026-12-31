# 用同一套源码做不同考试版本（高考版 / 单招版 / 对口升学版）

## 0. 一句话结论

RECUR 是一个**内容驱动的备考应用模板**：错题本、到期复习、组卷练习、学习分析、界面动效、本地/云端 AI 与 Android 打包链路都不绑定具体考试。

同一份源码，**换一套该考试的题库数据和考试元信息，就能变成对应版本**：

- 想做**单招版** → 换目标学校/省份的单招题库、学校名和考试日；
- 想做**高考版** → 换高考题库，并把五科槽位调整为“语数英 + 选考科目”（或扩展到六科）；
- 想做**对口升学版** → 换文化课 + 专业综合题库，专业科目可复用或扩展科目槽位。

只要你能把资料整理成下面约定的题库 JSON，源码就能把它读进来并复用全部学习流程。**模板本身不需要为每个学校/考试重写。**

---

## 1. 哪些是通用的，哪些随考试变化

| 层次 | 是否随考试变化 | 说明 |
|---|---|---|
| 页面与交互（今日/题库/练习/错题/我的/专注等） | 通用 | 组件和流程不区分考试类型 |
| 学习算法（间隔复习、掌握度、组卷、同类题） | 通用 | 只依赖规范化后的题目字段 |
| AI 诊断/答疑适配层 | 通用 | 提示词里的“天津单招”字样可按考试改，接口不变 |
| 视觉素材、字体、音效、动效 | 通用 | 不随题库变化 |
| Android 壳与打包脚本 | 通用 | `scripts/build-android.mjs` 不变 |
| 题库内容 | **按考试替换** | `public/content/banks/*.json` |
| 题库元信息（题量、版本、清单） | **按考试更新** | `public/content/manifest.json`、`src/content/bank.ts` 的 `BANK_FILE` |
| 考试名称、默认考试日等展示文案 | **按考试修改** | 见 §4.3 的清单 |
| 科目数量/科目种类 | 同五科结构时可直接换；否则需改科目槽位 | 见 §5 |

---

## 2. 当前模板固定的“五科槽位”

代码中目前有 5 个固定科目键：

```ts
type SubjectKey = 'math' | 'physics' | 'machine' | 'english' | 'chinese';
```

对应：

| 槽位键 | 默认名称 | 默认题库文件 | 默认题型规范化函数 |
|---|---|---|---|
| `chinese` | 语文 | `public/content/banks/chinese.json` | `normalizeChinese` |
| `math` | 数学 | `public/content/banks/math.json` | `normalizeMath` |
| `english` | 英语 | `public/content/banks/english.json` | `normalizeEnglish` |
| `physics` | 物理 | `public/content/banks/physics.json` | `normalizePhysics` |
| `machine` | 机械基础 | `public/content/banks/machine.json` | `normalizeMachine` |

- **同五科结构**（例如另一个省的单招、另一个学校的单招）：直接替换这 5 个 JSON 即可。
- **高考版/对口升学版**如果科目不同：可以把 `machine` 槽位改造成“选考科目/专业综合”的通用槽位，或者按 §5 扩展 `SubjectKey` 增加科目。

> 说明：`english_history.json` 是英语历史题型归档，属于可选参考文件；不参与默认组卷。

---

## 3. 数据层：换题库就是换 `public/content/banks/*.json`

应用运行时通过 `src/content/bank.ts` 的 `loadSubject()` 从 `public/content/banks/` 读取 JSON，再经 `normalizeBank()` 规范化为统一 `BankQuestion`。**只要 JSON 字段对得上，页面、错题本和复习算法就自动工作。**

### 3.1 五科 JSON 的顶层结构

| 科目 | 顶层字段 | 说明 |
|---|---|---|
| 数学 `math.json` | `meta`, `questions[]` | 题目为 `questions` 数组 |
| 物理 `physics.json` | `meta`, `questions[]` | 题目为 `questions` 数组 |
| 机械基础 `machine.json` | `meta`, `questions[]` | 题目为 `questions` 数组 |
| 英语 `english.json` | `meta`, `questions[]` | 题目为 `questions` 数组 |
| 语文 `chinese.json` | `passages[]`, `papers[]`, `questions[]`（可带 `meta`） | 阅读材料、试卷信息与题目分开 |

**最小可用原则**：每道题至少要有 `id` 和 `stem`（题干），否则规范化后会得到空题干并被测试拦截。要让某道题能被自动判分，还需要 `options`（≥2 个选项）且 `answer` 是选项字母（如 `A`）。

### 3.2 各科常用字段对照（按现有题库实际结构）

#### 数学 `math.json`

```json
{
  "meta": { "title": "数学题库", "version": "1.0.0" },
  "questions": [
    {
      "id": "MATH-2027-0001",
      "stem": "题干文本，公式可用 \\( ... \\)",
      "options": [{ "label": "A", "text": "选项A" }, { "label": "B", "text": "选项B" }],
      "answer": "A",
      "solution": "解析文本",
      "solution_steps": ["步骤1", "步骤2"],
      "module": "函数",
      "topic": "集合与函数",
      "knowledge_points": ["知识点1"],
      "difficulty": "中等",
      "type": "single_choice",
      "paper_id": "P-2027-01",
      "paper_title": "2027 模拟卷",
      "year": 2027,
      "source_type": "模拟卷",
      "score": 3,
      "question_no": 1,
      "tier": "core"
    }
  ]
}
```

#### 物理 `physics.json`

```json
{
  "meta": { "title": "物理题库", "version": "1.0.0" },
  "questions": [
    {
      "id": "PHY-0001",
      "stem": "题干文本",
      "options": ["A. 选项A", "B. 选项B"],
      "answer": "A",
      "explanation": "解析文本",
      "steps": ["步骤1"],
      "section": "力学",
      "topic": "牛顿运动定律",
      "tags": ["知识点1"],
      "difficulty": "中等",
      "question_type": "choice",
      "figures": [{ "label": "图1", "description": "图注文本" }],
      "source": {
        "paper": "2027 模拟卷",
        "year": 2027,
        "paper_type": "模拟卷",
        "question_no": 1
      },
      "score": 4
    }
  ]
}
```

#### 机械基础 `machine.json`

```json
{
  "meta": { "title": "专业基础题库", "version": "1.0.0" },
  "questions": [
    {
      "id": "MACH-0001",
      "stem": "题干文本",
      "options": [{ "key": "A", "text": "选项A" }, { "key": "B", "text": "选项B" }],
      "answer": "A",
      "explanation": "解析文本",
      "steps": ["步骤1"],
      "block": "机构与传动",
      "kpName": "带传动",
      "tags": ["知识点1"],
      "difficulty": "容易",
      "type": "single_choice",
      "typeName": "单选题",
      "source": { "ref": "2027 模拟卷一", "type": "模拟卷" },
      "chapterNo": 1,
      "chapter": "第一章 机械基础",
      "section": "第一节",
      "seq": 1
    }
  ]
}
```

> `machine` 槽位的规范化函数是专业基础题型风格，**如果拿它当“高考化学/生物/政治/专业综合”槽位，建议改名为通用科目并保留同样的字段结构**，或者按 §5 新增科目规范化函数。

#### 英语 `english.json`

```json
{
  "meta": { "title": "英语题库", "version": "1.0.0" },
  "questions": [
    {
      "id": "ENG-0001",
      "stem": "题干/小题文本",
      "passage": "阅读或完形材料；没有就留空",
      "options": [{ "label": "A", "text": "选项A" }, { "label": "B", "text": "选项B" }],
      "answer": "A",
      "solution": "解析文本",
      "solution_steps": ["步骤1"],
      "module": "阅读理解",
      "topic": "细节理解",
      "knowledge_points": ["知识点1"],
      "difficulty": "中等",
      "type": "reading_choice",
      "paper_id": "P-2027-01",
      "paper_title": "2027 模拟卷",
      "year": 2027,
      "source_type": "模拟卷",
      "score": 2,
      "question_no": 16,
      "tier": "core"
    }
  ]
}
```

#### 语文 `chinese.json`

```json
{
  "passages": [
    { "passage_id": "P1", "title": "文章标题", "author": "作者", "text": "文章原文" }
  ],
  "papers": [
    { "paper_id": "PAPER-2027-01", "paper_name": "2027 模拟卷一", "source_type": "模拟卷", "year": 2027 }
  ],
  "questions": [
    {
      "id": "CHN-0001",
      "stem": "题干文本",
      "passage_id": "P1",
      "options": [{ "label": "A", "text": "选项A" }, { "label": "B", "text": "选项B" }],
      "answer": "A",
      "answer_text": "可读答案",
      "explanation": "解析文本",
      "section": "现代文阅读",
      "knowledge_point": "知识点1",
      "tags": ["知识点1"],
      "difficulty": "中等",
      "question_type": "选择题",
      "paper_id": "PAPER-2027-01",
      "original_number": 1,
      "score": 3
    }
  ]
}
```

> 以上是“现有五科规范化函数实际会读取的字段”。不同考试可以按同一字段填自己的内容；字段名不要改，改的是字段里的考试内容。

---

## 4. 换成另一个考试版本的具体步骤

### 4.1 准备材料

把目标考试的真题/模拟卷/考纲整理成题目条目，至少包含：题干、答案、解析、科目、模块/知识点、题型、来源（年份/卷名）。资料越全，题库质量越高；**只要求你有权使用这些资料**。

### 4.2 生成题库 JSON

按 §3 的字段结构生成 5 个 JSON，放入：

```text
public/content/banks/
  chinese.json
  math.json
  english.json
  physics.json
  machine.json
  english_history.json   # 可选：历史题型归档
```

不需要改 `src/` 里的加载逻辑；应用会通过 `loadSubject()` 自动读取。

### 4.3 更新元信息和展示文案

1. `public/content/manifest.json`：`name`、各科 `question_count` / `paper_count` / `version` / `audit_status`（用于资料清单展示）。
2. `src/content/bank.ts`：
   - `BANK_FILE` 中五个槽位的 `count`、`papers`、`version`、`audit` 要与新题库一致（测试会核对题量）。
   - `SUBJECT_SHORT` 如果科目名称变化（例如 `machine` 槽位改叫“化学”或“专业综合”），同步改显示名。
3. 考试名称 / 背景文案（当前仓库里这些位置仍写着“天津单招”，换版本时按需替换）：
   - `index.html`：页面 `<title>`
   - `src/app/App.tsx`：侧边栏 `brand-sub`
   - `src/app/pages-today.tsx`：`examLabel`（倒计时文案中的“2027 天津单招”）
   - `src/app/pages-me.tsx`：考试日设置行的倒计时文案
   - `src/app/pages-edge.tsx`：空状态里的“天津单招 · 数学”
   - `src/workbench/Workbench.tsx`：工作台标题
   - `src/ai/index.ts`、`src/ai/local/adapter.ts`：AI 提示词中的“天津单招复习诊断助手”
4. 默认考试日：`src/state/store.ts` 中 `examDate: '2027-03-27'`（用户也可以在我的页面手动改）。
5. 测试期望：
   - `src/content/bank.test.ts` 目前断言数学题为 1934 道，并有其他针对当前题库内容的断言；换题库后要同步更新这些期望值，否则 `npm run test` 会失败。
   - `scripts/audit-open-source.mjs` 要求 `public/content/banks/` 有 6 个 JSON；如果新版本不需要归档文件，可保留一个空归档或调整该审计脚本。

### 4.4 本地验证

```powershell
npm ci
npm run typecheck
npm run test
npm run build
npm run preview   # http://localhost:4173/
```

打开页面确认：题库列表能加载、题量正确、能答题/判分、错题本能写入、AI 接口可调用。

---

## 5. 如果目标考试的科目不是“语文/数学/英语/物理/机械基础”

模板的“数据驱动”边界是**五科槽位**。如果只是换考试但仍是这五科（比如另一个学校的单招），**只换 JSON 即可**；如果要变成高考六科/对口升学“文化课 + 专业综合”，需要改科目槽位：

1. `src/content/bank.ts`：
   - 扩展 `SubjectKey` 联合类型；
   - 在 `SUBJECT_ORDER`、`SUBJECT_SHORT`、`BANK_FILE` 增加新科目；
   - 为新科目写一个 `normalizeXxx()` 并注册进 `NORMALIZERS`（如果沿用现有题型格式，可直接复用 `normalizeMath` / `normalizeEnglish` 等）。
2. `src/app` 中的科目切换/图标/配色：按新科目数量调整（当前为五科写死的地方用 `SUBJECTS`/`SUBJECT_ORDER` 驱动）。
3. `public/content/banks/` 增加对应 JSON 文件。
4. 重新跑 `npm run typecheck && npm run test && npm run build`。
5. 对应测试文件按新科目补断言。

> 推荐做法：把当前 `machine` 槽位改名为 `major`（专业综合）或 `elective`（选考），保留原有规范化结构；这样高考版/对口升学版可以共用同一套五槽模板，只是换科目名称和题库。

---

## 6. 三个版本的落地示例

| 版本 | 复用部分 | 需要替换/修改 |
|---|---|---|
| **单招版（其他学校/省份）** | 全部页面、算法、Android 壳 | 5 个题库 JSON、`manifest.json`、`BANK_FILE` 计数、学校/考试名称文案、默认考试日 |
| **高考版** | 全部流程、错题/复习/AI/打包 | 高考五科或六科题库；第五槽改为选考科目并改显示名；若六科则按 §5 扩展槽位；考试文案与日期 |
| **对口升学版** | 全部流程、错题/复习/AI/打包 | 文化课题库 + 专业综合题库（可把 `machine` 槽改成专业综合）；学校/考试文案与日期 |

**共同前提**：你能拿到并有权使用的目标考试资料；语音库、模型权重、高通库和 Device Owner 属于额外可选能力，不装也不影响刷题、错题本和复习流程（见 `docs/REPRODUCE-EXCLUDED.md`）。

---

## 7. 可复现范围与边界

**能复现：**
- 任何考试版本的**刷题、题库浏览、错题本、间隔复习、学习分析、AI 诊断、Android 打包**，只要题库 JSON 按上述结构提供；
- 换题库后界面自动适配题量、模块、知识点和题型（同一套规范化规则内）；
- 教材/资料授权由版本作者自行负责，仓库不授予第三方题库版权。

**需要额外工作：**
- 科目种类超出五科槽位：按 §5 扩展科目配置；
- 想恢复英语语音点读：需要自己的录音库并用 `scripts/build-voice-index.mjs` 重建索引；
- 想用离线端侧模型：需要按 `docs/BUILD-AND-DOWNLOAD.md` 自行下载权重；HTP 加速还需自建 Qualcomm 闭源库；
- 想恢复锁机：公开版已移除 Device Owner，仅作者自用可参考 `docs/REPRODUCE-EXCLUDED.md` §4。

**结论：模板是通用的，考试差异主要是题库数据；同五科结构时换 JSON 即可，科目结构不同时按 §5 扩一次槽位，之后所有考试版本都复用同一套源码。**
