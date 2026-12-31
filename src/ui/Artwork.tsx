/**
 * RECUR · Round 9 视觉素材组件层
 * ----------------------------------------------------------------------------
 *  - <SubjectArt subject=.../> 学科插画（math / physics / mech / english / chinese）
 *  - <EmptyArt kind=.../>       空状态插画（mistakes / filters / search / voice /
 *    practice / study / offline / due）
 *  - <BrandArt/>               品牌 / 启动主视觉
 *  - <ArtBackdrop variant=.../> 克制装饰背景层（mesh 渐变 + bokeh 光场 + 低对比纹理）
 *
 * 约束（Apple HIG / 工程红线）：
 *  - 纯展示组件，不访问 window / 不绑事件，可在 jsdom / node 测试环境安全渲染；
 *  - 装饰层 pointer-events:none、aria-hidden，不遮挡内容、不抢焦点；
 *  - 配色全部走 tokens 与 artwork.css 内的 --art-* 变量，组件内不散落 hex；
 *  - 动效只保留 mount 透明度淡入，reduced-motion 双路降级（系统媒体查询 +
 *    [data-reduce-motion='true']），深色主题 [data-theme='dark'] 由 CSS 切换素材。
 */
import type { CSSProperties } from 'react';
import { cx } from './components';

export type Subject = 'math' | 'physics' | 'mech' | 'english' | 'chinese';
export type EmptyKind =
  | 'mistakes'
  | 'filters'
  | 'search'
  | 'voice'
  | 'practice'
  | 'study'
  | 'offline'
  | 'due';
export type BackdropVariant =
  | 'auto'
  | 'light'
  | 'dark'
  | 'warm'
  | 'cool'
  | 'neutral'
  | 'brand'
  | 'grid'
  | 'dots'
  | 'paper';

const SUBJECT_LABEL: Record<Subject, string> = {
  math: '数学',
  physics: '物理',
  mech: '机械基础',
  english: '英语',
  chinese: '语文',
};

const EMPTY_LABEL: Record<EmptyKind, string> = {
  mistakes: '空错题本',
  filters: '题库筛选无结果',
  search: '搜索无结果',
  voice: '语音库为空',
  practice: '尚无练习记录',
  study: '尚无学习记录',
  offline: '离线状态',
  due: '今日无到期复习',
};

/** public/ 资源相对路径（base './'，离线打包进 assets/www） */
const artUrl = (path: string): string => `${import.meta.env.BASE_URL}${path}`;

interface ArtImageProps {
  className?: string;
  /** 尺寸（宽高一致）；不传则用 CSS 变量默认值 */
  size?: number | string;
  /** 覆盖默认 alt；纯装饰图可传空字符串并由上层 aria-hidden 包裹 */
  alt?: string;
  style?: CSSProperties;
}

function sizeStyle(size: number | string | undefined): CSSProperties | undefined {
  if (size == null) return undefined;
  return { width: size, height: size };
}

/** 学科插画：卡片 / 标题区旁的克制线稿几何插画 */
export function SubjectArt({ subject, className, size, alt, style }: ArtImageProps & { subject: Subject }) {
  return (
    <figure className={cx('artwork-subject', className)} style={{ ...sizeStyle(size), ...style }}>
      <img
        src={artUrl(`art/subjects/${subject}.svg`)}
        alt={alt ?? SUBJECT_LABEL[subject]}
        draggable={false}
        loading="lazy"
        decoding="async"
      />
    </figure>
  );
}

/** 空状态插画：空错题本 / 筛选无结果 / 空搜索 / 空语音库等场景 */
export function EmptyArt({ kind, className, size, alt, style }: ArtImageProps & { kind: EmptyKind }) {
  return (
    <figure className={cx('artwork-empty', className)} style={{ ...sizeStyle(size), ...style }}>
      <img
        src={artUrl(`art/empty/${kind}.svg`)}
        alt={alt ?? EMPTY_LABEL[kind]}
        draggable={false}
        loading="lazy"
        decoding="async"
      />
    </figure>
  );
}

/** 品牌 / 启动主视觉：启动页与欢迎区使用，克制光晕 + 五科意象 */
export function BrandArt({ className, size, alt, style }: ArtImageProps) {
  return (
    <figure className={cx('artwork-brand', className)} style={{ ...sizeStyle(size), ...style }}>
      <img
        src={artUrl('art/brand/launch.svg')}
        alt={alt ?? 'RECUR 启动主视觉'}
        draggable={false}
        loading="lazy"
        decoding="async"
      />
    </figure>
  );
}

export interface ArtBackdropProps {
  /** auto 跟随祖先 [data-theme]；显式 light/dark/warm/cool/neutral/brand/grid/dots/paper 覆盖 */
  variant?: BackdropVariant;
  className?: string;
  /** 关闭纹理砖层（只留 mesh + 光场），用于内容密集页 */
  hideTile?: boolean;
  style?: CSSProperties;
}

/**
 * 装饰背景层：绝对定位、pointer-events:none、不拦截触控；
 * 分层为 mesh 渐变 / bokeh 光场 / 纹理砖，透明度受控，压在内容之下。
 * 由主控挂载到 .app 背景层（见 round9-artwork.md 接线清单）。
 */
export function ArtBackdrop({ variant = 'auto', className, hideTile, style }: ArtBackdropProps) {
  return (
    <div
      className={cx(
        'artwork-backdrop',
        `artwork-backdrop--${variant}`,
        hideTile && 'artwork-backdrop--no-tile',
        className,
      )}
      aria-hidden="true"
      style={style}
    >
      <div className="artwork-backdrop__mesh" />
      <div className="artwork-backdrop__bokeh" />
      {hideTile ? null : <div className="artwork-backdrop__tile" />}
    </div>
  );
}
