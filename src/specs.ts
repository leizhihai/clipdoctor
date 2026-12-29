import type { VideoInfo } from "./probe.js";

/**
 * 平台视频规格（公开投稿规范整理，2026）。
 * 这是「体检标准」——每个平台声明它要什么，check.ts 逐项比对。
 */
export interface VideoSpec {
  id: string;
  name: string;
  /** 推荐方向：竖屏 9:16 或横屏 16:9 或任意 */
  aspect: "9:16" | "16:9" | "any";
  /** 推荐分辨率（短边基准），实际按长宽比适配 */
  targetWidth?: number;
  targetHeight?: number;
  /** 时长区间（秒），null 表示不限 */
  durationRange: [number, number] | null;
  /** 推荐帧率 */
  fps: number;
  /** 允许的宽高比误差（相对，0.02 = 2%） */
  aspectTolerance?: number;
  /** 是否必须带音轨（多数平台可不带，仅提示） */
  audioRequired?: boolean;
}

export const VIDEO_SPECS: VideoSpec[] = [
  {
    id: "douyin",
    name: "抖音",
    aspect: "9:16",
    targetWidth: 1080,
    targetHeight: 1920,
    durationRange: [3, 900], // 15s~15min 都可，3s 以下几乎没有推荐量
    fps: 30,
    aspectTolerance: 0.02,
  },
  {
    id: "xhs",
    name: "小红书",
    aspect: "9:16",
    targetWidth: 1080,
    targetHeight: 1920,
    durationRange: [5, 600],
    fps: 30,
  },
  {
    id: "bilibili",
    name: "B站",
    aspect: "16:9",
    targetWidth: 1920,
    targetHeight: 1080,
    durationRange: null,
    fps: 30,
  },
];

export function getSpec(id: string): VideoSpec | undefined {
  return VIDEO_SPECS.find((s) => s.id === id);
}

/** 常见分辨率反推长宽比名 */
export function ratioName(w: number, h: number): string {
  const r = w / h;
  const table: Array<[number, string]> = [
    [9 / 16, "9:16 竖屏"],
    [16 / 9, "16:9 横屏"],
    [1, "1:1 方形"],
    [4 / 3, "4:3"],
    [3 / 4, "3:4"],
    [21 / 9, "21:9 超宽"],
  ];
  for (const [v, n] of table) if (Math.abs(r - v) < 0.015) return n;
  return `${r.toFixed(2)}:1`;
}

/** 判断视频方向 */
export function orientation(w: number, h: number): "portrait" | "landscape" | "square" {
  if (w === h) return "square";
  return w < h ? "portrait" : "landscape";
}

export interface Issue {
  level: "error" | "warn" | "info";
  code: string;
  message: string;
  /** 怎么修（给用户看，也给适配器用） */
  fix?: string;
}

/** 按平台规格体检一条视频 → 问题清单 */
export function inspectAgainstSpec(v: VideoInfo, spec: VideoSpec): Issue[] {
  const issues: Issue[] = [];
  const tol = spec.aspectTolerance ?? 0.02;

  // 1) 方向 / 长宽比
  const want = spec.aspect === "9:16" ? 9 / 16 : spec.aspect === "16:9" ? 16 / 9 : null;
  if (want !== null) {
    const actual = v.width / v.height;
    if (Math.abs(actual - want) > tol) {
      const dir = orientation(v.width, v.height);
      issues.push({
        level: "error",
        code: "aspect",
        message: `长宽比 ${v.width}×${v.height}（${ratioName(v.width, v.height)}）不符合 ${spec.name} ${spec.aspect} 推荐，当前是${dir === "portrait" ? "竖屏" : dir === "landscape" ? "横屏" : "方形"}`,
        fix: spec.aspect === "9:16"
          ? "转成 9:16 竖屏（会裁切/加边，可指定 --pad 加黑边或 --crop 居中裁切）"
          : "转成 16:9 横屏（同理裁切或加边）",
      });
    }
  }

  // 2) 分辨率（短边不足 → 平台压缩后模糊）
  if (spec.targetWidth && spec.targetHeight) {
    const shortSide = Math.min(v.width, v.height);
    const targetShort = Math.min(spec.targetWidth, spec.targetHeight);
    if (shortSide < targetShort * 0.9) {
      issues.push({
        level: "warn",
        code: "resolution",
        message: `分辨率 ${v.width}×${v.height} 低于 ${spec.name} 推荐 ${spec.targetWidth}×${spec.targetHeight}（短边 ${shortSide} < ${targetShort}）`,
        fix: `放大到 ${spec.targetWidth}×${spec.targetHeight}，或直接用原素材重导出`,
      });
    }
  }

  // 3) 时长
  if (spec.durationRange) {
    const [min, max] = spec.durationRange;
    if (v.duration < min) {
      issues.push({
        level: "error",
        code: "duration-short",
        message: `时长 ${v.duration.toFixed(1)}s 短于 ${spec.name} 建议下限 ${min}s（过短不利推荐）`,
        fix: "剪辑加长到至少 " + min + "s",
      });
    } else if (v.duration > max) {
      issues.push({
        level: "error",
        code: "duration-long",
        message: `时长 ${v.duration.toFixed(1)}s 超过 ${spec.name} 上限 ${max}s`,
        fix: `剪辑压到 ${max}s 以内`,
      });
    }
  }

  // 4) 帧率
  if (v.fps > 0 && Math.abs(v.fps - spec.fps) > 0.01) {
    issues.push({
      level: "warn",
      code: "fps",
      message: `帧率 ${Math.round(v.fps * 100) / 100} fps，平台推荐 ${spec.fps} fps（差异可能引起转码掉帧）`,
      fix: `转码为 ${spec.fps} fps`,
    });
  }

  // 5) 音频
  if (!v.hasAudio) {
    issues.push({
      level: spec.audioRequired ? "error" : "warn",
      code: "no-audio",
      message: spec.audioRequired ? `${spec.name} 要求有音轨，当前没有音频` : "没有音轨（静音视频，平台常可接受，但会影响推荐）",
      fix: "加背景音乐/配音",
    });
  }

  // 6) 文件过大（码率过高）—— 抖音 4GB 上限的粗筛
  const bitMbps = v.bitrate / 1_000_000;
  if (bitMbps > 50) {
    issues.push({
      level: "warn",
      code: "bitrate",
      message: `码率 ${bitMbps.toFixed(1)} Mbps 偏高（上传慢、易被二压）`,
      fix: "用 H.264 压到 8~15 Mbps",
    });
  }

  // 7) 编码兼容性
  if (!/^(h264|hevc|vp9|av1)$/i.test(v.videoCodec)) {
    issues.push({
      level: "warn",
      code: "codec",
      message: `视频编码 ${v.videoCodec} 平台兼容性差`,
      fix: "转成 H.264（libx264）",
    });
  }

  return issues;
}
