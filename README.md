# Travel Photo Atlas · 旅行照片地图

把旅行照片放在可旋转的 3D 地球上。拖动到京都，点亮的地标会展开八坂塔的暮色；换成自己的照片，就能按拍摄地点重走一趟旅行。

Travel Photo Atlas is an open-source public photo map. Upload JPEG, PNG, WebP and iPhone HEIC/HEIF photos together and explore them by location on a 3D globe. Photos with EXIF GPS coordinates appear at their shooting location. Include the companion MOV or MP4 to share a Live Photo with motion and sound.

[打开照片地图](https://travel-photo-atlas.pages.dev/) · [批量上传与定位指南](https://travel-photo-atlas.pages.dev/guide/) · [观看 32 秒宣传片](https://travel-photo-atlas.pages.dev/promo/travel-photo-atlas.mp4)

[![旅行照片地图的蓝色地球与京都、冰岛、瑞士旅行照片](promo/cover.jpg)](https://travel-photo-atlas.pages.dev/)

## 把自己的照片放上地图

1. 在地图或照片库点「上传照片」，一次选择或拖入多张 JPEG、PNG、WebP、HEIC 或 HEIF。iPhone 的 HEIC 原片可以和其他照片混合上传。每张带有 EXIF GPS 的照片会归入拍摄坐标附近 500 米内最近的已有地点，或在该坐标创建新地点。
2. 对同批缺少定位的照片，分别选择已有目的地或输入地点名和经纬度。如果其余待补的照片都拍在同一处，可以把地点一起应用给它们。
3. 核对地点和本批文件，确认同意公开后上传。点开地标就能查看照片，也可以在照片库按地区筛选或搜索。HEIC/HEIF 使用 JPEG 预览展示，「下载原图」保留上传时的原始文件。

**分享 iPhone 实况照片（Live Photos）** 时，把静态原片和配套的 MOV 或 MP4 放进同一批，例如 `IMG_0123.HEIC` 与 `IMG_0123.MOV`。应用先按 Apple 的实况标识配对。标识缺失时，同批各只有一份且同名的原片与短片可以配对。仅选择静态原片也可以上传。地图取静态原片的拍摄位置，打开照片后点「播放实况」即可回看短片。

地图对所有人开放，无需注册。确认公开后，任何访客都可以查看拍摄地点、下载原图。实况作品还会公开配对视频及其录到的声音，并提供原视频下载。原始文件可能保留精确坐标、拍摄时间和设备信息。

旧版已存入 IndexedDB 的照片不会自动上传。在原设备和浏览器里，可以从照片库切换到「本机相册」继续查看。清除站点数据会移除该本机副本。

## 本地运行

将仓库下载到本地，在项目目录启动静态服务器。

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

打开 [http://127.0.0.1:4173/](http://127.0.0.1:4173/)。网页由原生 JavaScript 模块、WebGL2 和 Canvas 2D 构成，可直接在现代浏览器中运行，无需安装前端依赖。

## 部署

Cloudflare Pages 提供页面与静态资源，Pages Functions 处理公开投稿。D1 保存地点、日期和文件索引。R2 保存原图、缩略图、HEIC/HEIF 的 JPEG 浏览图，以及实况作品的原视频和所需的 MP4 播放版本。公共相册通过同域 API 提供文件，R2 桶可以保持私有。

1. 在 Cloudflare 中创建一个 Pages 项目、一个私有 R2 桶、一个 D1 数据库。在 Pages 的生产环境中绑定 R2 为 `PHOTOS`，D1 为 `ALBUM`。
2. 新数据库按顺序应用 [公共相册表](migrations/0001_public_album.sql) 和 [HEIF 与实况媒体字段](migrations/0002_live_media.sql)。已经运行原版公共相册的数据库只需应用第二个迁移一次，已有照片继续使用原来的文件索引。使用当前已登录的 Cloudflare 账户，替换下面的项目及数据库名。
3. 将 `index.html`、`guide/index.html`、`robots.txt` 与 `sitemap.xml` 的生产网址改为自己的域名，提交更改，再发布该提交。

```sh
npx wrangler@4.171.1 d1 execute travel-photo-atlas-public --remote --file migrations/0001_public_album.sql
npx wrangler@4.171.1 d1 execute travel-photo-atlas-public --remote --file migrations/0002_live_media.sql
python3 scripts/deploy-pages.py --project travel-photo-atlas
```

要在本机测试批量上传，可使用 `python3 scripts/deploy-pages.py --local`，它使用本机模拟的 D1 和 R2。上面的 Python 静态服务器可用于浏览地图和示例照片。正式部署读取当前 Git 提交中的站点文件，宣传片剪辑工程随仓库分发。

使用 Cloudflare Pages 的 Git 自动部署时，在项目的「设置 → 构建」里连接 GitHub 仓库，生产分支选 `main`，根目录保留仓库根目录，构建命令填 `python3 scripts/deploy-pages.py --build`，输出目录填 `.pages-output`。Pages 会从仓库根目录编译 `functions/`，并发布输出目录中的站点文件。

每张原图最多 10 MiB、6400 万像素。实况配套的 MOV 或 MP4 支持 H.264 或 HEVC 视频，最长 8 秒、最大 20 MiB。浏览用的 HEIF 预览与实况播放文件在上传者的浏览器生成。所需解码器由本站按需提供。默认限制为每 UTC 日 200 张且合计 128 MiB，全库最多 1 GiB 或一万张。原件、预览和单独存储的播放文件均计入字节额度。管理员可通过 Pages 环境变量 `ALBUM_DAILY_PHOTOS`、`ALBUM_DAILY_BYTES`、`ALBUM_MAX_BYTES` 调整相应配额。

如需下架作品，请向维护者提供公开照片链接。管理员凭照片 ID 先删除 D1 中对应的 `photos` 记录，再清理 R2 中该 ID 的对象。在 `album/<id>/` 下检查 `original`（原图）、`thumb`（缩略图）、`display`（HEIF 浏览图）、`motion`（原视频）和 `playback`（单独生成的播放文件），删除其中存在的对象。已被下载的副本由下载者持有。[联系项目维护者](https://github.com/rellyxx/travel-photo-atlas/issues)

## 地图与示例数据

内置相册收录 6 个目的地的 13 张照片。示例日期用于演示时间排序，地标采用各目的地的代表坐标。界面显示的两地距离是球面直线距离。暗蓝铁路和城市灯点来自 Natural Earth，亮色路线连接相册中的地点；两层都可以在地点选择器里单独开关。

地图与大气光由项目自己的 WebGL2 着色器绘制，浏览器也可使用 Canvas 2D 回退渲染。视觉设计参考了 Global Optical Backbone 的全屏地球与可交互地标。[设计参考](https://gob.uixninja.com/) · [地球底图](geo/SOURCES.md) · [铁路和城市图层](geo/TRANSPORT.md)

<details>
<summary>参考站的地球如何渲染</summary>

参考站的公开前端使用 Three.js r187 与 WebGL2，透视相机视场角为 42°。陆地、湖泊、国界、行政区界与河流以二进制几何数据分别载入。GLSL 为海陆着色，球体边缘叠加窄亮边与蓝色光晕，发光点精灵表示站点。

参考站使用 React 管理浮在画布上的 DOM 界面，英文字体为 DM Sans Variable。桌面详情卡宽 360px，窄屏时卡片居中，行程信息收进底板。[参考站公开脚本](https://gob.uixninja.com/assets/index-DTLCJOtM.js) · [参考站界面样式](https://gob.uixninja.com/assets/index-BnN7Hcyk.css)

</details>

## 许可与署名

| 内容 | 使用条款 |
| --- | --- |
| 本项目原创代码及项目文档 | [MIT License](LICENSE) |
| 示例照片和缩略图 | 12 张使用 Unsplash License，1 张来自 Wikimedia Commons 的公有领域作品。[逐图来源和署名](photos/CREDITS.md) |
| 地理数据 | Natural Earth 原始数据为公有领域。world-atlas 的拓扑数据附有 [ISC 版权与许可声明](geo/WORLD-ATLAS-LICENSE.txt)。 |
| DM Sans 字体 | [SIL Open Font License 1.1](fonts/OFL.txt) |
| HEIC/HEIF 预览 | 自托管的 libheif-js、libheif 与 libde265 解码器沿用各自的 LGPL 等许可。[版本、许可与对应源码](vendor/heif/NOTICE.md) |
| 实况视频兼容播放 | 自托管的 FFmpeg WebAssembly core 按 GPL-2.0-or-later 分发。[版本、许可与对应源码](vendor/live/NOTICE.md) |
| 宣传片、封面和可编辑工程 | 使用示例照片与地球实录，所含第三方素材沿用各自条款。[素材署名](promo/CREDITS.md) · [可编辑工程](promo/edit-source.zip) |
