<!--
PRタイトルは、何をどう変えたかを日本語で書く。例：公開時に本人確認を追加
fix、feat、chore などの接頭辞は付けない。
変えたファイルの一覧は書かない。Actions が追記・修正・削除に分けてコメントで出す。
本文は scripts/check-pr-body.py が確かめる。
-->

## 概要

<!--
2行まで。1行でもよい。
1行目: 何をどう変えたか。例：公開APIに本人確認の検証を足す
2行目: なぜか、読む人への影響。例：本人確認前の公開を防ぐため。公開APIの処理詳細に、失敗する場合の手順が1つ増える
補足や具体例は、下の閉じた details に入れる。
-->

## 判断してほしい点

<!--
番号付きで1行ずつ書く。例：1. ロックの期間を15分にしてよいか
ないときは「なし」と書く。
-->

<details>
<summary>前と後の例</summary>

<!-- 例：前「本人確認がなくても公開できる」→ 後「本人確認がないと 403 NOT_VERIFIED」 -->

</details>

<details>
<summary>自分で決めたこと</summary>

<!-- 1つずつ箇条書きで。理由も短く書く。 -->

</details>

<details>
<summary>確かめたこと</summary>

- [ ] 深さ3（サービスメソッド）より細かいロジックを書いていない
- [ ] 図は draw.io の `.drawio` で書き、SVG は `drawio-svg.yml` が作ったものにした（Mermaid は使わない）
- [ ] draw.io を変えた場合は、変更前と変更後のスクリーンショットをこの中に貼った
- [ ] `mkdocs build --strict` が通った
- [ ] CommonMark で変換して、生の `**` が0個だった

</details>

<details>
<summary>関連する設計</summary>

<!-- apis/<名前>/ や docs/business/<名前>/ へのパスを書く。 -->

</details>
