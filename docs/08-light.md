# 軽い水

川の画面を、スマホで軽く描く仕組みと、その根拠。見た目の意味は [07-river.md](07-river.md) にある。

## 何が重かったか

流体の計算を1こまに約26回、模様の計算を点ごとに毎回、画面いっぱいの絵の描き直しと転送を毎こま行っていた。これはコードを読んだ見立てで、Pixel 9aの中を測ったものではない。

## 今の描き方

| 決めたこと | 元にした手法 |
|---|---|
| 流れは解かず、川筋に沿った長さで模様をずらす | 川の流れは境界から決め、細かい模様だけを流す [1]。川の曲線に沿って模様を流す [2] |
| 模様は1度だけ作った256×256の絵から読む。速さと大きさの違う2枚を重ね、繰り返しを隠す | Portal 2の水 [3]。粗い流れと、ずらして混ぜる2枚の絵で足りると示した |
| 滝は、崖の前の板1枚と、足元のしぶきに分ける。下ほど筋を伸ばす | ゲームの滝の作り方 [4] [5] |
| 途中の絵は1枚だけ。2色しか持たず、画面の実寸より細かくしない。形かカメラが変わった時だけ描く | 小さいタイルごとに描くスマホのGPUでは、重い途中の絵が高くつく [6] |
| 形は点の集まりで1度だけ渡す。移動と拡大は、数字3つを変えるだけ | 一般的な作り方 |
| 触っていない時は約30こま。90秒で止まる。間に合わなければ細かさを下げる | 判断 |
| 名前は、横へ動く間はまとめてずらし、止まってから並べ直す | 判断 |

## 測ったこと

GPUのないこの開発環境で、スマホの大きさで比べた。

| 版 | 1こま |
|---|---|
| 流体を計算していた、前の版 | 約42ミリ秒 |
| 今の版。地図を動かし続けた時 | 約17ミリ秒（細かさは0.75倍に下がった状態） |

細かさの条件がそろっていないので、比は目安。Pixel 9aでの速さ、熱、電池は測っていない。

## 使わなかったもの

- 流れの向きの絵を格子で混ぜる手法 [7]。川筋に沿った長さがすでにあるので、要らない
- 水面の映り込みと屈折。真上から見る絵では効きが小さい

## 文献

どれも、検索結果の要約だけを読んだ。

1. Yu, Neyret, Bruneton, Holzschuch, Scalable Real-Time Animation of Rivers, Eurographics 2009. [INRIA](https://artis.inrialpes.fr/Publications/2009/YNBH09/)
2. Hendrickx, Smelik, Bidarra, Real-time Rendering of River Networks, 2010. [PDF](https://publications.tno.nl/publication/17006495/cJodKI/hendrickx-2010-realtime.pdf)
3. Vlachos, Water Flow in Portal 2, SIGGRAPH 2010. [スライド](https://www.slideshare.net/slideshow/siggraph-2010-water-flow-in-portal-2/4899875)
4. Roodhuizen, Creating a Stylized Waterfall in Unity. [80.lv](https://80.lv/articles/creating-a-stylized-waterfall-in-unity-part-3)
5. Unity, Nature shaders with Shader Graph. [Unity](https://unity.com/blog/engine-platform/nature-shaders-with-shader-graph-in-2022-lts)
6. Harris (Arm), Mobile best practices, Vulkanised 2025. [PDF](https://www.vulkan.org/user/pages/09.events/vulkanised-2025/T18-Pete-Harris-Arm-MobileBestPractices.pdf)
7. van Hoesel, Tiled directional flow, SIGGRAPH. [記録](https://history.siggraph.org/?p=129661)
