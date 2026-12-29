import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as path from "node:path";
import type { VideoInfo } from "./probe.js";
import { ffmpegBin } from "./probe.js";
import type { VideoSpec } from "./specs.js";

const execFileAsync = promisify(execFile);

/** 适配策略：crop = 居中裁切填满目标比例；pad = 加黑边保留全画面 */
export type FitMode = "crop" | "pad";

export interface AdaptOptions {
  fit: FitMode;
  /** 目标分辨率覆盖（默认取 spec 的 target） */
  width?: number;
  height?: number;
  /** 是否强制转 H.264 + AAC */
  codec?: "h264" | "copy";
  /** 输出文件（默认 原名-{platform}.mp4） */
  out?: string;
  /** 只打印命令不执行 */
  dryRun?: boolean;
}

/** 根据目标宽高比生成 ffmpeg 滤镜（crop 或 pad） */
export function buildFilter(src: VideoInfo, w: number, h: number, fit: FitMode): string {
  // 先按目标比例缩放，再裁切/补边。使用 force_original_aspect_ratio 保证不拉伸。
  if (fit === "crop") {
    // 放大到覆盖目标尺寸，然后居中裁切
    return `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;
  }
  // pad：缩放到能完整放进目标，再居中补黑边
  return `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`;
}

/** 生成 ffmpeg 参数数组（不执行）—— 这是适配计划的核心，可单测 */
export function buildAdaptArgs(src: VideoInfo, spec: VideoSpec, opts: AdaptOptions): string[] {
  const w = opts.width ?? spec.targetWidth ?? src.width;
  const h = opts.height ?? spec.targetHeight ?? src.height;
  const out = opts.out ?? defaultOutPath(src.file, spec.id);
  const useCopy = (opts.codec ?? "h264") === "copy";

  const args: string[] = ["-y", "-i", src.file];

  if (useCopy) {
    // 只改容器/旋转，不动编码（后台硬件解码兼容性最好时用）
    args.push("-c", "copy");
  } else {
    args.push(
      "-vf", buildFilter(src, w, h, opts.fit),
      "-c:v", "libx264",
      "-preset", "medium",
      "-crf", "20",
      // yuv420p + faststart：全平台兼容 + 边下边播
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
    );
    if (src.hasAudio) args.push("-c:a", "aac", "-b:a", "128k");
    else args.push("-an");
    // 帧率对齐（源不是目标帧率时重采样）
    if (src.fps > 0 && Math.abs(src.fps - spec.fps) > 0.01) {
      args.push("-r", String(spec.fps));
    }
  }

  args.push("-t", String(Math.min(src.duration, spec.durationRange ? spec.durationRange[1] : src.duration)));
  args.push(out);
  return args;
}

export function defaultOutPath(file: string, platformId: string): string {
  const dir = path.dirname(file);
  const base = path.basename(file, path.extname(file));
  return path.join(dir, `${base}-${platformId}.mp4`);
}

/** 执行 ffmpeg 适配（dryRun 时只返回命令） */
export async function adaptVideo(
  src: VideoInfo,
  spec: VideoSpec,
  opts: AdaptOptions,
): Promise<{ out: string; command: string; executed: boolean }> {
  const args = buildAdaptArgs(src, spec, opts);
  const out = args[args.length - 1];
  const command = `${ffmpegBin()} ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ")}`;
  if (opts.dryRun) return { out, command, executed: false };

  try {
    await execFileAsync(ffmpegBin(), args, { maxBuffer: 32 * 1024 * 1024 });
  } catch (e) {
    const msg = (e as Error).message || "";
    if (/ENOENT|not found|找不到/i.test(msg)) {
      throw new Error("未找到 ffmpeg。请安装 ffmpeg 并加入 PATH，或设置 CLIPDOCTOR_FFMPEG。");
    }
    throw new Error(`ffmpeg 转码失败: ${msg.slice(0, 300)}`);
  }
  return { out, command, executed: true };
}
