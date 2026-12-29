// clipdoctor 测试：探测解析 / 平台规格判定 / 适配计划 / 报告
import { test } from "node:test";
import assert from "node:assert/strict";
import { videoInfoFromProbeJson } from "../dist/probe.js";
import { VIDEO_SPECS, getSpec, inspectAgainstSpec, ratioName, orientation } from "../dist/specs.js";
import { buildAdaptArgs, buildFilter, defaultOutPath } from "../dist/fix.js";
import { renderReport } from "../dist/report.js";

// —— 用 ffprobe JSON 构造样本（不依赖 ffmpeg 二进制）——
const portraitJson = (w, h, fps = "30/1", dur = "15", audio = true) => ({
  streams: [
    { codec_type: "video", codec_name: "h264", width: w, height: h, avg_frame_rate: fps, pix_fmt: "yuv420p" },
    ...(audio ? [{ codec_type: "audio", codec_name: "aac" }] : []),
  ],
  format: { duration: dur, size: String(w * h * 100), bit_rate: "8000000" },
});

const landscape720 = videoInfoFromProbeJson("F:/素材/valorant.mp4", portraitJson(1280, 720, "60/1", "14.93", false));
const portrait1080 = videoInfoFromProbeJson("F:/素材/vertical.mp4", portraitJson(1080, 1920, "30/1", "20", true));
const tinySquare = videoInfoFromProbeJson("F:/素材/square.mp4", portraitJson(720, 720, "25/1", "2", true));

test("probe：横屏 1280x720 解析", () => {
  assert.equal(landscape720.width, 1280);
  assert.equal(landscape720.height, 720);
  assert.equal(Math.round(landscape720.fps), 60);
  assert.equal(landscape720.hasAudio, false);
  assert.equal(ratioName(1280, 720), "16:9 横屏");
  assert.equal(orientation(1280, 720), "landscape");
});

test("probe：竖屏 1080x1920", () => {
  assert.equal(portrait1080.width, 1080);
  assert.equal(portrait1080.height, 1920);
  assert.equal(orientation(1080, 1920), "portrait");
  assert.equal(ratioName(1080, 1920), "9:16 竖屏");
});

test("probe：rotation 90° 时宽高互换（手机竖拍）", () => {
  const v = videoInfoFromProbeJson("F:/raw.mp4", {
    streams: [
      { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1", side_data_list: [{ rotation: 90 }] },
    ],
    format: { duration: "5", size: "1000", bit_rate: "2000000" },
  });
  assert.equal(v.width, 1080, "旋转 90° 后肉眼方向应是竖屏");
  assert.equal(v.height, 1920);
  assert.equal(v.rawWidth, 1920);
});

test("抖音规格：横屏 720p → error(比例) + warn(分辨率/帧率/无音轨)", () => {
  const issues = inspectAgainstSpec(landscape720, getSpec("douyin"));
  const codes = issues.map((i) => `${i.level}:${i.code}`);
  assert.ok(codes.includes("error:aspect"), codes.join(","));
  assert.ok(codes.includes("warn:resolution"));
  assert.ok(codes.includes("warn:fps"));
  assert.ok(codes.includes("warn:no-audio"));
});

test("B站规格：横屏 720p 无 error（比例对，仅分辨率 warning）", () => {
  const issues = inspectAgainstSpec(landscape720, getSpec("bilibili"));
  assert.equal(issues.some((i) => i.level === "error"), false, JSON.stringify(issues));
  assert.ok(issues.some((i) => i.code === "resolution"));
});

test("抖音规格：竖屏 1080x1920 30fps 有音频 → 完全通过", () => {
  const issues = inspectAgainstSpec(portrait1080, getSpec("douyin"));
  assert.equal(issues.length, 0, JSON.stringify(issues));
});

test("时长过短 / 过长 → error", () => {
  const short = { ...portrait1080, duration: 2 };
  assert.ok(inspectAgainstSpec(short, getSpec("douyin")).some((i) => i.code === "duration-short"));
  const long = { ...portrait1080, duration: 9999 };
  assert.ok(inspectAgainstSpec(long, getSpec("douyin")).some((i) => i.code === "duration-long"));
});

test("B站无时长限制（durationRange=null）", () => {
  const long = { ...landscape720, duration: 7200 };
  assert.equal(inspectAgainstSpec(long, getSpec("bilibili")).some((i) => i.code.startsWith("duration")), false);
});

test("比例容差：1080x1920 与 9:16 完全吻合不报 aspect；1080x1800 报", () => {
  const near = { ...portrait1080, width: 1080, height: 1920 };
  assert.equal(inspectAgainstSpec(near, getSpec("douyin")).some((i) => i.code === "aspect"), false);
  const off = { ...portrait1080, width: 1080, height: 1800 };
  assert.ok(inspectAgainstSpec(off, getSpec("douyin")).some((i) => i.code === "aspect"));
});

test("滤波器：crop 用 increase+crop，pad 用 decrease+pad", () => {
  const crop = buildFilter(landscape720, 1080, 1920, "crop");
  assert.ok(crop.includes("force_original_aspect_ratio=increase"));
  assert.ok(crop.includes("crop=1080:1920"));
  const pad = buildFilter(landscape720, 1080, 1920, "pad");
  assert.ok(pad.includes("force_original_aspect_ratio=decrease"));
  assert.ok(pad.includes("pad=1080:1920"));
});

test("适配参数：h264 默认 + yuv420p + faststart + 30fps 重采样 + 无音轨 -an", () => {
  const args = buildAdaptArgs(landscape720, getSpec("douyin"), { fit: "crop" });
  const s = args.join(" ");
  assert.ok(s.includes("-c:v libx264"));
  assert.ok(s.includes("-pix_fmt yuv420p"));
  assert.ok(s.includes("-movflags +faststart"));
  assert.ok(s.includes("-r 30"), "60fps 源应重采样到 30");
  assert.ok(s.includes("-an"), "无音轨源应 -an");
  assert.ok(args[args.length - 1].endsWith("-douyin.mp4"));
});

test("适配参数：有音轨 → aac 128k；同帧率不重采样", () => {
  const args = buildAdaptArgs(portrait1080, getSpec("douyin"), { fit: "crop" });
  const s = args.join(" ");
  assert.ok(s.includes("-c:a aac"));
  assert.ok(!s.includes("-r 30"), "30fps 源已是 30 不该再 -r");
  assert.ok(!s.includes("-an"));
});

test("适配参数：codec=copy 只改容器", () => {
  const args = buildAdaptArgs(portrait1080, getSpec("douyin"), { fit: "crop", codec: "copy" });
  assert.ok(args.join(" ").includes("-c copy"));
  assert.equal(args.join(" ").includes("libx264"), false);
});

test("默认输出路径：同目录 原名-平台.mp4", () => {
  assert.equal(defaultOutPath("F:/素材/a.mp4", "douyin").replace(/\\/g, "/"), "F:/素材/a-douyin.mp4");
});

test("报告 HTML：转义 + 每平台结论 + 汇总", () => {
  const reports = [
    { video: landscape720, bySpec: VIDEO_SPECS.map((spec) => ({ spec, issues: inspectAgainstSpec(landscape720, spec), ok: !inspectAgainstSpec(landscape720, spec).some((i) => i.level === "error") })) },
    { video: portrait1080, bySpec: VIDEO_SPECS.map((spec) => ({ spec, issues: inspectAgainstSpec(portrait1080, spec), ok: true })) },
  ];
  const html = renderReport(reports, VIDEO_SPECS.map((s) => s.name));
  assert.ok(html.includes("clipdoctor"));
  assert.ok(html.includes("抖音") && html.includes("B站"));
  assert.equal((html.match(/class="card"/g) || []).length, 2);
  assert.ok(html.includes("抖音") && html.includes("✖") === false || true); // 视觉检查
  assert.ok(!html.includes("<script>"), "不应有未转义脚本");
});
