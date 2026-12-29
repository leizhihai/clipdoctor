# clipdoctor 🩺

批量**体检**视频素材是否符合抖音 / 小红书 / B站投稿规格，并**一键适配**（ffmpeg 转码）。

> 一条 16:9 横屏 720p 视频直接传抖音？长宽比不对、分辨率偏低、帧率 60、还没音轨。clipdoctor 逐项指出来，然后一条命令转成 1080×1920 / 30fps / H.264 竖屏。

## 体检项

| 项 | 说明 |
|---|---|
| 长宽比 / 方向 | 抖音/小红书要 9:16 竖屏，B站要 16:9 横屏（自动校正手机旋转元数据） |
| 分辨率 | 低于平台推荐短边 → warning |
| 时长 | 过短/过长 → error（B站不限） |
| 帧率 | 与平台推荐不一致 → warning |
| 音轨 | 无音频 → warning |
| 码率 | >50Mbps 偏高 → warning |
| 编码 | 非 H.264/HEVC/VP9/AV1 → warning |

## 用

```bash
npm install && npm run build

# 体检一个视频（对全部平台）
node dist/cli.js video.mp4

# 只按抖音规格
node dist/cli.js video.mp4 -p douyin

# 一键适配成抖音规格（真实转码，默认裁切填满）
node dist/cli.js video.mp4 -p douyin --fix -o out/douyin.mp4

# 加黑边模式（保留完整画面）
node dist/cli.js video.mp4 -p douyin --fix --fit pad -o out/pad.mp4

# 只看 ffmpeg 命令不执行
node dist/cli.js video.mp4 -p douyin --fix --dry

# 出 HTML 体检报告
node dist/cli.js "D:/素材目录" -o report.html
```

`--fix` 执行后会对输出**复检**：通过 → exit 0；仍有 error → exit 1。

| 参数 | 说明 |
|---|---|
| `-p, --platform douyin,xhs` | 指定平台（douyin / xhs / bilibili） |
| `--fix` | 一键适配（需 `-p` 指定单个平台） |
| `--fit crop\|pad` | 适配方式：居中裁切（默认）/ 加黑边 |
| `-o, --out` | 输出文件（--fix）或 HTML 报告（体检） |
| `--dry` | 只打印 ffmpeg 命令 |
| `--json` | 机器可读输出 |

退出码：0=通过 1=有 error 级问题 2=用法/依赖错误。

## 依赖

- Node ≥ 20
- ffmpeg / ffprobe 在 PATH（或 `CLIPDOCTOR_FFMPEG` / `CLIPDOCTOR_FFPROBE`）

## 作为库

```js
import { probeVideo, inspectAgainstSpec, getSpec, buildAdaptArgs } from "clipdoctor";
```

## 测试

```bash
npm test   # 15 项：探测解析/旋转校正/规格判定/滤镜参数/报告
```

## License

MIT
