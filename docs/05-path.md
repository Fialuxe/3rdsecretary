# 道すじ（有向グラフ）

今から行き先までを、上から下へ流す形の決め方と、その根拠。「順番の図」という画面だったが、「川」が同じ役目を果たすようになり、2026年12月に画面は消した。川は、ここで決めた並べ方とつなぎ方を使っている。今の画面は [07-river.md](07-river.md) にある。

## 点と線の意味（消した画面のもの）

| 描くもの | 意味 |
|---|---|
| 矢印 | 元が終わると、先へ進める。項目の順番と、入れ物の中と外（中が全部終わると、入れ物が終わる）から作る |
| 入れ物へ入る線 | 中で最初に手を付けるものへ届ける |
| 濃い矢印 | 残りの段がいちばん多い道。日数の記録はないので、かかる時間の長さではない |
| 塗った札 | 今できる |
| 太い枠 | 返事を待っている |
| 金色の帯 | どちらにするか決める所 |
| 一番下の大きい札 | 行き先と、その日付 |

出さないもの: 終わったもの（数だけ言う）、習慣、いつか、使えない時間、ほかの道をたどれば分かる線。

## 形の決め方と根拠

| 決めたこと | 根拠 | 読んだ範囲 |
|---|---|---|
| 今と行き先のつながった1本の道を見せ、行き先を1つずつ選ぶ | 線の混んだ図では、50点を超えると最短の道を見つけにくい [1] | 要旨と結論 |
| 同じ所から来て同じ所へ行く項目は、3件と「ほか何件」にまとめる | 同じ [1]。3件という数は、「今日やること」に合わせた判断 | 要旨と結論 |
| 線の交差を減らす | 交差は、図全体の難しさに強く効いた [1]。道の上の交差も効く [2] | [2] は要旨だけ |
| いちばん長い道を、縦の1本にそろえる | 道をたどる速さには、長さの次に、まっすぐさと交差が効く [2] | 要旨だけ |
| 線は元が太く、先が細い | 先細りの線は、向きを読む速さと正しさでよかった [3] | 要旨だけ |
| 矢じりも付ける | 先細りの意味を知らない人のため。研究の裏づけではなく、判断 | なし |
| 上から下へ、横幅に収める | スマホで縦に送るだけで済む。上下と左右を比べた試験は見つからなかった | なし |
| 1つ押すと、前と先だけを濃く残す | 道をたどる仕事を、画面が肩代わりする。判断 | なし |
| 見出しは大きさと太さの両方で本文と分ける | 強調を2つ組み合わせた見出しは、本文と見分けやすい [4] | 検索結果の要約だけ |

## つなぎ方

水たまりの上に入る端子、下に出る端子がある。今も川で使っている。

| 操作 | 起きること | 根拠 |
|---|---|---|
| 端子から引いて、札の近くで離す | つながる。端子を狙わなくても、札に吸い付く | ノードを使う道具の形。吸い付く距離は判断 |
| 何もない所で離す | 穴が掘れて、つながった次の用事ができる | マインドマップの道具は、札の横の＋を押すか引くかで次の札を作る [5] |
| つながった線の先をつかんで捨てる | 外れる。別の札で離せば、つなぎ替わる | ノードを使う道具の形。文献は確かめていない |
| 端子を押し、次に札を押す | つながる | 引く操作には、引かずに済む方法も要る [6] |
| 引いている間、つなげない札が薄くなる | 輪になる線を、引く前に避けられる | 判断 |

上を先、下を後にしたのは、縦に送るスマホに合わせたため。日本語の話者は時間を上から下へ並べたという実験がある [7]。

## 分からないこと

- 小さい画面で、線を引くのと2回押すのを比べた試験は見つからなかった。図の編集の手ぶりを調べた研究 [8] は、机の大きさの画面、17人、ソフトウェアの経験者

- ADHDや精神病のある人で、有向グラフの描き方を比べた研究は見つからなかった。上の根拠は、診断のない人の試験による
- 本人に合うかは、使って確かめるまで仮説のまま

## 文献

1. Yoghourdjian ほか, Scalability of Network Visualisation from a Cognitive Load Perspective, 2020. [arXiv:2008.07944](https://arxiv.org/abs/2008.07944)
2. Ware ほか, Cognitive measurements of graph aesthetics, Information Visualization, 2002. [10.1057/palgrave.ivs.9500013](https://doi.org/10.1057/palgrave.ivs.9500013)
3. Holten ほか, An extended evaluation of the readability of tapered, animated, and textured directed-edge representations, PacificVis 2011. [PDF](https://petra.isenberg.cc/publications/papers/Holten_2011_AEP.pdf)
4. 見出しの強調の比較, ワイカト大学の学位論文. [Research Commons](https://researchcommons.waikato.ac.nz/bitstreams/dc9dbd0f-3338-4205-82c8-23ed9e2f0dca/download)
5. [MindNode の手引き](https://www.mindnode.com/user-guide/step-by-step-guide/your-first-thoughts)、[Canvas Quick Mindmap](https://community.obsidian.md/plugins/canvas-quick-mindmap)（検索結果の要約だけ）
6. W3C, [Understanding SC 2.5.7 Dragging Movements](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements)（検索結果の要約だけ）
7. [Can mirror reading reverse the flow of time? Evidence from Japanese speakers](https://www.scielo.br/j/prc/a/WLSpPTCKbMmyQjtjQQXJZ4K/?lang=en)（検索結果の要約だけ）
8. Frisch ほか, Investigating multi-touch and pen gestures for diagram editing on interactive surfaces, ITS 2009. [PDF](https://mt.inf.tu-dresden.de/cnt/uploads/2009-ITS-DiagramGestures.pdf)（検索結果の要約だけ）
