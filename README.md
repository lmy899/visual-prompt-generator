# 视觉提示词生成

![视觉提示词生成](docs/banner.svg)

对话式生成图片 / 视频提示词的本地工具。你负责想象，我负责把想象写成提示词。

核心框架（八字框架）：

- 图片：时间 + 主体 + 场景 + 风格
- 视频：主体 + 动作 + 效果 + 节奏
- 文生视频 = 图片提示词 + 视频提示词，视频默认「不要生成音乐」，缺失要素自动补齐、按用途裁剪

## 功能

- 对话生成图片 / 视频提示词，中英双版 + 负面词双版，复制菜单可分开复制完整 / 负面并选中英
- 反推：传单张图片或含现成提示词的文档，反推出规范提示词，推测细节会标注
- 附件：加号直接添加图片（最多4张）或 txt/md/csv/json 文档（最多2份），可粘贴
- 收藏：搜索、图片/视频筛选、批量导出 Markdown、展开全文弹窗、接着改、备注
- 底层逻辑8节可编辑（图片框架 / 视频框架 / 公式 / 补齐裁剪 / 声音 / 一致性 / 检查清单 / 自由补充），保存后下次生成立即生效，可一键恢复默认
- 历史对话（显示日期和时间）、消息撤回（文字和附件回填输入框）
- 数据全部存在本地 `data/db.json`，不上传任何服务器（除调用你配置的模型接口）

## 本地部署

需要 Node.js 18 或更高版本（零第三方依赖，不用装包）。

```bash
git clone https://github.com/lmy899/visual-prompt-generator.git
cd visual-prompt-generator
cp .env.example .env   # 然后编辑 .env 填入 API Key 和模型名
npm start
```

浏览器打开 http://localhost:3000 即可使用。服务默认只监听本机（127.0.0.1），同一局域网的其他设备访问不到，也就没法借你的 API Key 生成；确需局域网访问时在 `.env` 里加 `HOST=0.0.0.0`，但接口没有登录验证，请自行承担风险。

## 配置 API Key

编辑 `.env`（该文件已被 `.gitignore` 排除，不会提交到 GitHub）：

```ini
# OpenAI 兼容接口地址，示例为蚂蚁数科，也可换成其他兼容服务
LLM_API_BASE=https://maas-api.antdigital.com/v1
# 你的 API Key
LLM_API_KEY=你的Key
# 模型名（反推图片需要支持看图的模型）
LLM_MODEL=模型名
PORT=3000
```

改完 `.env` 后重启 `npm start` 生效。没有配置 Key 时页面能打开，生成时会给出明确提示。

## 目录结构

```
visual-prompt-generator/
├── package.json
├── .env.example          # 配置模板（复制为 .env 使用）
├── server/
│   ├── server.js         # 本地服务：静态页面 + API + 模型调用
│   └── default-logic.json# 底层逻辑默认内容（8节）
├── public/
│   ├── index.html
│   ├── style.css
│   └── app.js            # 前端全部逻辑
└── data/
    └── db.json           # 运行时自动生成：对话、收藏、底层逻辑（不进仓库）
```

## 说明

- 生成质量取决于你配置的模型；反推图片请使用支持视觉输入的模型。
- 收藏和对话只存在本地，备份时复制 `data/db.json` 即可；收藏也可导出 Markdown。
