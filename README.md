# 日常记录

一个仅面向 iPhone、离线可用、数据只保存在当前设备上的极简生活记录 PWA。

每个板块都是一个独立界面，拥有自己的七列月历、日期抽屉和月份位置。顶部可随时在“护肤”“饮水”“阅读”等板块之间切换；“护肤”只显示它自己的亚类，“阅读”只显示阅读记录。没有完成率、连续天数、分数、提醒、账号或任何联网功能。

界面采用 iPhone/iPad 日历式布局：纯白背景、系统字体、两行顶部栏、随屏幕高度拉伸的月历、红底白字的今天/选中日期，以及保留背景月历的灰色遮罩抽屉。颜色选择器使用系统日历的七种标准色和浏览器原生自定义颜色选择器；旧版本地数据与旧备份中的颜色会自动映射到最接近的新标准色，记录不会丢失。

## 本地运行

环境要求：Node.js 24。项目不使用第三方运行时或开发依赖，因此不需要安装 npm 包，也不需要联网构建。

```powershell
cd D:\daily-record
npm run dev
```

打开终端显示的 `http://localhost:4173`。修改源码后重新执行 `npm run dev` 即可构建最新静态文件。

生产构建与检查：

```powershell
npm run typecheck
npm test
npm run build
npm run test:e2e
npm run preview
```

`npm run typecheck` 使用 Node 24 的 TypeScript 转换器检查全部 `.ts` 文件的语法和类型标注转换；如果本机装有完整 `tsc` 并希望做额外 IDE 级类型分析，可在安装 TypeScript 后执行 `tsc --noEmit`。

`dist/` 是可直接部署的纯静态文件。首次通过 HTTPS 打开并等待 Service Worker 激活后，应用页面、脚本、样式、图标和清单都会完整缓存，断网也能重新打开。

## 部署到 HTTPS 静态托管

所有资源都使用相对路径，所以同时支持用户站点 `https://<用户名>.github.io/` 和项目站点 `https://<用户名>.github.io/<仓库名>/`。

### GitHub Pages

1. 在 GitHub 新建仓库，不要勾选自动生成 README。
2. 在本机执行（这一步会推送代码，需要你自行决定并确认）：

   ```powershell
   cd D:\daily-record
   git init
   git add .
   git commit -m "Initial daily record PWA"
   git branch -M main
   git remote add origin https://github.com/<用户名>/<仓库名>.git
   git push -u origin main
   ```

3. 在仓库的 **Settings → Pages → Build and deployment** 中选择 **GitHub Actions**。
4. 仓库已包含 `.github/workflows/deploy-pages.yml`；推送到 `main` 后会自动构建并把 `dist` 发布到 GitHub Pages。

推荐的工作流核心步骤：

```yaml
permissions:
  contents: read
  pages: write
  id-token: write
jobs:
  deploy:
    environment:
      name: github-pages
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: npm run build
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist
      - uses: actions/deploy-pages@v4
```

其他静态托管（Cloudflare Pages、Netlify、对象存储静态网站等）只需填写：

- 构建命令：`npm run build`
- 发布目录：`dist`

部署后必须使用 **HTTPS**；Service Worker 和“添加到主屏幕”的完整离线能力依赖安全上下文。本项目不会自动推送或发布。

## 在 iPhone 上安装

1. 用 iPhone 自带的 **Safari** 打开部署后的 HTTPS 地址。
2. 等页面正常出现后，轻点底部工具栏的 **分享** 按钮。
3. 向上滑动菜单，选择 **添加到主屏幕**。
4. 名称保持“日常记录”，轻点右上角 **添加**。
5. 从主屏幕图标打开；应用以 `standalone` 模式显示，没有 Safari 地址栏。

至少保持一次联网打开，让 Service Worker 完成首次缓存；之后即可完全离线使用。

所有记录保存在该站点当前 iPhone Safari 的 IndexedDB 中。清理 Safari 网站数据、删除主屏幕应用或更换域名都可能使浏览器数据不可用，因此建议在设置页定期使用“导出数据”。把备份放进“文件”App、iCloud Drive 或本机目录由用户在系统的下载/存储界面中决定。导入时会先完整校验并显示摘要，再覆盖本机全部数据。

## 项目结构

```text
D:\daily-record
├─ .github/workflows/
│  └─ deploy-pages.yml             # GitHub Pages 自动构建与部署
├─ public/
│  └─ manifest.webmanifest        # PWA 清单
├─ scripts/
│  ├─ build.mjs                   # 零依赖 TypeScript 转换与静态构建
│  ├─ check-types.mjs             # TS 语法与类型标注转换检查
│  ├─ dev-server.mjs              # 本地 HTTPS 功能预览用的静态服务器
│  ├─ e2e.mjs                     # Edge 390×844 与真实 IndexedDB 自动化
│  ├─ generate-icons.mjs          # 本地 PNG 图标生成器
│  ├─ generate-service-worker.mjs # 精确 precache 清单
│  ├─ run-tests.mjs               # Node 原生测试入口
│  └─ ts-runtime.mjs              # 测试时加载 TypeScript 模块
├─ src/
│  ├─ core/
│  │  ├─ model.ts                 # 带版本的数据结构
│  │  ├─ colors.ts                # 日历颜色、标签浅色计算与旧颜色兼容映射
│  │  ├─ date.ts                  # 本地日期、月历与跨月/闰年逻辑
│  │  ├─ domain.ts                # 板块、亚类、记录操作
│  │  ├─ storage.ts               # IndexedDB 持久化与原子事务
│  │  ├─ store.ts                 # 串行数据状态与订阅
│  │  ├─ backup.ts                # JSON 导出格式、解析与完整性校验
│  │  └─ *.test.ts                # 核心逻辑与备份测试
│  ├─ main.ts                     # 独立板块月历、切换、日期抽屉、设置和备份
│  └─ styles.css                  # 390×844 优先的移动端视觉与安全区适配
├─ index.html
├─ package.json
└─ tsconfig.json
```

## 数据与离线说明

- 日期键直接由设备本地的年、月、日拼接为 `YYYY-MM-DD`，不通过 UTC 分组。
- 应用运行时不包含字体、图片、脚本或接口等远程请求。
- 普通编辑使用单个 IndexedDB 事务更新板块、记录和版本元数据。
- 导入先检查扩展名、文件大小、JSON、格式标识、版本、颜色、结构、日期和引用关系；只有确认后才用一个读写事务替换全部数据。
- 新数据将颜色保存为原始十六进制值；读取旧本地数据或旧备份时会映射旧 ID，结构与每日记录保持不变。
- 构建后的 Service Worker 预缓存本次构建的每个静态资源；内部导航始终回退到缓存中的应用外壳。
