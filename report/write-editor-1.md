# 記事を書く画面の改修 その1（本文エディタと記事の子タグ） 実装レポート

ブランチ `z-prod`。**push していません。** 修正は1件ごとに commit し、最後にこのレポートと確認用写真・検証結果を commit しました。`../repo` には触れていません。ポート 8950 は使っていません。GitHub API はテストではすべて `page.route` で差し替え、実際の API 呼び出し・トークンの入力保存は行っていません。確認に使ったサーバーは `127.0.0.1:4471`（`astro preview`）だけで、終了時に停止しました。

| コミット | 内容 |
| --- | --- |
| `563989b` | 修正1: 本文エディタを CodeMirror 6 に入れ替える |
| `d27eff2` | 修正2: 記事の子タグとタグ一覧の編集を追加する |
| `faef643` | 修正3: サイトの記事ラベルを子タグ表示にし、色を1色にそろえる |
| （このレポートの commit） | `report/write-editor-1.md`、確認用写真、`report/write-editor-1/verify.json` |

`package.json` の依存は増やしていません（`public/write/index.html` は1ファイルのまま、CodeMirror は CDN の ES module を version 固定で読み込み）。`src/content.config.ts`・`design/`・`tasks/` の既存ファイル・既存の記事ファイルは変更していません。`npm run build` は最終状態で成功しています（14ページ）。

自動再確認は 31 項目すべて成功しました（詳細は [verify.json](write-editor-1/verify.json)）。

---

## 修正1: 本文を CodeMirror 6 に入れ替える

### 直した内容

- `public/write/index.html` の行ごとの独自エディタ（`#editor` の contentEditable 行、`currentLine`、`lineKind`、`refreshKinds`、`renderLineHTML`、`makeLine`、`editLine`、`placeCaret`、keydown・paste・`#fmtbar` まわり）を削除し、CodeMirror 6 に置き換えました。
- CDN は `esm.sh` を version 固定の importmap（`@codemirror/state@6.7.6`、`view@6.44.3`、`commands@6.11.2`、`language@6.13.1`、`lang-markdown@6.5.3`、関連する `@lezer/*`・`autocomplete`・`lang-html` も固定）で読み込み、classic script から動的 `import()` しています。3D（three.js）と同じく ES module の CDN 読み込みです。
- CDN が読めないとき（テストでは `esm.sh` へのリクエストを abort して確認）は、本文欄だけ普通の `<textarea id="editor-fallback">` にして、上に「本文エディタ（CodeMirror）を読み込めませんでした。本文欄だけ通常の入力欄で表示しています。」の警告（`role="alert"`）を出します。`getEditorText()` / `setEditorText()` はフォールバックでも動きます。
- 履歴は CodeMirror の `history()` を使い、Ctrl+Z（undo）、Ctrl+Y / Ctrl+Shift+Z（redo）をキー処理で明示的に割り当てました。タイトル欄はネイティブの入力欄のままで、タイトル欄での Ctrl+Z はタイトルだけを戻します。
- 本文の装飾は CodeMirror の `ViewPlugin` + `Decoration` で作っています（見えている行だけ処理）。
  - 行頭の `#` `##`（大見出し）、`###`（小見出し）、`####`、`>`（引用）、`- `（箇条書き）、```` ``` ```` のコードブロックを、変更前と同じ CSS（見出しの大きさ・左の青線・下線、引用の帯、コードの等幅背景、箇条書きのぶら下げ）で表示。
  - `**太字**` `~~取消線~~` `` `コード` `` `[リンク](url)` は記号を薄い色（`--mk`）にし、中身を装飾。
  - `![alt](src)` はカーソルがその行にないとき画像をその場に表示し、カーソルがその行に入ると記号を表示（`update` の `selectionSet` で切り替え）。
- 操作:
  - Ctrl+B（太字）、Ctrl+K（リンク）、Ctrl+Shift+X（取消線）、Ctrl+Alt+2/3/0（見出し・解除）を残し、選択して `[` `*` `~` `` ` `` を押すとリンク入力または囲み。`#fmtbar` の URL 入力（既存の `#link-url`）と「付ける」の流れはそのままです。
  - 装飾バーの太字・取消線・コード・リンク・大見出し・小見出し・引用・箇条書きは、選択した範囲（複数行も）に効きます。複数行の大見出し・小見出し・引用・箇条書きは各行の行頭に付け外しし、1回の操作を1トランザクション（`isolateHistory("full")`）にしています。
  - Enter: 箇条書き（`- `）の行では次の行にも同じプレフィックス（インデント込み）を付け、空の `- ` で Enter を押すと箇条書きを終了（プレフィックスを消して空行）。引用（`> `）も同様。
  - Tab: 選択行（複数行可）の先頭にスペース2つをインデント。Shift+Tab: 先頭のスペース最大2つ（またはタブ1つ）を戻す。
  - 貼り付け: CodeMirror 標準のプレーンテキスト貼り付けで改行を保持。選択範囲があり、クリップボードが1行の URL（http/https/mailto/xmpp/www.）だけのときは `[選択](url)` に変換。画像の貼り付けは変更前どおり何もしません（その2で対応予定）。
  - 矢印・Home/End・Shift+選択・コピー/切り取り/削除は CodeMirror 標準の動きです。見出し等の高さが変わってもカーソルが飛ばないよう、行の縦方向の余白は margin ではなく padding（と疑似要素の線・背景）で作って CodeMirror の行計測に合わせました。
- 本文の出し入れ: `getEditorText()` / `setEditorText()` は CodeMirror の doc をそのまま出し入れします。`setEditorText()` は `EditorState.create` で状態ごと差し替えて履歴を空にするので、記事を読み込む・新規・下書き復元のあとに戻しても前の記事には戻りません。
- 記事の読み込み・新規・下書き保存/復元（`mcw-draft`）・公開・`buildFile()` の流れは今のまま動きます。

### 気づいた点（修正1）

- **`lang-markdown` のパーサー拡張は有効にしていません。** `markdown()` を入れると 3000 行の本文で1キーあたり約 80〜120ms かかり、完了条件の「1キー 50ms 以下」を超えたためです（計測: `markdown()` なし 約1〜2.5ms、あり 約83〜120ms）。`lang-markdown` 自体は importmap と動的 import に含めて固定読み込みしていますが、箇条書き・引用の Enter、URL 貼り付け、装飾は独自の CodeMirror コマンド/装飾で実装しました。CodeMirror 標準の履歴・選択・コピー・Enter/Tab/矢印の基本動作はそのまま使っています。
- 履歴のまとまり方は CodeMirror 標準です。連続入力はまとまり、Enter の改行は独立した履歴になることがあります。そのため「3行打って別の行に移って打つ」→ Ctrl+Z を繰り返すと、`追記` → `三行目` → 改行 → `二行目` → 改行 → `一行目` の順に戻り、Ctrl+Y / Ctrl+Shift+Z で逆向きに最後まで進みます。最初の undo 後はカーソルが `追記` を打った位置（行2の先頭、オフセット4）に戻ります。
- 打った行の見た目は変更前とほぼ同じですが、見出しの左線や引用の帯を CodeMirror の行計測に合わせて padding + 疑似要素で描いているため、細部の描画方法は異なります。写真で比較した範囲では見た目の差はほとんどありません。
- 依頼シートの `#link` は、変更前の実装に合わせて既存の `#link-url` のままにしています。
- CDN 読み込みが8秒で完了しない場合もフォールバックの textarea に切り替わります。

### 再確認の結果（Playwright、キーは `keyboard` で入力）

| 確認項目 | 結果 |
| --- | --- |
| 3行＋別の行に移動して入力 → Ctrl+Z を繰り返すと逆順に戻り、Ctrl+Y / Ctrl+Shift+Z で進む。カーソルも戻る | 成功。入力後 `一行目\n追記二行目\n三行目`、undo は `一行目\n二行目\n三行目`（カーソル位置4）→ `一行目\n二行目\n` → `一行目\n二行目` → `一行目\n` → `一行目` → 空、redo は逆順で最後に元の文字列へ |
| タイトル欄の Ctrl+Z はタイトルだけ戻す | 成功。タイトルが `タイトル`→`タイト`、本文は `本文はそのまま` のまま |
| 3行をまたぐ選択 → Ctrl+C → 別の場所で Ctrl+V（改行保持） | 成功。`AAA\nBBB\nCCC` を選択し、末尾に `AAA\nBBB\nCCC\nAAA\nBBB\nCCC` として貼り付け |
| Ctrl+X、Delete、Ctrl+Z | 成功。切り取り後 `\nBBB\nCCC\n`、Delete 後 `\nBBB\nCCC\n`、どちらも Ctrl+Z で元に戻る |
| Shift+↓、Home/End、Ctrl+←/→ の選択が行をまたいでも動く | 成功。`abc def\nghi jkl` の選択、Home=0、End=7、Ctrl+→=3、Ctrl+←=0 |
| 矢印キーの上下で装飾行があってもカーソルが飛ばない | 成功。見出し・引用・箇条書き・コードを含む10行で ↓ が 1→2→…→10、↑ が 10→9→…→1 |
| 箇条書きの Enter、空の `- ` での Enter、引用の Enter | 成功。`- item1`→`- item1\n- item2`、空 `- ` で Enter→`- item1\n- item2\n`（`- ` が消える）、`> q1`→`> q1\n> q2` |
| Tab / Shift+Tab | 成功。`hello`→`  hello`（カーソル2）→`hello`（カーソル0） |
| 2行選択で「引用」「箇条書き」「大見出し」を押すと両方に付き、もう一度押すと外れ、1回の Ctrl+Z で戻る | 成功。`> one\n> two`・`- one\n- two`・`## one\n## two` を適用後、Ctrl+Z 1回でどれも `one\ntwo` に戻る。再クリックで外れることも確認 |
| Ctrl+B / Ctrl+K / Ctrl+Shift+X | 成功。`**bold**`、`[abc](https://example.com)`（URL入力＋付ける）、`~~bold~~` |
| 選択して `[` を押す | 成功。リンク URL 入力が出て、Enter で `[abc](https://x.test)` |
| 選択して `*` `~` `` ` `` を押す | 成功。`**abc**`、`~~abc~~`、`` `abc` `` |
| 3000行を貼り付けても入力が遅れない（1キー50ms以下） | 成功。貼り付け 約4〜10ms、1キーのトランザクション処理 最大 2.5ms・平均 1.6〜1.95ms（3000行） |
| 画像 `![alt](src)` はカーソルが別の行で画像表示、行に入ると記号表示 | 成功。非アクティブ行で画像1個、アクティブ行で0個 |
| 貼り付け（複数行プレーン、URLを選択範囲に） | 成功。`line1\nline2\nline3`、`[hello](https://example.org/a)` |
| `setEditorText` 後に履歴が空 | 成功。`X` に差し替え後 `Y` を打って Ctrl+Z しても `X` のまま（前の `AAA` には戻らない） |
| CDN が使えないときのフォールバック | 成功。`esm.sh` を abort すると `<textarea>` 1個＋警告表示、`getEditorText` も動く |
| 記事の読み込み → `buildFile()` が変更前と同じ | 成功。`2026-12-08-test-page.md` と `2026-12-08-おしり.md` を変更前の `/write`（`563989b^`）と変更後で読み込み、出力文字列が完全一致（`tags: ["後記"]` / `tags: ["プラグイン"]` を含む） |
| コンソールエラー | 0件 |

### 写真（同じ本文・1440px）

左が変更前、右が変更後です。見出し、引用、箇条書き、コード、太字、取消線、リンク、画像を並べています。

| 変更前 | 変更後 |
| --- | --- |
| ![](write-editor-1/editor-before.png) | ![](write-editor-1/editor-after.png) |

並べた画像: [compare-editor.png](write-editor-1/compare-editor.png)

---

## 修正2: タグを「記事の子タグ」に作り替える

### 直した内容

- `public/write/tags.json` を新規作成し、最初の一覧を `{"tags": ["音声","映像","ソフト紹介","ブラウザ拡張","VST","作り方"]}` にしました。
- 起動時の読み込み:
  - 接続（`mcw-token`）があるときは GitHub API の `contents/public/write/tags.json?ref=main` を読み、`sha` と一覧を取得。
  - 接続がないとき、または API が読めないときは同じサイトの `/write/tags.json` を読む。
  - どちらも読めないときは埋め込みの6個（`TAG_FALLBACK`）を使う。
- タグの UI:
  - 一覧は選択可能なチップ（`.chip`）として並べ、複数選択可。選択状態は `selectedTags` に入り、公開ファイルの `tags: [...]` は選択したタグ名そのまま（`buildFile()`）。既存のタグ付け順序を保つため、一覧にあるタグは一覧順、一覧にない古いタグは選択順で出力します。
  - 「＋タグを追加」ボタン: 名前を `prompt()` で入力して追加。空は不可、30文字まで、同じ名前は追加しない（メッセージを表示し PUT しない）。
  - 「タグを編集」ボタン: 編集モードに入り、各タグに「名前を変える」「削除」を表示。ボタンは「編集を終わる」に変わります。
  - 接続がないときは追加・編集とも実行せず、「タグを編集するには、先に接続設定をしてください。」などの案内を出します。
  - 名前の変更: `prompt()` で新しい名前を入力後、確認ダイアログで「一覧だけを変え、すでにある記事のタグは変えません」と案内してから保存。一覧の名前だけを変え、選択中の古いタグや記事ファイルは変えません。
  - 削除: 接続があるとき `src/content/posts` の一覧を読み、各ファイルの frontmatter のタグを確認して一致する記事数を数え、「そのタグが付いている記事が◯件あります。記事からは外れません(記事を開き直すと選べなくなります)。削除しますか？」の確認ダイアログ（カスタムモーダル、`role="dialog"`）を表示。数えられないときは「件数は確認できませんでした」を含む文面にします。
  - 確認ダイアログは写真に撮れるよう HTML のモーダル（キャンセル / 削除する・変更する）にしました。名前入力は既存画面に合わせてブラウザの `prompt()` です。
- 保存:
  - 追加・名前の変更・削除は、一覧を先に更新して `PUT https://api.github.com/repos/.../contents/public/write/tags.json` に `{ message: "タグを更新", content: base64(tags.json), branch: "main", sha }` を送信。`sha` は読み込み時のもの、成功後にレスポンスの `content.sha` で更新します（無ければ次回 GET で取得）。
  - 保存に失敗したら一覧と `sha` を元に戻し、「タグを保存できませんでした（HTTP 500）。元に戻しました。」のように理由を表示します。
- 記事を読み込んだとき、一覧にない古いタグ（`音MAD`・`プラグイン`・`後記` など）も選択済みのチップとして表示し、クリックで外せます。読み込んだだけでは消えません。下書き復元でも同様に保持します。
- 旧 `TAG_OPTIONS`、旧チップの色分け CSS（プラグイン/後記/お知らせ）、旧タグ復元処理を削除しました。

### 気づいた点（修正2）

- 記事数が多いときは「件数だけ数える」指定について、今回は `src/content/posts` の一覧を取得し、各 `.md` の内容を Contents API で読んで一致件数だけを数える実装にしました（GitHub の Search API は使っていません）。記事が非常に多い場合はファイルごとの取得が増えるので、将来は Search API などに変えられます。
- 追加・名前変更の名前入力はブラウザの `prompt()` です。確認ダイアログ（削除・名前変更）はカスタムモーダルで、Esc・背景クリック・キャンセルで閉じられます。
- 削除したタグが現在の記事で選択されていた場合、その記事のタグは外さない（「記事からは外れません」）ため、一覧から消えたあとも古いタグの選択済みチップとして残ります。新規記事では出ません。
- 名前を変更したタグが現在の記事で選択されていた場合も、記事のタグは旧名のまま（一覧だけ変更）なので、旧名が一覧外の選択済みチップとして残ります。

### 再確認の結果（GitHub API はすべて `page.route` で差し替え）

| 確認項目 | 結果 |
| --- | --- |
| (1) 一覧の読み込み | トークンありで API の `contents/public/write/tags.json` から6個を読み込み。トークンなしは `/write/tags.json` から6個。`/write/tags.json` を abort した場合と API 失敗時も埋め込み6個にフォールバック |
| (2) 追加の PUT 内容 | `message: "タグを更新"`、`sha: "sha1"`、`branch: "main"`、`content` をデコードした `tags.json` が `{"tags": ["音声","映像","ソフト紹介","ブラウザ拡張","VST","作り方","新タグ"]}`（改行つき） |
| 追加の入力チェック | 空→「タグ名を入力してください。」、31文字→「タグ名は30文字までです。」、同名→「同じ名前のタグがあります。」で、いずれも PUT は増えず1回のみ |
| (2) 名前変更の PUT 内容と確認 | `映像`→`映`。`prompt` のあと確認ダイアログに「一覧だけを変え、すでにある記事のタグは変えません」を表示。PUT は `sha: "sha2"`、`tags` に `映` が入り `映像` が消え、`新タグ` は残る。`message: "タグを更新"` |
| (3) 削除確認の件数 | モック記事3件のうち2件に `音声` を付けて確認。「そのタグが付いている記事が2件あります。記事からは外れません(記事を開き直すと選べなくなります)。削除しますか？」を表示し、削除後の PUT は `sha: "sha3"` で `音声` が消える |
| 件数が数えられないとき | `src/content/posts` の取得を 500 にすると「そのタグが付いている記事の件数は確認できませんでした。記事からは外れません(記事を開き直すと選べなくなります)。削除しますか？」を表示 |
| (4) 保存失敗時に元に戻る | PUT を 500 にして `失敗タグ` を追加 → チップ一覧から `失敗タグ` が消え、`映`・`音声`・`映像` など元の一覧に戻る。「タグを保存できませんでした（HTTP 500）。元に戻しました。」を表示 |
| (5) 古いタグの記事を読み込んでも消えない | モック記事（tags: `["音声","音MAD"]`）を開くと、一覧にある `音声` と一覧にない `音MAD` の両方が選択済みチップで出る。`buildFile()` の tags も `["音声", "音MAD"]` |
| 接続がないときの編集 | 「タグを編集」を押しても編集モードに入らず（名前変更・削除ボタン0個）、「タグを編集するには、先に接続設定をしてください。」を表示。追加も同様に案内 |
| コンソールエラー | 0件 |

### 写真

| チップ（音声・映像を選択） | 編集モード |
| --- | --- |
| ![](write-editor-1/write-tags-chips.png) | ![](write-editor-1/write-tags-edit.png) |

削除の確認ダイアログ（2件の記事に付いている場合）:

![](write-editor-1/write-tags-delete-dialog.png)

---

## 修正3: サイトのタグの扱いを変える

### 直した内容

- `src/lib/postTags.ts` を追加し、`tagLabels(tags)` で空白を除いて最大3個のタグを並べ、超える分は `+N` を返す共通関数にしました（`src/content.config.ts` の形は変更していません）。
- `src/pages/index.astro`:
  - `catOf` / `catLabel` と `.mad` `.plug` `.diary` `.news` の色分けを削除。
  - ヒーローの記事カード・新着記事（`#posts`）・つくったものの記事欄のラベルを子タグ表示（3個まで＋`+N`、タグが空ならラベルなし）に変更。
  - ヒーロー・新着記事・記事欄の記事カードの色を、今の「お知らせ」の見た目（背景 `var(--line)`・文字 `var(--ink)`、ラベルは `var(--pale)`・文字 `var(--blue)`）の1色に統一。
  - つくったものの「動画」欄から `音MAD` タグの記事を混ぜる処理を削除し、ニコニコ動画のデータだけにしました（並び順・件数上限は同じ）。
  - つくったものの「記事」欄は `posts.slice(0, 6)` で全記事の新しい順（タグ不問）。見出しは「記事」。
  - 「新着記事」は従来どおり全記事の新しい順3件。
- `src/pages/posts/index.astro`: `catOf` / `catLabel` と色分けクラスを削除し、カードを1色（`news` の見た目）に。ラベルは子タグ（3個まで＋`+N`、空ならなし）を左上に並べる `.tags` ラッパーに変更。
- `src/pages/tech.astro`: `プラグイン` タグの記事だけの絞り込みをやめ、全記事を新しい順に表示。カードの色を1色（`news` の見た目）にし、ラベルを子タグ表示に変更。
- `src/pages/posts/[slug].astro`: `catOf` / `catLabel` と色分けを削除。記事ページのメタのラベルを子タグ（最大3個＋`+N`）にし、チップを1色に。アイキャッチと関連記事カードも1色（`news` の見た目）に統一。
- `public/admin/config.yml`: タグの選択肢を新しい6個（音声・映像・ソフト紹介・ブラウザ拡張・VST・作り方）に変更。
- 既存の記事ファイル（`src/content/posts/*.md`）は変更していません。古いタグ（`後記`・`プラグイン`）はそのまま子タグのラベルとして表示されます。

### 再確認の結果

| 確認項目 | 結果 |
| --- | --- |
| 1440 / 390px でトップ（新着記事・つくったものの記事欄）、`/posts/`、`/tech/`、記事ページの前後写真 | 下の写真一覧のとおり撮影。レイアウト・寸法は維持 |
| ラベルに子タグが出る（一時的に複数タグの記事を1件ビルドして確認） | 一時記事 `tags: ["音声","映像","ソフト紹介","ブラウザ拡張","VST"]` をビルドし、トップ新着・トップ記事欄・`/posts/`・`/tech/`・記事ページのすべてで `音声` `映像` `ソフト紹介` `+2` の4ラベル（3個＋`+2`）を確認。**確認後に一時記事を削除して再ビルドし、commit していません**（下の `multi-tag-*.png` は確認時の写真） |
| タグが空の記事はラベルなし | 成功（`/posts/` と `/tech/` の空タグ記事に `.tags` なし） |
| 色が1色（`news` の見た目） | 成功。トップ新着カード背景 `rgb(208, 224, 238)`、`/posts/` カード背景 `rgb(208, 224, 238)`、`/tech/` カード背景 `rgb(208, 224, 238)`、記事ページのアイキャッチ・関連カード背景 `rgb(208, 224, 238)`、記事ページのチップ背景 `rgb(227, 238, 248)`・文字 `rgb(13, 79, 140)`。`.mad` `.plug` `.diary` `.news` クラスは全ページ0個 |
| トップの「記事」欄と `/tech/` が全記事を新しい順 | 成功。トップ記事欄は `aaaaa` → `aa` → `aaaaaaaaaa`（全記事から上位を表示）、`/tech/` は8件すべてを新しい順（`aaaaa`, `aa`, `aaaaaaaaaa`, `テストページ（表示確認用）`, `おしり2`, `おしり1`, `おしり`, `おしり3`） |
| トップの「動画」欄がニコニコ動画のデータだけ | 成功。動画欄内の `/posts/` リンクは0件、ニコニコのリンクは3件 |
| トップの「新着記事」は同じ仕組みで全記事の新しい順3件 | 成功。`aaaaa`, `aa`, `aaaaaaaaaa` の3件 |
| `public/admin/config.yml` のタグ選択肢 | 6個（音声・映像・ソフト紹介・ブラウザ拡張・VST・作り方）に変更済み |
| 1440 / 390px で横スクロールなし・コンソールエラーなし | 成功（`/`, `/posts/`, `/tech/`, 記事ページすべて `scrollWidth - clientWidth = 0`、エラー0） |
| `npm run build` | 成功（14ページ。一時記事削除後も再実行して成功） |

### 写真（1440px / 390px、変更前と変更後）

#### トップ「新着記事」（`#posts`）

| 幅 | 変更前 | 変更後 | 並べた写真 |
| --- | --- | --- | --- |
| 1440px | ![](write-editor-1/top-posts-before-1440.png) | ![](write-editor-1/top-posts-after-1440.png) | [compare-top-posts-1440.png](write-editor-1/compare-top-posts-1440.png) |
| 390px | ![](write-editor-1/top-posts-before-390.png) | ![](write-editor-1/top-posts-after-390.png) | [compare-top-posts-390.png](write-editor-1/compare-top-posts-390.png) |

#### トップ「つくったもの」（動画・記事・Scrapbox）

| 幅 | 変更前 | 変更後 | 並べた写真 |
| --- | --- | --- | --- |
| 1440px | ![](write-editor-1/top-pillars-before-1440.png) | ![](write-editor-1/top-pillars-after-1440.png) | [compare-top-pillars-1440.png](write-editor-1/compare-top-pillars-1440.png) |
| 390px | ![](write-editor-1/top-pillars-before-390.png) | ![](write-editor-1/top-pillars-after-390.png) | [compare-top-pillars-390.png](write-editor-1/compare-top-pillars-390.png) |

#### `/posts/`

| 幅 | 変更前 | 変更後 | 並べた写真 |
| --- | --- | --- | --- |
| 1440px | ![](write-editor-1/posts-before-1440.png) | ![](write-editor-1/posts-after-1440.png) | [compare-posts-1440.png](write-editor-1/compare-posts-1440.png) |
| 390px | ![](write-editor-1/posts-before-390.png) | ![](write-editor-1/posts-after-390.png) | [compare-posts-390.png](write-editor-1/compare-posts-390.png) |

#### `/tech/`

| 幅 | 変更前 | 変更後 | 並べた写真 |
| --- | --- | --- | --- |
| 1440px | ![](write-editor-1/tech-before-1440.png) | ![](write-editor-1/tech-after-1440.png) | [compare-tech-1440.png](write-editor-1/compare-tech-1440.png) |
| 390px | ![](write-editor-1/tech-before-390.png) | ![](write-editor-1/tech-after-390.png) | [compare-tech-390.png](write-editor-1/compare-tech-390.png) |

#### 記事ページ（`/posts/2026-12-08-test-page/`）

| 幅 | 変更前 | 変更後 | 並べた写真 |
| --- | --- | --- | --- |
| 1440px | ![](write-editor-1/post-before-1440.png) | ![](write-editor-1/post-after-1440.png) | [compare-post-1440.png](write-editor-1/compare-post-1440.png) |
| 390px | ![](write-editor-1/post-before-390.png) | ![](write-editor-1/post-after-390.png) | [compare-post-390.png](write-editor-1/compare-post-390.png) |

#### 一時的に複数タグの記事を入れて確認した写真（確認後削除・commit なし）

| トップ新着 | トップ記事欄 |
| --- | --- |
| ![](write-editor-1/multi-tag-top-newest-1440.png) | ![](write-editor-1/multi-tag-top-pillars-1440.png) |

| `/posts/` | `/tech/` | 記事ページ |
| --- | --- | --- |
| ![](write-editor-1/multi-tag-posts-1440.png) | ![](write-editor-1/multi-tag-tech-1440.png) | ![](write-editor-1/multi-tag-post-1440.png) |

### 気づいた点（修正3）

- トップ「記事」欄は、変更前の実装が `const plugPosts = posts.filter(...).slice(0, 6)` で候補を6件に絞ったうえ、テンプレートで大きい1件＋小さい2件の計3件を描画する作りでした。依頼シートの「今と同じ件数(6)」と寸法・レイアウト維持を両立させるため、候補の `slice(0, 6)` と表示テンプレート（3件）はそのままにし、全記事の新しい順に切り替えました。表示上の件数は変更前と同じ3件です。
- タグが空の記事は、変更前は「お知らせ」ラベルが出ていましたが、仕様どおりラベルなしになりました。そのためトップ新着・`/posts/` の一部カードではラベルが消えています。
- 既存記事の古いタグ（`後記`・`プラグイン`）は、そのまま子タグのラベルとして表示しています（既存記事ファイルは未変更）。
- `/tech/` は変更前に比べて全記事が出るようになり、カードの色も1色（`news` の見た目）に変わっています。

---

## やらないこと・このシートで対応していないこと

- GitHub API への実際のリクエスト、トークンの入力・保存は行っていません（テストはすべて `page.route` のモック）。
- 画像の貼り付け・アップロード（その2）、複数の下書き・プレビュー・公開前の確認（その3）、記事一覧の検索・並べ替え・削除とサイトの子タグ絞り込み（その4）は未実装です。
- `src/content/posts` へのテスト記事追加は一時確認のみで、commit 前に削除済みです。
- `../repo` には触れていません。push と main への反映はしていません。
