import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** ffprobe 找不到时给用户的可执行提示 */
export const FFMPEG_HINT =
  "未找到 ffprobe。请安装 ffmpeg（https://ffmpeg.org/download.html）并确保 ffprobe 在 PATH 中；或设置环境变量 CLIPDOCTOR_FFPROBE 指向 ffprobe 可执行文件。";

export function ffprobeBin(): string {
  return process.env.CLIPDOCTOR_FFPROBE || (process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
}
export function ffmpegBin(): string {
  return process.env.CLIPDOCTOR_FFMPEG || (process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
}

/** 视频元数据（从 ffprobe 解析出的紧凑结构） */
export interface VideoInfo {
  file: string;
  /** 宽 × 高（已按 rotation 校正为“肉眼看到的方向”） */
  width: number;
  height: number;
  /** 旋转元数据（手机竖拍常见 90/270） */
  rotation: number;
  /** 帧率（浮点，30/25/29.97…） */
  fps: number;
  /** 时长（秒） */
  duration: number;
  /** 容器总码率（bps） */
  bitrate: number;
  /** 文件字节数 */
  sizeBytes: number;
  videoCodec: string;
  audioCodec: string | null;
  /** 是否有音轨 */
  hasAudio: boolean;
  /** 原始 ffprobe 的宽高（未旋转） */
  rawWidth: number;
  rawHeight: number;
  pixFmt: string | null;
}

interface FfprobeJson {
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    pix_fmt?: string;
    duration?: string;
    tags?: Record<string, string>;
    side_data_list?: Array<{ rotation?: number }>;
  }>;
  format?: { duration?: string; size?: string; bit_rate?: string };
}

function parseFps(s: string | undefined): number {
  if (!s) return 0;
  const [a, b] = s.split("/").map(Number);
  if (b && isFinite(a / b) && a > 0) return a / b;
  const n = Number(s);
  return isFinite(n) ? n : 0;
}

/** 运行 ffprobe 拿 JSON 并转成 VideoInfo */
export async function probeVideo(file: string): Promise<VideoInfo> {
  const args = [
    "-v", "error",
    "-print_format", "json",
    "-show_format",
    "-show_streams",
    file,
  ];
  let stdout: string;
  try {
    const r = await execFileAsync(ffprobeBin(), args, { maxBuffer: 32 * 1024 * 1024 });
    stdout = r.stdout;
  } catch (e) {
    const msg = (e as Error).message || "";
    if (/ENOENT|not found|找不到/i.test(msg)) throw new Error(FFMPEG_HINT);
    throw new Error(`ffprobe 失败: ${msg.slice(0, 200)}`);
  }

  let data: FfprobeJson;
  try {
    data = JSON.parse(stdout);
  } catch {
    throw new Error("ffprobe 输出不是合法 JSON");
  }

  const streams = data.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video");
  if (!v) throw new Error("文件里没有视频流（可能不是视频，或只有音频）");
  const a = streams.find((s) => s.codec_type === "audio");

  const rawWidth = v.width ?? 0;
  const rawHeight = v.height ?? 0;
  // 旋转：新 ffprobe 放 side_data_list.rotation，老版本在 tags.rotate
  let rotation = 0;
  for (const sd of v.side_data_list ?? []) {
    if (typeof sd.rotation === "number") rotation = sd.rotation;
  }
  if (!rotation && v.tags?.rotate) rotation = Number(v.tags.rotate) || 0;
  rotation = ((rotation % 360) + 360) % 360;

  // 肉眼方向：90/270 旋转时宽高互换
  const swapped = rotation === 90 || rotation === 270;
  const width = swapped ? rawHeight : rawWidth;
  const height = swapped ? rawWidth : rawHeight;

  const duration = Number(data.format?.duration ?? v.duration ?? 0) || 0;
  const sizeBytes = Number(data.format?.size ?? 0) || 0;
  const bitrate = Number(data.format?.bit_rate ?? 0) || 0;

  return {
    file,
    width,
    height,
    rotation,
    fps: parseFps(v.avg_frame_rate || v.r_frame_rate),
    duration,
    bitrate,
    sizeBytes,
    videoCodec: v.codec_name ?? "unknown",
    audioCodec: a?.codec_name ?? null,
    hasAudio: Boolean(a),
    rawWidth,
    rawHeight,
    pixFmt: v.pix_fmt ?? null,
  };
}

/** 把 ffprobe 的 JSON 直接喂进来（测试用，避免真跑二进制） */
export function videoInfoFromProbeJson(file: string, json: FfprobeJson): VideoInfo {
  const streams = json.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video");
  if (!v) throw new Error("文件里没有视频流");
  const a = streams.find((s) => s.codec_type === "audio");
  const rawWidth = v.width ?? 0;
  const rawHeight = v.height ?? 0;
  let rotation = 0;
  for (const sd of v.side_data_list ?? []) if (typeof sd.rotation === "number") rotation = sd.rotation;
  if (!rotation && v.tags?.rotate) rotation = Number(v.tags.rotate) || 0;
  rotation = ((rotation % 360) + 360) % 360;
  const swapped = rotation === 90 || rotation === 270;
  return {
    file,
    width: swapped ? rawHeight : rawWidth,
    height: swapped ? rawWidth : rawHeight,
    rotation,
    fps: parseFps(v.avg_frame_rate || v.r_frame_rate),
    duration: Number(json.format?.duration ?? v.duration ?? 0) || 0,
    bitrate: Number(json.format?.bit_rate ?? 0) || 0,
    sizeBytes: Number(json.format?.size ?? 0) || 0,
    videoCodec: v.codec_name ?? "unknown",
    audioCodec: a?.codec_name ?? null,
    hasAudio: Boolean(a),
    rawWidth,
    rawHeight,
    pixFmt: v.pix_fmt ?? null,
  };
}
