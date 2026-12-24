---
title: "【2027!】Ultimate Vocal Removerを見直す"
date: 2026-12-20
image: "/images/posts/2026-12-22-3.webp"
tags: ["音声", "アプリ"]
---
















![画像|中](/images/posts/2026-12-20-5.webp)
:huge[**今年もUltimate Vocal Removerを見直すか～！！**]
















![画像](/images/posts/2026-12-20-4.webp)

















![画像|中](/images/posts/2026-12-20-3.webp)
:huge[**なんかUVR6出てるんだけど～！！！！！！！！！！！！！！！！！！！！！！！！！！！！！**]
















:big[こんにちは！なまずです！]
![画像](/images/posts/2026-12-21-8.webp)
:big[今年もUVRを見直していきます！]

:bigger[なるべく簡単に！！わかりやすく！！やっていきます！！]

:big[昨年版]

https://note.com/namanamanamazun/n/n71abd740c7b3

:small[あとこれもよろしく]

https://adventar.org/calendars/13625











## 導入

GitHubのReleasesからUVR6をダウンロードしてください。
> https://github.com/Anjok07/ultimatevocalremovergui/releases/tag/v6.0.0

:pink[※インストーラーはグラフィックボードごとに分かれています！！]
:::memo

==UVR6==: GTX 900シリーズ〜RTX 40シリーズ。対応GPUが無いPCもこれ

==UVR6 for RTX 50 Series==: RTX 50シリーズ用。去年書いた「追加パッチ」は無くなって、最初から専用インストーラーになりました

==UVR6 for AMD Radeon==: Radeon RX 7000／9000シリーズ用

==UVR6 DirectML==: 古いRadeonやIntel Arc用
:::

アップデートもあるので最新リリースから対応版を落としてください。
> https://github.com/Anjok07/ultimatevocalremovergui/releases

### UVR5を使っていた人へ
UVR6はUVR5と並行してインストールできます。UVR6を入れてもUVR5は消えません。
==初回起動時に「Bring Over from UVR5」という画面が出て、UVR5に入れていたモデルや設定をそのまま引き継げます。==

:big[去年手動で入れたモデルも、そのままUVR6で動くよ！！]

最初から入っているモデルはUVR-MDX-NET Inst HQ 5が1つだけなので、使いたいモデルはDownload Centerから追加していく形です。

モデルが全部1つの表に並んでいて、検索・並べ替えができて、「何用のモデルか」を見てからダウンロードできます。

:bigger[去年はマジで面倒くさかったけど今回はすごい楽！！！！！！！！！！！！！！！]

あと、6.0.3で:pink[日本語表示]も追加されました。これめっちゃありがたい！！
## 原曲分離

### BS-Polarformer Vocals pre-train（ZFTurbo）

Download Centerで「:pink[Polarformer]」と検索し、ダウンロード！！
:big[これだけで完了です！！]

![画像](https://gyazo.com/9664109ce5db1c90675787701de29805/raw)

### 比較


:big[初期のモデル]

::audio[デフォルト.ogg](/downloads/file-2026-12-22-1.ogg)

:big[前回のモデル]

::audio[去年.ogg](/downloads/file-2026-12-21-3.ogg)

:big[今回のモデル]

::audio[今年.ogg](/downloads/file-2026-12-21-4.ogg)

![画像](/images/posts/2026-12-21-1.webp)

:::fold[もっと試したい人向け]
### Mel-Band Roformer Deux（becruily）
==ボーカルの欠けが少なく音が太いモデル==。ハモリやコーラスまで拾いたい人力素材では、Polarformerより向くことがあります。
その代わり、声がない区間の残留はPolarformerより多く、無音部分やフェードアウトでノイズが目立つ曲もあります。

### Revive V3e（unwa）
Revive 2と正反対で、==伴奏が残ってもいいから声を太く拾う方向に振り切ったモデル==です。その分ノイズも増えて、ハモリの扱いも苦手なので、人力の土台には向きません。

### Resurrection（unwa）
Revive 2の綺麗さを保ちつつ少し太くした方向で、3eほど極端ではありません。==Deuxで声が欠ける曲の逃げ道として==なら、こちらの方が無難です。
:::

## ハモリ除去

### BS Roformer | Karaoke by anvuew
Download Centerで「:pink[anvuew]」と検索し、Model Typeが「:pink[Karaoke]」になっているものをダウンロード

![画像](https://gyazo.com/77b5b237826606f03c17ab548f44663d/raw)

### 比較



:big[前回のモデル]

::audio[ハモリ除去_去年.ogg](/downloads/file-2026-12-22-3.ogg)

:big[今回のモデル]

::audio[ハモリ除去_今年.ogg](/downloads/file-2026-12-22-2.ogg)

![画像](/images/posts/2026-12-22-1.webp)

:::fold[もっと試したい人向け]
### MelBand Roformer | Karaoke V2 by Gabox
去年よりハモリを落としつつ、==anvuew版ほどリードが痩せたり暗くなったりしない==中間の性格

:::
## エコー、リバーブ除去

### MelBand Roformer | De-Reverb by anvuew
Download Centerで「:pink[anvuew]」と検索して、:pink[De-Reverb]の方をダウンロード。
※:blue[Karaoke]の方と間違えないように！！

![画像](https://gyazo.com/fcb4bc9a0cc5547ccc215df7231c48f6/raw)

### 比較

:big[前回のモデル]

::audio[リバーブ除去_去年.ogg](/downloads/file-2026-12-22-6.ogg)

:big[今回のモデル]

::audio[リバーブ除去_今年.ogg](/downloads/file-2026-12-22-4.ogg)

![画像](/images/posts/2026-12-22-2.webp)

:big[リバーブ除去はめっちゃくちゃ変わってます！！]
去年は取り切れず重ねがけすることが多かったんですが、一回でも十分なクオリティに感じます

## 番外編
:bigger[色々調べてみたらここの更新が大きかった！！]
去年からあるやつも含めて沢山紹介していきます！！



### ステム分離

#### SCNet Huge
ボーカル/ドラム/ベース/それ以外の4ステムに分けてくれるモデルです
昨年のモデルと比べて精度が増しました！！

#### DeFormer
こちらは一気に跳ね上がり12ステムに分けてくれるモデルです！！多い！！
ダウンロードセンターからダウンロードを出来るわけではなく、別途モデルをインストールする必要があります

:::steps
1. https://huggingface.co/facebook/DeFormer へアクセス
2. ==deformer_m.pt== をダウンロードする。軽い方がよければ ==deformer_s.pt==
3. UVR6の==Download Center==でDeFormerをクリックし、案内に従って Install Model からファイルを選ぶ
4. モデル一覧からDeFormerを選んで分離する
:::

#### DrumSep 5 stem
ドラムをキック/スネア/タム/ハイハット/シンバルに分けてくれるモデルです
ドラムの耳コピ用に使うのもいいですし、複数音鳴ってて取りにくい素材なんかは意外と効いてきます

### アニメ特化
#### Bandit
セリフ、音楽、効果音に分けてくれるモデルです














:::center
:bigger[つまり！！]
:::









:::center
:huge[そういうこと！！]
:::










![画像|小](/images/posts/2026-12-22-4.webp)



![画像|中](/images/posts/2026-12-22-7.webp)




https://i.gyazo.com/44fda952c2a108af5253dd9b82b6300c.mp4




:huge[こんな感じで普段は除去しにくい効果音を除去出来ます！！]


実際少し残っちゃってますけど、手早く除去したいときに便利なモデルです


### MIDI変換
####  MuScriptor

音をMIDIに書き起こすモデルです。曲全体から、楽器ごとの音符をMIDIファイルにできます。
耳コピのたたき台にはなりますが、そのまま使える楽譜が出てくるわけではないので、DAWで直す前提です。
こっちもダウンロードセンターからダウンロードを出来るわけではなく、別途モデルをインストールする必要があります。

https://huggingface.co/MuScriptor/muscriptor-medium

## おわりに



:huge[細かいことはAIに聞くなりしたら噛み砕いてわかりやすくしてくれると思います！！！！！！！！！！！！！！！！！！！！！！！！！！]



### 参考資料
公式サイト: https://ultimatevocalremover.com/
GitHub Releases: https://github.com/Anjok07/ultimatevocalremovergui/releases
