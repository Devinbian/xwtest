# 图片更新与懒加载资源生成流程

当你替换/新增 `public/images/**` 下的图片时，需要同时生成：
- 低质量占位图（`*-small.*`），用于懒加载兜底与渐进式显示
- 现代格式（`.webp` / `.avif`），用于 `<picture>` 优先加载

如果只替换了 `xxx.jpg`，但没有生成 `xxx.webp`/`xxx.avif`（以及 `xxx-small.*`），在支持 AVIF/WebP 的浏览器里可能会出现图片“无法加载/一直失败”的情况。

## 适用范围
- 静态资源目录：`public/images/**`
- 常见使用场景：产品图、首页/模块图、品牌图等（代码里常用 `LazyPicture` + `generatePlaceholderUrl`）

## 标准操作（推荐）

### 1) 替换/新增原图
1. 把图片放回正确目录，例如：`public/images/products/adcmt/7355.jpg`
2. 文件名必须与代码引用一致（例如：`src/data/products/products.js` 里的 `getAssetUrl("/images/products/adcmt/7355.jpg")`）

### 2) 生成占位图与现代格式
在项目根目录执行：

```bash
npm run generate-thumbnails
npm run generate-modern-images
```

或一条命令：

```bash
npm run generate-thumbnails && npm run generate-modern-images
```

### 3) 自检（是否生成齐全）
以 `7355.jpg` 为例，目录里至少应出现：
- `7355-small.jpg`（占位图）
- `7355.webp`、`7355.avif`（现代格式）
- `7355-small.webp`、`7355-small.avif`（占位图的现代格式）

## 批量改图建议
- 一次性替换/新增多张原图后，再统一执行一次脚本即可（不需要每张图都跑一遍）。

## 开发与构建时机
- `npm run dev` / `npm run build` 会通过 `predev` / `prebuild` 自动执行上述脚本（见 `package.json`）。
- 如果你在 **开发服务器已启动后** 才替换图片：需要手动执行脚本，或重启 `npm run dev`。


## 首页透明设备素材

`npm run generate-hero-cutouts` 从已有泰克与尼康产品原图生成 `hero/*-cutout.png`，移除画布边缘连通的近白背景，并处理影像测量仪支架内的背景及底部投影。原产品图保持不变。生成脚本按原图与脚本修改时间更新产物；新增素材应检查设备白色面板与边缘是否完整。

`predev` / `prebuild` 已按“透明图 → 占位图 → WebP/AVIF”顺序执行。不要直接编辑生成的透明图。

## 品牌 Logo 与站点图标

`assets/brand/logo.svg` 是当前定稿的矢量母版（域名已转路径）。修改母版后执行 `npm run generate-brand-assets`，生成导航标准色 Logo、适配绿色页脚的纯白 Logo，以及 SVG/ICO/PNG favicon、Apple Touch 和 Android 图标。独立徽章直接提取母版路径，不进行位图描摹。

`predev` / `prebuild` 会先生成品牌资源，再生成其他图片与现代格式；请勿直接修改 `public/images/logo*.svg` 或图标产物。更新定稿时，同时更新组件、`index.html` 和 `site.webmanifest` 内的资源版本号，以刷新浏览器缓存。

徽章 T 使用两端切角的横梁，移除原先两侧下折。浏览器 favicon 直接从主 Logo 提取完整六边形与 XWT 路径，内部图形围绕中心放大 25%，采用实心深色六边形、白色 X/T 与品牌绿 W，以提高小尺寸识别度；不再使用独立 W 标记。Apple/Android 图标使用同一母版的标准徽章比例。桌面导航展示宽度为 152px、页脚为 144px，移动端统一为 136px，均按矢量母版比例显示。

## 官网品牌色层级

- 品牌点缀与 Logo：`#659D28`。
- 按钮、链接及深色背景：`#426B1A`；白字对比度约 6.27:1。
- 浅色背景：`#F3F5F0`，搭配白色内容区。
- 悬停、渐变端点与浅色强调由 Sass 品牌色变量派生；组件使用共享变量，避免恢复独立旧绿色。
