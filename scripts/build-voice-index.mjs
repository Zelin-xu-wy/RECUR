// 从自备语音库（01/02/03/04 四个分库的 index.csv）生成 public/content/voice-index.json。
// 默认读取 ./voice-library；也可用 --voice-root 或环境变量 RECUR_VOICE_ROOT 指定。
//
// 用法：
//   node scripts/build-voice-index.mjs
//   node scripts/build-voice-index.mjs --voice-root D:\my-voice-library
//   RECUR_VOICE_ROOT=/path/to/voice-library node scripts/build-voice-index.mjs
//
// 目录结构（与 App 的 voice-index 结构一致）：
//   <voice-root>/01_48个音标/index.csv
//   <voice-root>/02_考纲词汇/index.csv
//   <voice-root>/03_辨音题词汇/index.csv
//   <voice-root>/04_书面表达/index.csv  +  04_书面表达/范文英文/01.txt ...
// 各分库的 CSV 表头见 docs/REPRODUCE-EXCLUDED.md。
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const arg = (flag, def) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
};
const VOICE = arg('--voice-root', process.env.RECUR_VOICE_ROOT || 'voice-library');
const VOICE_02_DIR = arg('--voice-root-02', process.env.RECUR_VOICE_ROOT_02 || join(VOICE, '02_考纲词汇'));
const OUT = arg('--out', join(ROOT, 'public', 'content', 'voice-index.json'));
const voiceRootOf = (folder) => (folder === '02_考纲词汇' ? VOICE_02_DIR : join(VOICE, folder));

function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let inQ = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQ) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
      else cell += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); if (row.some((c) => c.trim() !== '')) rows.push(row); }
  return rows;
}
function toObjects(rows) {
  const head = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
// 空起止秒 → null（不要 Number('')=0，避免落成 0,0 零长片段）
const numOrNull = (v) => {
  const t = (v ?? '').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
function readSection(folder, rootDir = join(VOICE, folder)) {
  const csvPath = join(rootDir, 'index.csv');
  if (!existsSync(csvPath)) throw new Error(`找不到 ${csvPath}（请按 docs/REPRODUCE-EXCLUDED.md 准备语音库）`);
  return toObjects(parseCsv(readFileSync(csvPath, 'utf8')));
}

const voice = { generated_at: new Date().toISOString(), source: 'voice-library', source02: '02_考纲词汇', format: '44.1kHz / 双声道 / 16bit PCM WAV', sections: {} };
{
  const folder = '01_48个音标';
  const rows = readSection(folder);
  voice.sections.phonetics = {
    key: 'phonetics', folder, title: '48 个音标',
    items: rows.map((r) => ({ no: Number(r['序号']), ipa: r['音标'], category: r['类别'], example: r['例词'], file: r['音频文件'], seconds: Number(r['单条时长秒']) || null, note: r['备注'] || '' })),
  };
  console.log(`音标 ${voice.sections.phonetics.items.length} 条`);
}
{
  const folder = '02_考纲词汇';
  const rows = readSection(folder, join(VOICE_02_DIR));
  voice.sections.words = {
    key: 'words', folder, title: '考纲词汇',
    items: rows.map((r) => ({ no: Number(r['序号']), word: r['英文'], pos: r['词性'], cn: r['中文释义'], file: r['音频文件'], start: numOrNull(r['起始秒']), end: numOrNull(r['结束秒']), note: r['备注'] || '' })),
  };
  console.log(`考纲词汇 ${voice.sections.words.items.length} 条`);
}
{
  const folder = '03_辨音题词汇';
  const rows = readSection(folder);
  voice.sections.discrimination = {
    key: 'discrimination', folder, title: '辨音题词汇',
    items: rows.map((r) => ({ no: Number(r['序号']), word: r['单词'], file: r['音频文件'], start: numOrNull(r['起始秒']), end: numOrNull(r['结束秒']), source: r['来源'] || '', refs: r['题号'] || '' })),
  };
  console.log(`辨音词汇 ${voice.sections.discrimination.items.length} 条`);
}
{
  const folder = '04_书面表达';
  const rows = readSection(folder);
  const items = rows.map((r) => {
    const no = String(r['序号']).padStart(2, '0');
    let text = '';
    try { text = readFileSync(join(VOICE, folder, '范文英文', `${no}.txt`), 'utf8').trim(); } catch { /* 无 txt 时留空 */ }
    return { no: Number(r['序号']), topic: r['主题'], wordCount: Number(r['英文词数']) || null, seconds: Number(r['时长秒']) || null, file: r['音频文件'], segments: r['分段说明'] || '', text };
  });
  voice.sections.writing = { key: 'writing', folder, title: '书面表达范文', items };
  console.log(`书面表达 ${items.length} 条（含范文文本 ${items.filter((i) => i.text).length} 篇）`);
}
const allItems = Object.values(voice.sections).flatMap((s) => s.items.map((it) => `${s.folder}/${it.file}`));
const missing = [...new Set(allItems)].filter((p) => {
  const folder = p.split('/')[0];
  const file = p.slice(folder.length + 1);
  return !existsSync(join(voiceRootOf(folder), file));
});
voice.stats = { totalRows: allItems.length, uniqueWavReferenced: new Set(allItems).size, missingWav: missing.length };
console.log(`语音索引：引用的 WAV ${voice.stats.uniqueWavReferenced} 个，缺失 ${missing.length} 个`);
if (missing.length) { console.log('缺失样例：', missing.slice(0, 10)); process.exit(1); }
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(voice));
console.log(`voice-index.json ${(statSync(OUT).size / 1024).toFixed(0)} KB → ${OUT}`);
