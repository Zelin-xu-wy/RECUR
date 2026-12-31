import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/focus-full.css';
import './styles/glass.css';
import './styles/motion.css';
import './styles/liquid-motion.css';
import './styles/bank.css';
import './styles/voice.css';
import './styles/tablet4k.css';
import './styles/math-inline.css';
import './styles/study.css';
import './styles/safe-area.css';
import './styles/artwork.css';
import './styles/artwork-r10.css';
import katex from 'katex';
import { bootstrap } from './state/store';
import { installSoundEffects } from './ui/sound';
import { GlassDefs } from './ui/GlassDefs';
import { App } from './app/App';
import { Workbench } from './workbench/Workbench';

const params = new URLSearchParams(window.location.search);
// 产品本体默认入口：今日/题库/错题/练习/掌握度/语音库/我的。
// 评审工作台（画布/深色预览/异常开关）只作为本地调试页，必须显式 ?workbench=1 才进入，不进 APK 默认入口。
const embed = params.get('embed') === '1';
const useWorkbench = params.get('workbench') === '1' && !embed;
const previewEmpty = params.get('preview') === 'empty';

bootstrap({ embed, previewEmpty });
installSoundEffects();

// 真机/桌面验收探针：WebView 壳会把 console 转发到 logcat（tag RECUR_WEB），android-verify 脚本据此断言新版本已生效
console.info(`[RECUR] boot v2 title=${document.title} entry=${useWorkbench ? 'workbench' : 'app'} embed=${embed}`);
window.addEventListener('error', (e) => console.error('[RECUR] window.error', e.message));

// QA 钩子：android-verify 的全量公式裁切扫描（katex-scan.page.js）用它在页面里离线重排每条题干
(window as unknown as { __recurKatex?: typeof katex }).__recurKatex = katex;
const root = createRoot(document.getElementById('root') as HTMLElement);
root.render(
  <StrictMode>
    <GlassDefs />
    {useWorkbench ? <Workbench /> : <App />}
  </StrictMode>,
);