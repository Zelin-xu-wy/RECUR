/**
 * 端侧权重发布清单（W2 离线工程线 · 只读引用，权重不入 APK）
 *
 * 身份 / 体积 / SHA256 来源：W1 冻结清单（本地校验记录，公开仓库不包含私有 QA 路径）
 * 模型许可：Apache-2.0（上游基座 Qwen3.5-4B-Base，NOTICE 原样保留；plan §2.1 / R5）。
 *
 * 通道：hf-mirror.com（plan §v2.4-1）；首用下载到应用私有外部目录，不进 assets。
 * 本清单只声明元数据；实际下载 / 校验由 modelDownloader 完成，真机线接入。
 */

import type { ModelManifest } from './modelDownloader';

const HF_MIRROR_REPO = 'lhpku20010120/Omni-Edu-Pro-4B-GGUF';

/** W1 已校验的 Q4_K_M 主模型 + F16 mmproj（纯文本会话不挂载 mmproj，plan §4.1） */
export const OMNIEDU_MANIFEST: ModelManifest = {
  modelId: 'OmniEdu-Pro-4B',
  version: 'w1r2-20261229',
  files: [
    {
      id: 'q4-k-m',
      fileName: 'OmniEdu-Pro-4B-Q4_K_M.gguf',
      url: `https://hf-mirror.com/${HF_MIRROR_REPO}/resolve/main/OmniEdu-Pro-4B-Q4_K_M.gguf`,
      sha256: '3ec9a4f9b316e15c4429bccfbc6119500821773231b249a4c8ef751d5976d802',
      bytes: 2_708_804_896,
    },
    {
      id: 'mmproj-f16',
      fileName: 'mmproj-OmniEdu-Pro-4B-F16.gguf',
      url: `https://hf-mirror.com/${HF_MIRROR_REPO}/resolve/main/mmproj-OmniEdu-Pro-4B-F16.gguf`,
      sha256: '63d817f2c6ad3d2f29692196ec50f069fe96e27658ed8a47335911d1037914a9',
      bytes: 672_423_776,
      mmproj: true,
    },
  ],
};
