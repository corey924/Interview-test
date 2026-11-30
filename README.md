# 15 分鐘面試實作室

整個資料夾可直接複製到有 Python 3.11+ 的主機。採用 Python 標準函式庫與靜態網頁，免 npm、pip、GPU 或本機模型。未指定模型時使用規則式助手，可走完流程。正式評量 Agent 協作時請接上真實模型。Windows 可執行：

~~~powershell
.\start.ps1
~~~

開啟終端機列出的面試官入口，建立場次，複製候選人連結到另一個分頁。每個場次使用獨立的候選人與面試官憑證。面試官請保留自己的分頁或網址。候選人免登入，也不需要安裝模型。

兩部電腦在同一個受信任區網時，用 `.\start.ps1 -Lan -Port 8766` 啟動，將入口中的 127.0.0.1 換成主機的區網 IP 後再開啟；複製產生的候選人連結。需要網路與主機防火牆允許該埠。跨網路面試需部署到雙方可達的 HTTPS 主機或透過既有 VPN。邀請連結持有人可操作該場次，可在同一裝置重新整理續作。

## 一場試跑

1. 候選人開啟連結後，兩題共用 15 分鐘，以 JavaScript 與同一份商品搜尋契約作答。
2. 後端題在瀏覽器的獨立 Worker 執行 API handler。調整 cases.json 的商品、請求或預期結果後，按「執行驗證」核對 items 與 total。
3. 第 6 分鐘只提醒。候選人可提早切題；面試官也可要求切題，候選人頁會送出目前作答後切換。請保持作答頁連線。
4. 前端以獨立模擬 API 重播客服操作，顯示輸入、列表與請求紀錄。執行驗證可比較兩種回傳順序。
5. 交卷或逾時後由面試官填寫兩端證據與兩項評級，下載 JSON 留存。場次保存在記憶體，重啟前請下載。視訊及螢幕分享沿用原會議工具。
## 跨平台與遠端模型

macOS、Linux、Windows 均可執行 `python server.py`（依系統也可使用 python3）。服務會印出管理入口。跨主機啟動用 `python server.py --bind 0.0.0.0 --port 8765`。單機單程序保存記憶體場次。

正式面試可沿用組織的 OpenAI 相容 API。以下為 PowerShell 範例，模型名稱請改為該服務實際提供的名稱：

~~~powershell
$env:INTERVIEW_API_BASE = "https://model.example.org/v1"
$env:INTERVIEW_MODEL = "your-model"
$env:INTERVIEW_API_KEY = "your-key"
.\start.ps1
~~~

金鑰僅由後端讀取。Linux/macOS 可用相同名稱的環境變數。只指定模型名稱時，預設連到本機 Ollama 的相容端點。所有事件時間與匯出採台北時間 yyyy-MM-dd HH:mm:ss，倒數為剩餘分秒。

