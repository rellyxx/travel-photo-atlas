# 地球地理底图

`world-mask.webp` 是 4096 × 2048 等距圆柱投影纹理，左上角为西经 180°、北纬 90°。红色通道标记陆地（内陆湖泊镂空），绿色通道标记国界，蓝色通道标记主要河流。地球与地点详情小地图共用这份纹理。

陆地和国界取自 [world-atlas 2.0.2 的 Natural Earth 1:50m countries 拓扑数据](https://github.com/topojson/world-atlas)，湖泊和河流取自 [Natural Earth 1:50m 矢量数据](https://github.com/nvkelso/natural-earth-vector/tree/master/geojson)。[Natural Earth 数据为公有领域](https://www.naturalearthdata.com/about/terms-of-use/)。

world-atlas 对拓扑数据的打包和处理采用 ISC 许可。[随附的版权与许可声明](WORLD-ATLAS-LICENSE.txt)

## 地形明暗

`relief.webp` 的高程数据来自 [GEBCO Compilation Group (2025) GEBCO 2025 Grid](https://doi.org/10.5285/37c52e96-24ea-67ce-e063-7086abc05f29)，取用 [GMT 的 6′ 像元中心网格](https://oceania.generic-mapping-tools.org/server/earth/earth_gebco/earth_gebco_06m_p.grd)。网格经双线性重采样后，按 1、3、8 像素间距估计坡度，再叠加压缩过的高程与海深，生成 4096 × 2048 单色晕渲纹理。光照和起伏均经过艺术化处理，只用于旅行地图展示。请勿用于航海或海上安全决策。[GEBCO 使用条款](https://www.gebco.net/data-products/gridded-bathymetry/terms-of-use)
