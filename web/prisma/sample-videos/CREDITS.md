# 示例视频来源与许可

这个目录里的三个视频是二创工作台的调试素材，由 `prisma/seed-demo.ts` 在写入调试数据时使用。
它们都是可以自由再分发的开放内容，来源、许可和署名要求如下。

| 文件 | 内容 | 许可 | 署名 |
|---|---|---|---|
| `sintel_trailer-480p.mp4` | 《Sintel》官方预告片，480p | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | © copyright Blender Foundation \| durian.blender.org |
| `bigbuckbunny_trailer.m4v` | 《Big Buck Bunny》官方预告片 | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | © copyright 2008, Blender Foundation / www.bigbuckbunny.org |
| `flower.mp4` | MDN 提供的花朵短片 | CC0（公共领域） | 无需署名 |

来源页面：

- Sintel：https://durian.blender.org/sharing/ （下载：https://download.blender.org/durian/trailer/）
- Big Buck Bunny：https://peach.blender.org/about/ （下载：https://download.blender.org/peach/trailer/）
- flower.mp4：https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4

调试数据里的视频片段、封面截图都是从这三个文件裁剪、缩放（竖屏 540×960）得到的衍生内容，沿用原许可。
如果你要把这个项目对外发布，请保留本文件。

不想带这些视频时，删除整个 `sample-videos` 目录即可：种子脚本检测不到文件会跳过「演示项目」这一步，其余调试数据不受影响。
