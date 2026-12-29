#!/usr/bin/env node
/**
 * clipdoctor —— 视频素材体检 + 一键适配
 *
 *   clipdoctor <文件或目录>                按全部平台规格体检
 *   clipdoctor <文件> -p douyin           只按抖音规格体检
 *   clipdoctor <文件> --fix -p douyin     一键转成抖音规格（-o 指定输出）
 *   clipdoctor <文件> --fix --dry         只打印 ffmpeg 命令
 *   clipdoctor <目录> -o report.html      输出 HTML 体检报告
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { probeVideo } from "./probe.js";
import { VIDEO_SPECS, getSpec, inspectAgainstSpec, ratioName, orientation } from "./specs.js";
import { adaptVideo } from "./fix.js";
import { renderReport, type FileReport } from "./report.js";

const VIDEO_EXT = /\.(mp4|mov|mkv|avi|flv|webm|m4v|ts|wmv)$/i;

const HELP = `clipdoctor — 视频素材体检 + 一键适配平台规格

用法:
  clipdoctor <文件或目录>            体检（对全部平台：抖音/小红书/B站）
  -p, --platform douyin,xhs          只体检指定平台
  --fix                              一键适配（需要 -p 指定单个平台）
  --fit crop|pad                     适配方式：居中裁切(默认) / 加黑边
  -o, --out <文件/目录>              输出文件（--fix 时）或 HTML 报告（体检时 .html）
  --dry                              --fix 时只打印 ffmpeg 命令不执行
  --json                             机器可读输出

退出码: 0=全部通过  1=有 error 级问题  2=用法/读取错误`;

interface Args {
  target?: string;
  platforms?: string[];
  fix: boolean;
  fit: "crop" | "pad";
  out?: string;
  dry: boolean;
  json: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { fix: false, fit: "crop", dry: false, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "-p" || x === "--platform") a.platforms = argv[++i]?.split(",").map((s) => s.trim());
    else if (x === "--fix") a.fix = true;
    else if (x === "--fit") a.fit = (argv[++i] as "crop" | "pad") ?? "crop";
    else if (x === "-o" || x === "--out") a.out = argv[++i];
    else if (x === "--dry") a.dry = true;
    else if (x === "--json") a.json = true;
    else if (x === "-h" || x === "--help") a.help = true;
    else if (x.startsWith("--")) { console.error(`未知参数: ${x}`); process.exit(2); }
    else if (!a.target) a.target = x;
  }
  return a;
}

function collectVideos(target: string): string[] {
  const st = fs.statSync(target);
  if (st.isFile()) return [target];
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (VIDEO_EXT.test(e.name)) out.push(full);
    }
  };
  walk(target, 0);
  return out;
}

const C = (code: string, s: string) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.target) {
    console.log(HELP);
    process.exit(args.help ? 0 : 2);
  }

  let files: string[];
  try {
    files = collectVideos(args.target);
  } catch (e) {
    console.error(`读取失败: ${(e as Error).message}`);
    process.exit(2);
  }
  if (files.length === 0) {
    console.error("没有找到视频文件（支持 mp4/mov/mkv/avi/flv/webm/m4v/ts/wmv）");
    process.exit(2);
  }

  let specs = VIDEO_SPECS;
  if (args.platforms?.length) {
    specs = [];
    for (const id of args.platforms) {
      const s = getSpec(id);
      if (!s) {
        console.error(`未知平台: ${id}（可选 ${VIDEO_SPECS.map((x) => x.id).join("/")}）`);
        process.exit(2);
      }
      specs.push(s);
    }
  }
  if (args.fix && specs.length > 1) {
    console.error("--fix 需要 -p 指定一个平台（例如 -p douyin）");
    process.exit(2);
  }

  const reports: FileReport[] = [];
  let anyError = false;
  let anyWarn = false;

  for (const file of files) {
    let v;
    try {
      v = await probeVideo(file);
    } catch (e) {
      console.error(`✖ ${file}: ${(e as Error).message}`);
      anyError = true;
      continue;
    }
    const bySpec = specs.map((spec) => {
      const issues = inspectAgainstSpec(v, spec);
      const ok = !issues.some((i) => i.level === "error");
      if (issues.some((i) => i.level === "error")) anyError = true;
      if (issues.some((i) => i.level === "warn")) anyWarn = true;
      return { spec, issues, ok };
    });
    reports.push({ video: v, bySpec });

    if (!args.json) {
      console.log(`\n${C("1", path.basename(file))}  ${v.width}×${v.height} · ${ratioName(v.width, v.height)} · ${v.duration.toFixed(1)}s · ${Math.round(v.fps)}fps · ${(v.sizeBytes / 1048576).toFixed(1)}MB`);
      for (const b of bySpec) {
        const badge = b.ok ? C("32", "✓ 通过") : C("31", "✖ 未通过");
        console.log(`  ${b.spec.name}  ${badge}`);
        for (const i of b.issues) {
          const tag = i.level === "error" ? C("31", "  错误") : C("33", "  警告");
          console.log(`${tag} ${i.message}`);
          if (i.fix) console.log(`${C("36", "       → ")}${i.fix}`);
        }
      }
    }

    // --fix：对第一个平台（约束为单个）执行适配
    if (args.fix && specs.length === 1) {
      const spec = specs[0];
      const out = args.out ? (args.out.endsWith(".mp4") ? args.out : path.join(args.out, `${path.basename(file, path.extname(file))}-${spec.id}.mp4`)) : undefined;
      try {
        const r = await adaptVideo(v, spec, { fit: args.fit, out, dryRun: args.dry });
        if (!args.json) {
          console.log(`\n  ${r.executed ? C("32", "✓ 已适配") : C("36", "dry-run 命令")}: ${r.command}`);
          if (r.executed) console.log(`    输出: ${r.out}`);
        }
        if (r.executed) {
          // 适配后对输出文件重新体检：之前的 error 不该再决定退出码
          try {
            const nv = await probeVideo(r.out);
            const issues = inspectAgainstSpec(nv, spec);
            const ok = !issues.some((i) => i.level === "error");
            // 用适配后结果覆盖该文件的体检结论
            reports[reports.length - 1] = { video: nv, bySpec: [{ spec, issues, ok }] };
            anyError = reports.some((rep) => rep.bySpec.some((b) => !b.ok));
            anyWarn = reports.some((rep) => rep.bySpec.some((b) => b.issues.some((i) => i.level === "warn")));
            if (!args.json) {
              console.log(`  ${C("1", "适配后复检")}  ${nv.width}×${nv.height} · ${Math.round(nv.fps)}fps · ${(nv.sizeBytes / 1048576).toFixed(1)}MB  ${ok ? C("32", "✓ 通过") : C("31", "✖ 仍有错误")}`);
              for (const i of issues.filter((x) => x.level === "error")) console.log(`    ${C("31", "错误")} ${i.message}`);
            }
          } catch (e) {
            console.error(`  ✖ 适配后复检失败: ${(e as Error).message}`);
            anyError = true;
          }
        }
      } catch (e) {
        console.error(`  ✖ 适配失败: ${(e as Error).message}`);
        anyError = true;
      }
    }
  }

  const reportOut = args.out && args.out.toLowerCase().endsWith(".html") && !args.fix ? args.out : undefined;
  if (args.json) {
    console.log(JSON.stringify(reports, null, 2));
  } else if (reportOut) {
    const html = renderReport(reports, specs.map((s) => s.name));
    fs.mkdirSync(path.dirname(path.resolve(reportOut)), { recursive: true });
    fs.writeFileSync(reportOut, html, "utf8");
    console.log(`\n体检报告已写入: ${reportOut}`);
  }

  if (!args.json) {
    console.log(anyError ? C("31", "\n✖ 存在错误级问题，需处理后发布") : anyWarn ? C("33", "\n▲ 有警告（通常可发，建议优化）") : C("32", "\n✓ 全部符合所选平台规格"));
  }
  process.exit(anyError ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
