/**
 * RECUR 液态玻璃折射滤镜（SVG filter defs，全局渲染一次；供 CSS `backdrop-filter: url(#recur-glass-refract…)` 引用）。
 *
 * 目标质感：苹果 iOS 26 Liquid Glass —— 真透明 + 实时折射，但折射只是陪衬：只该有「厚玻璃边缘的轻透镜感」，
 * 不能把背后条纹拧成鱼鳞/人字纹（哈哈镜）。
 *
 * 第 3 轮（M2 美学独立评审 R2 结论 = 现参数「不协调」：贴边 ±40px/±32px 位移过猛）后改为三档：
 *   - #recur-glass-refract      强档（actionbar 收题条 / sidenav / toast）：SX 24 / SY 16 / turb 2
 *   - #recur-glass-refract-soft 弱档（tabbar）：SX 16 / SY 12 / turb 1.5
 *   - #recur-glass-refract-quiet 极弱档（sheet / dialog）：SX 12 / SY 10 / turb 1
 *   三档共同：中心平区放宽到 38%–62%（中心 64% 几乎不动），弯折只出现在贴边约 18% 的一圈。
 *   feDisplacementMap 单边最大位移 = scale / 2 → 强档 X ±12px / Y ±8px，弱档 ±8/±6，极弱 ±6/±5。
 *   （M2 判定标准：中心位移 ≤2px、边缘 X≤8/Y≤6 为协调，8–12/6–9 为临界；这里取临界内偏保守的上沿。）
 *
 * 结构（实测过 Chromium/WebView backdrop-filter 的坑，别改回去）：
 *   0) 两张位移图必须把「不用的那个通道」钉在 0x80(0.5)：xMap 只动 R（G/B=0.5），yMap 只动 G（R/B=0.5）。
 *      坑（2026-12-28 审计 G-2）：yMap 曾把纵向渐变编码在 B 通道（R/G 恒 0x80），而下面 feDisplacementMap
 *      的 yChannelSelector="G" → G 恒 0.5，SY 整档位移算出来全是 0，纵折射不生效。渐变必须和通道选择器
 *      一一对应：xMap 喂 R、yMap 喂 G，不要把渐变塞进未被读取的通道里。
 *      否则 xChannelSelector / yChannelSelector 读到 0 → 第一遍就整体偏移 0.5*scale，顶/左侧采样出界 → 蓝带。
 *      方向是「边缘 0.95 → 中心 0.5 → 对边 0.05」：边缘采样朝玻璃内侧取（放大/挤压感），采样不出界。
 *   1) 位移图拆成 X / Y 两张（横向渐变 / 纵向渐变）：中心一段（38%..62%）≈ 128 灰 = 0 位移 → 中间内容不变形。
 *      （单张径向图会让 R=G 变成 45° 对角位移，所以必须 X/Y 分开两张图。）
 *   2) 单通道整图位移（不做 R/G/B 三通道分别位移）：三通道分别位移（色散）在本机 WebView 上会在内容边缘
 *      出现整条饱和蓝/青带，所以色散改由 CSS ::after 的青/紫细线表达，不经过滤镜。
 *   3) 液体感：feTurbulence 固定 seed 的微位移（scale 1–2 → ±0.5–1px）叠在合成结果上 —— 静止不闪，只是表面略起伏。
 *   4) 滤镜区域四周留 20% 余量（-20%..140%）。
 *
 * 注：只作用于 backdrop（玻璃背后的内容），不会让玻璃上的文字变形。
 * 顶栏/状态栏不走这里：它用 tokens.css 的 --glass-blur-topbar（blur 10px，无位移）。
 */
const xMap = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160" preserveAspectRatio="none">
<defs><linearGradient id="gx" x1="0" y1="0" x2="1" y2="0">
<stop offset="0" stop-color="#f28080"/>
<stop offset="0.2" stop-color="#b88080"/>
<stop offset="0.38" stop-color="#878080"/>
<stop offset="0.5" stop-color="#808080"/>
<stop offset="0.62" stop-color="#798080"/>
<stop offset="0.8" stop-color="#488080"/>
<stop offset="1" stop-color="#0d8080"/>
</linearGradient></defs>
<rect width="160" height="160" fill="url(#gx)"/>
</svg>`,
)}`;

// yMap：纵向渐变编码在 G 通道（与 xMap 的 R 通道同构：边缘 0.95 → 中心 0.5 → 对边 0.05）；R/B 钉 0x80=0.5。
// 注意 feDisplacementMap 的 yChannelSelector="G"，别再把渐变写到 B 通道（G-2 旧坑）。
const yMap = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160" preserveAspectRatio="none">
<defs><linearGradient id="gy" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#80f280"/>
<stop offset="0.2" stop-color="#80b880"/>
<stop offset="0.38" stop-color="#808780"/>
<stop offset="0.5" stop-color="#808080"/>
<stop offset="0.62" stop-color="#807980"/>
<stop offset="0.8" stop-color="#804880"/>
<stop offset="1" stop-color="#800d80"/>
</linearGradient></defs>
<rect width="160" height="160" fill="url(#gy)"/>
</svg>`,
)}`;

/** 折射强度档：id / SX / SY / turbulence scale
 *  1.2.0-8 新增宽档 recur-glass-refract-wide：只在 ≥1024px 平板布局生效
 *  （平板面大，24/16 在 1500px 宽面上贴边区域几乎看不出弯折）；手机三档不动。
 *  2026-12-28 云端增强：宽档 SX 30→38 / SY 20→26 / turb 2.2→2.8（仅平板；仍保持中心平区 38–62%）。 */
const TIERS = [
  { id: 'recur-glass-refract-wide', sx: 38, sy: 26, turb: 2.8 },
  { id: 'recur-glass-refract', sx: 24, sy: 16, turb: 2 },
  { id: 'recur-glass-refract-soft', sx: 16, sy: 12, turb: 1.5 },
  { id: 'recur-glass-refract-quiet', sx: 12, sy: 10, turb: 1 },
] as const;

export function GlassDefs() {
  return (
    <svg className="glass-defs" aria-hidden="true" focusable="false" width="0" height="0">
      <defs>
        {TIERS.map((t) => (
          <filter key={t.id} id={t.id} x="-20%" y="-20%" width="140%" height="140%" colorInterpolationFilters="sRGB">
            <feImage href={xMap} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="xmap" />
            <feImage href={yMap} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="ymap" />
            <feTurbulence type="fractalNoise" baseFrequency="0.006 0.009" numOctaves="2" seed="5" result="noise" />

            {/* X 透镜位移（xMap.R 横向渐变；xMap.G=B=0.5 → 纵向 0） */}
            <feDisplacementMap in="SourceGraphic" in2="xmap" scale={String(t.sx)} xChannelSelector="R" yChannelSelector="G" result="dx" />
            {/* Y 透镜位移（yMap.G 纵向渐变；yMap.R=B=0.5 → 横向 0） */}
            <feDisplacementMap in="dx" in2="ymap" scale={String(t.sy)} xChannelSelector="R" yChannelSelector="G" result="dy" />
            {/* 液体表面微起伏 */}
            <feDisplacementMap in="dy" in2="noise" scale={String(t.turb)} xChannelSelector="R" yChannelSelector="G" />
          </filter>
        ))}
      </defs>
    </svg>
  );
}