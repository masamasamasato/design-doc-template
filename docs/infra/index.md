# AWSのインフラ構成

記入例です。用途に合わせて、次のパターンから選びます。決済、パスキー、アカウント復旧は載せていません。

## 目次

- [1. ECSとRDS、画面はCloudFront](#1-ecsとrds画面はcloudfront)
- [2. サーバーレス（API GatewayとLambda、DynamoDB）](#2-サーバーレスapi-gatewayとlambdadynamodb)
- [3. 静的サイト（CloudFrontとS3）](#3-静的サイトcloudfrontとs3)
- [4. 非同期処理（SQSとEventBridge）](#4-非同期処理sqsとeventbridge)

## 1. ECSとRDS、画面はCloudFront

セッションやトランザクションを自前で持ち、コンテナでAPIを動かしたいときに選びます。ログインと商品のAPIを動かす例です。

![ECSとRDS、画面はCloudFront](構成図-drawio.svg)

リクエストは、図の中央を上から下へ流れます。

1. 利用者のリクエストは、Route 53 と CloudFront を通ります。画面は S3 から返します。S3 は CloudFront からだけ開けます。APIのリクエストは ALB へ回します。
2. ALB は、2つのアベイラビリティゾーン（AZ）のパブリックサブネットにまたがって置きます。各AZのAPIサービス（ECS Fargate）へ振り分けます。
3. APIは、セッションを ElastiCache に、利用者と商品を RDS に置きます。ログイン通知メールは SES で送ります。

図の左上はデプロイ（GitHub Actions）、右側は監視（CloudWatch、SNS）、下側は VPC の外のサービス（ECR、SES、Secrets Manager）です。

対象のAPI: [ログインAPI](../../apis/login/README.md)、[ログアウトAPI](../../apis/logout/README.md)、[商品詳細取得API](../../apis/get-product/README.md)、[商品一覧取得API](../../apis/list-products/README.md)、[商品検索API](../../apis/search-products/README.md)

<details markdown>
<summary>AI向け：この図の読み方と各要素の細部</summary>

この図だけの読み方です。箱と付箋の決まりは [図の書き方](../guide.md#構成図の書き方) にあります。

- 実線は通信の流れです。点線は付随する関係です。AWS WAF は CloudFront に付けた防御、ACM は CloudFront と ALB に付けた証明書を表します。
- 2つのAPIからの線は「両APIからの通信（合流）」で合流し、ElastiCache、RDS へ分かれます。片方のAPIだけがDBを使う、とは読みません。
- 外へ出る線は、APIから同じAZの NAT Gateway を通ります。2つの NAT Gateway からの線は VPC の左右を下り、「外向きの通信（合流）」で合流して、ECR、SES、Secrets Manager へ分かれます。
- APIから CloudWatch Logs への線は、交差を避けるため省きます。
- GitHub Actions から ECR への線はデプロイです。CloudWatch Alarm の通知先は SNS で、SES にはつながりません。
- 図では、セキュリティグループと VPC エンドポイントを省きます。決済サービス（外部）、決済通知の受け口、通知の署名の秘密も載せていません。

各要素の細部です。

- Route 53: 例：`www.example.com`。
- S3（静的画面）: CloudFront からだけ開けます（OAC）。直接のURLでは開けません。例：`login.html`。
- NAT Gateway: AZごとに1つ、そのAZのパブリックサブネットに置きます。そのAZのAPIが ECR、SES、Secrets Manager へ出るときに使います。
- ECS Fargate（APIサービス）: 各AZのプライベートサブネットに1つずつ置きます。例：`POST /sessions`、`GET /products/search`。
- ElastiCache: セッションの有効期限（TTL）は、ログインから例：24時間です。切れたら、もう一度ログインします。ログインの失敗回数とロックも置き、TTL は例：15分です。プライマリは `ap-northeast-1a`、レプリカは `ap-northeast-1c` です。
- RDS: 例：メールアドレス `masato@example.com`、商品 `product_1001`。プライマリは `ap-northeast-1a`、スタンバイは `ap-northeast-1c` です。
- Secrets Manager: DBパスワードを置きます。決済通知の署名の秘密も実際はここに置きますが、図には載せていません。値はコード、ログ、図に出しません。VPC の外（AWSクラウド内）に置き、APIからは NAT 経由で取ります。
- CloudWatch Logs: 両APIのログを集めます。パスワードは出しません。
- SES: VPC の外（AWSクラウド内）に置き、NAT 経由で使います。送信に失敗しても、ログインは成功のままです。
- Amazon SNS: 例：5xx が増えたら、開発者にメールや Slack で知らせます。
- AZ: `ap-northeast-1a` と `ap-northeast-1c` の2つです。

</details>

## 2. サーバーレス（API GatewayとLambda、DynamoDB）

アクセスの波が大きく、サーバーを常時起動したくないときに選びます。キーで引くデータが中心のAPIに向きます。

![サーバーレス（API GatewayとLambda、DynamoDB）](サーバーレス-drawio.svg)

## 3. 静的サイト（CloudFrontとS3）

画面だけを配信するときに選びます。APIがないときや、APIは別の構成に任せるときに使います。

![静的サイト（CloudFrontとS3）](静的サイト-drawio.svg)

## 4. 非同期処理（SQSとEventBridge）

時間がかかる処理を、受け付けのあとで実行したいときに選びます。APIは受け付けだけを返し、後段で処理します。

![非同期処理（SQSとEventBridge）](非同期処理-drawio.svg)
