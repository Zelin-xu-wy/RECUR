/**
 * 图标层：Lucide（lucide-react 0.545，ISC 许可）。
 * 对外导出与旧组件同名，页面 import 路径不变；weight 参数保留为兼容占位（Lucide 为线框图标）。
 * 用法：<House size={20} aria-hidden />
 */
import type { ComponentType, SVGProps } from 'react';
import * as Lucide from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'ref'> {
  size?: number | string;
  /** 兼容旧图标调用；Lucide 不区分字重，统一用 strokeWidth 控制线宽。 */
  weight?: string | number;
  strokeWidth?: number | string;
}

function wrap(Icon: LucideIcon) {
  return function IconCmp({ size = 20, weight: _weight, strokeWidth = 1.8, ...rest }: IconProps) {
    return (
      <Icon
        width={size}
        height={size}
        strokeWidth={strokeWidth}
        aria-hidden="true"
        {...rest}
      />
    );
  };
}

export const House = wrap(Lucide.House);
export const BookX = wrap(Lucide.BookX);
export const ChevronLeft = wrap(Lucide.ChevronLeft);
export const ChevronRight = wrap(Lucide.ChevronRight);
export const ChevronDown = wrap(Lucide.ChevronDown);
export const CircleUserRound = wrap(Lucide.CircleUserRound);
export const Gauge = wrap(Lucide.Gauge);
export const Menu = wrap(Lucide.Menu);
export const PencilLine = wrap(Lucide.PencilLine);
export const ArrowLeft = wrap(Lucide.ArrowLeft);
export const Undo2 = wrap(Lucide.Undo2);
export const Redo2 = wrap(Lucide.Redo2);
export const ArrowRight = wrap(Lucide.ArrowRight);
export const Camera = wrap(Lucide.Camera);
export const Check = wrap(Lucide.Check);
export const ClipboardPaste = wrap(Lucide.ClipboardPaste);
export const FileText = wrap(Lucide.FileText);
export const Image = wrap(Lucide.Image);
export const Keyboard = wrap(Lucide.Keyboard);
export const Lightbulb = wrap(Lucide.Lightbulb);
export const Loader2 = wrap(Lucide.Loader2);
export const RefreshCw = wrap(Lucide.RefreshCw);
export const CalendarDays = wrap(Lucide.CalendarDays);
export const Plus = wrap(Lucide.Plus);
export const Sparkles = wrap(Lucide.Sparkles);
export const CheckCircle2 = wrap(Lucide.CheckCircle2);
export const Clock = wrap(Lucide.Clock);
export const RotateCcw = wrap(Lucide.RotateCcw);
export const XCircle = wrap(Lucide.XCircle);
export const BookOpen = wrap(Lucide.BookOpen);
export const Pencil = wrap(Lucide.Pencil);
export const Play = wrap(Lucide.Play);
export const Search = wrap(Lucide.Search);
export const Target = wrap(Lucide.Target);
export const X = wrap(Lucide.X);
export const Cloud = wrap(Lucide.Cloud);
export const CloudOff = wrap(Lucide.CloudOff);
export const Eraser = wrap(Lucide.Eraser);
export const Eye = wrap(Lucide.Eye);
export const EyeOff = wrap(Lucide.EyeOff);
export const Info = wrap(Lucide.Info);
export const KeyRound = wrap(Lucide.KeyRound);
export const Plug = wrap(Lucide.Plug);
export const ShieldCheck = wrap(Lucide.ShieldCheck);
export const Trash2 = wrap(Lucide.Trash2);
export const SkipForward = wrap(Lucide.SkipForward);
export const LayoutDashboard = wrap(Lucide.LayoutDashboard);
export const Moon = wrap(Lucide.Moon);
export const Sun = wrap(Lucide.Sun);
export const Ruler = wrap(Lucide.Ruler);
export const TriangleAlert = wrap(Lucide.TriangleAlert);
export const AlertCircle = wrap(Lucide.AlertCircle);

/* —— 真内容接入（题库/语音） —— */
export const BookPages = wrap(Lucide.BookOpenText);
export const BookFill = wrap(Lucide.BookOpen);
export const Speaker = wrap(Lucide.Volume2);
export const SpeakerFill = wrap(Lucide.Volume2);
export const Waveform = wrap(Lucide.AudioWaveform);
export const Headphones = wrap(Lucide.Headphones);
export const Mic = wrap(Lucide.Mic);
export const Stop = wrap(Lucide.Square);
export const Speech = wrap(Lucide.MessagesSquare);
export const Grid = wrap(Lucide.LayoutGrid);
export const ListBullet = wrap(Lucide.List);
export const GraduationCap = wrap(Lucide.GraduationCap);
export const StarFill = wrap(Lucide.Star);
export const QuestionCircle = wrap(Lucide.CircleHelp);
export const ArrowUpRight = wrap(Lucide.ArrowUpRight);
export const ChartLine = wrap(Lucide.ChartLine);
export const Gear = wrap(Lucide.Settings);
export const PlayFill = wrap(Lucide.Play);
export const CheckCircleFill = wrap(Lucide.CircleCheck);
export const CloudFill = wrap(Lucide.Cloud);
export const Timer = wrap(Lucide.Timer);
export const Flame = wrap(Lucide.Flame);
export const Trophy = wrap(Lucide.Trophy);
export const PaintPalette = wrap(Lucide.Palette);
export const MusicNote = wrap(Lucide.Music);
export const Bookmark = wrap(Lucide.Bookmark);
export const Tag = wrap(Lucide.Tag);
export const Scroll = wrap(Lucide.Scroll);
export const Function = wrap(Lucide.SquareFunction);
export const Atom = wrap(Lucide.Atom);
export const Gearshape = wrap(Lucide.Settings);
export const WrenchAndScrewdriver = wrap(Lucide.Wrench);
export const SparklesStack = wrap(Lucide.Sparkles);
export const Hourglass = wrap(Lucide.Hourglass);
export const Stopwatch = wrap(Lucide.Timer);
export const Bell = wrap(Lucide.Bell);
export const Heart = wrap(Lucide.Heart);
export const Star = wrap(Lucide.Star);
export const Lock = wrap(Lucide.Lock);
export const Folder = wrap(Lucide.Folder);
export const Globe = wrap(Lucide.Globe);
export const Puzzle = wrap(Lucide.Puzzle);
export const Bolt = wrap(Lucide.Zap);
export const Flag = wrap(Lucide.Flag);
export const Gift = wrap(Lucide.Gift);
export const Seal = wrap(Lucide.BadgeCheck);
export const BookmarkFill = wrap(Lucide.Bookmark);
export const TagFill = wrap(Lucide.Tag);
export const Wrench = wrap(Lucide.Wrench);
export const Highlighter = wrap(Lucide.Highlighter);
export const PencilRuler = wrap(Lucide.PencilRuler);
export const Eyedropper = wrap(Lucide.Pipette);
export const LocationPin = wrap(Lucide.MapPin);
export const Barcode = wrap(Lucide.Barcode);
export const Banknote = wrap(Lucide.Banknote);
export const WaveformEcg = wrap(Lucide.Activity);
export const Medal = wrap(Lucide.Medal);
export const MedalStar = wrap(Lucide.Medal);
export const Fx = wrap(Lucide.SquareFunction);
export const Restart = wrap(Lucide.RotateCcw);
export const HeartSlash = wrap(Lucide.HeartCrack);
export const HeartFill = wrap(Lucide.Heart);
export const SealFill = wrap(Lucide.BadgeCheck);
export const CameraAperture = wrap(Lucide.Aperture);
export const GlobeAmericas = wrap(Lucide.Globe);
export const BubbleLeft = wrap(Lucide.MessageCircle);
export const BubbleRight = wrap(Lucide.MessageCircle);
export const BatteryFull = wrap(Lucide.BatteryFull);
export const Alarm = wrap(Lucide.AlarmClock);
export const BookmarkSquare = wrap(Lucide.Bookmark);
export const ListNumber = wrap(Lucide.ListOrdered);
export const ListStar = wrap(Lucide.ListChecks);
export const Character = wrap(Lucide.CaseSensitive);
export const Option = wrap(Lucide.Option);
export const Pause = wrap(Lucide.Pause);
export const BackwardEnd = wrap(Lucide.SkipBack);
export const ChevronUp = wrap(Lucide.ChevronUp);
export const ArrowUp = wrap(Lucide.ArrowUp);
export const ArrowDown = wrap(Lucide.ArrowDown);
export const TagCircle = wrap(Lucide.Tag);
export const ScrollFill = wrap(Lucide.ScrollText);
export const GraduationCapFill = wrap(Lucide.GraduationCap);
export const GearshapeFill = wrap(Lucide.Settings);
export const PaintPaletteFill = wrap(Lucide.Palette);
export const MusicNoteList = wrap(Lucide.ListMusic);
export const Checklist = wrap(Lucide.ListChecks);
export const Shield = wrap(Lucide.Shield);

export type IconSize = { size?: number | string };
export type IconComponent = ComponentType<IconProps & IconSize>;
