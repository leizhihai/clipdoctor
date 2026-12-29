import type { VideoInfo } from "./probe.js";
import type { VideoSpec, Issue } from "./specs.js";
import { ratioName, orientation } from "./specs.js";

export interface FileReport {
  video: VideoInfo;
  /** 各平台体检结果 */
  bySpec: Array<{ spec: VideoSpec; issues: Issue[]; ok: boolean }>;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb > 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

function fmtDur(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return m > 0 ? `${m}分${s}秒` : `${sec.toFixed(1)}秒`;
}

/** 单页 HTML 体检报告 */
export function renderReport(reports: FileReport[], specNames: string[]): string {
  const generated = new Date().toLocaleString("zh-CN");
  let totalErr = 0;
  let totalWarn = 0;
  for (const r of reports)
    for (const b of r.bySpec)
      for (const i of b.issues) {
        if (i.level === "error") totalErr++;
        if (i.level === "warn") totalWarn++;
      }

  const cards = reports
    .map((r) => {
      const v = r.video;
      const plat = r.bySpec
        .map((b) => {
          const badge = b.ok
            ? `<span class="ok">✓ 通过</span>`
            : `<span class="bad">${b.issues.filter((i) => i.level === "error").length} 错 ${b.issues.filter((i) => i.level === "warn").length} 警</span>`;
          const items = b.issues.length
            ? `<ul class="issues">${b.issues
                .map(
                  (i) =>
                    `<li class="${i.level}">${i.level === "error" ? "✖" : "▲"} ${esc(i.message)}${i.fix ? `<br><span class="fix">→ ${esc(i.fix)}</span>` : ""}</li>`,
                )
                .join("")}</ul>`
            : "";
          return `<div class="plat"><div class="plat-h"><b>${esc(b.spec.name)}</b>${badge}</div>${items}</div>`;
        })
        .join("");

      return `<section class="card">
  <header><h2 title="${esc(v.file)}">${esc(v.file.split(/[\\/]/).pop() ?? v.file)}</h2></header>
  <div class="meta">
    <span>${v.width}×${v.height} · ${ratioName(v.width, v.height)} · ${orientation(v.width, v.height) === "portrait" ? "竖屏" : orientation(v.width, v.height) === "landscape" ? "横屏" : "方形"}</span>
    <span>${fmtDur(v.duration)}</span>
    <span>${Math.round(v.fps * 100) / 100} fps</span>
    <span>${fmtSize(v.sizeBytes)}</span>
    <span>${v.videoCodec}${v.hasAudio ? ` + ${v.audioCodec}` : " · 无音轨"}</span>
    <span>${v.rotation ? `旋转 ${v.rotation}°` : ""}</span>
  </div>
  <div class="plats">${plat}</div>
</section>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>clipdoctor 视频体检报告</title>
<style>
  * { box-sizing:border-box; }
  body { margin:0; font:15px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif; color:#111827; background:#f8fafc; }
  .wrap { max-width:1080px; margin:0 auto; padding:28px 18px 60px; }
  h1 { font-size:21px; margin:0 0 4px; }
  .sub { color:#6b7280; font-size:13px; margin-bottom:18px; }
  .sum { display:flex; gap:12px; flex-wrap:wrap; margin-bottom:20px; }
  .box { background:#fff; border:1px solid #e5e7eb; border-radius:10px; padding:12px 18px; min-width:110px; }
  .box b { display:block; font-size:24px; }
  .box.err b { color:#dc2626; } .box.warn b { color:#d97706; }
  .card { background:#fff; border:1px solid #e5e7eb; border-radius:12px; padding:16px 18px; margin-bottom:14px; }
  .card h2 { font-size:16px; margin:0 0 6px; }
  .meta { display:flex; flex-wrap:wrap; gap:6px 16px; color:#4b5563; font-size:13px; margin-bottom:10px; }
  .plats { display:grid; grid-template-columns:repeat(auto-fit,minmax(260px,1fr)); gap:10px; }
  .plat { border:1px solid #e5e7eb; border-radius:9px; padding:9px 12px; }
  .plat-h { display:flex; justify-content:space-between; align-items:center; margin-bottom:4px; }
  .ok { color:#047857; background:#d1fae5; font-size:12px; padding:2px 8px; border-radius:999px; }
  .bad { color:#991b1b; background:#fee2e2; font-size:12px; padding:2px 8px; border-radius:999px; }
  ul.issues { margin:4px 0 0; padding-left:0; list-style:none; font-size:12.5px; }
  ul.issues li { margin-bottom:5px; }
  ul.issues li.error { color:#b91c1c; }
  ul.issues li.warn { color:#92400e; }
  .fix { color:#0369a1; }
  footer { color:#9ca3af; font-size:12px; margin-top:20px; }
</style>
</head>
<body>
<div class="wrap">
  <h1>🩺 clipdoctor 视频体检报告</h1>
  <div class="sub">生成于 ${generated} · 受检 ${reports.length} 个视频 · 平台规格：${esc(specNames.join(" / "))}</div>
  <div class="sum">
    <div class="box"><b>${reports.length}</b>个视频</div>
    <div class="box err"><b>${totalErr}</b>错误</div>
    <div class="box warn"><b>${totalWarn}</b>警告</div>
  </div>
  ${cards}
  <footer>clipdoctor · 规格数据见 src/specs.ts · 体检依据各平台公开投稿规范整理，以平台最新规则为准</footer>
</div>
</body>
</html>`;
}
