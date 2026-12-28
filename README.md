# 介護保険最新情報 X 自動投稿

厚生労働省の掲載ページを10分間隔で監視し、新しいVol.番号を公式X APIで投稿するシステムです。

## 1. X側の設定

1. https://developer.x.com/ のDeveloper Consoleでアプリを作成し、クレジットを購入します。
2. User authentication settings で OAuth 2.0 を有効化します。アプリの種類は機密クライアント（Web App / Automated App or Bot）、権限は読み取りと書き込みを選択します。
3. Callback URL に http://127.0.0.1:8765/callback を登録します。Website URLには自分のサイト等を登録します。
4. OAuth 2.0 Client ID と Client Secret を控えます。
5. Node.js 24以降があるPCでこのフォルダを開き、PowerShellで次を実行します。

```powershell
$env:X_CLIENT_ID = Read-Host 'Client ID'
$env:X_CLIENT_SECRET = Read-Host 'Client Secret' -MaskInput
node bot.mjs authorize
```

表示されたURLをブラウザで開いて投稿先のXアカウントで認証します。認証後、ブラウザに接続エラーが表示されてもアドレスバーのURLをコピーし、PowerShellの入力欄に貼り付けます。コードの有効期限が短いため、すぐに貼り付けてください。認証に成功すると token.enc が生成され、TOKEN_KEY が表示されます。Client Secret と TOKEN_KEY を他人に共有しないでください。

## 2. GitHub側の設定

1. GitHubでリポジトリを作成します。標準のGitHub-hosted runnerを無料で使用するなら公開リポジトリを選びます。非公開を希望する場合は実行頻度と無料枠を確認してください。
2. bot.mjs、token.enc、.github/workflows/monitor.yml、README.md をリポジトリのデフォルトブランチに配置します。GitHubのWeb画面で .github/workflows/monitor.yml を作成する場合は、Add file > Create new file でファイル名を入力し、本ファイルの内容を貼り付けます。
3. Settings > Secrets and variables > Actions > New repository secret で次の3件を登録します。

| Secret名 | 内容 |
| --- | --- |
| X_CLIENT_ID | OAuth 2.0 Client ID |
| X_CLIENT_SECRET | OAuth 2.0 Client Secret |
| TOKEN_KEY | 認証時に表示された暗号鍵 |

4. Settings > Actions > General でActionsを有効にし、デフォルトブランチへのActionsからのコミットを許可します。
5. Actions > 介護保険最新情報 > Run workflow を実行します。初回はサイトの現時点のVol.番号を記録して監視を開始します。
6. 次回以降は新着のみ自動投稿します。Actionsの実行結果を確認できます。GitHubによる定期実行は混雑時に遅延する場合があります。公開リポジトリで60日間アクティビティがない場合、定期実行が停止することがあります（Actions画面で再有効化）。

## 仕様

- 日本の元号日付を西暦に変換。掲載ページ記載の通知日を使用します。
- 新着が複数ある場合はVol.番号の古い順に投稿。
- 通常投稿の長さを超える件名は末尾を省略しPDF URLを添付。
- 状態と投稿IDを state.json に保存し、GitHubにコミット。
- OAuthトークンはAES-256-GCMで暗号化し、有効期限が切れた際に更新・保存します。長期停止などで認証が切れた場合は再認証します。
- 投稿直前に pending を保存します。タイムアウト等で結果不明のまま停止した場合は重複を避けるため停止します。X上で投稿済みなら state.json の seen に該当Vol.番号を追加、未投稿なら追加せず、pending を null に編集して再実行してください。
- 動作確認（投稿なし）は node bot.mjs preview。

## 費用

X公式APIは従量課金です。URL付き投稿の公式料金は1件$0.20です。X側で利用上限を設定できます。
料金: https://docs.x.com/x-api/getting-started/pricing
認証: https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token
GitHub料金: https://docs.github.com/en/billing/concepts/product-billing/github-actions
