# 地球地理底图

`world-mask.webp` 是 4096 × 2048 等距圆柱投影纹理，左上角为西经 180°、北纬 90°。红色通道标记陆地（内陆湖泊镂空），绿色通道标记国界，蓝色通道标记主要河流。地球与地点详情小地图共用这份纹理。

陆地和国界取自 [world-atlas 2.0.2 的 Natural Earth 1:50m countries 拓扑数据](https://github.com/topojson/world-atlas)，湖泊和河流取自 [Natural Earth 1:50m 矢量数据](https://github.com/nvkelso/natural-earth-vector/tree/master/geojson)。[Natural Earth 数据为公有领域](https://www.naturalearthdata.com/about/terms-of-use/)。

world-atlas 对拓扑数据的打包和处理采用 ISC 许可。[随附的版权与许可声明](WORLD-ATLAS-LICENSE.txt)
