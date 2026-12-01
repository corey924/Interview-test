# INFRA-001｜部署拓撲與執行設定

| 項目 | 內容 |
| --- | --- |
| 版本 | v0.1 |
| 快照日期 | 2026-11-30 |
| 狀態 | 現行 |
| 範圍 | 本機與跨主機存取、模型服務及場次資料留存。 |

## 部署拓撲

一台主機執行單一 Python HTTP 服務，從同一位址提供靜態網頁、Worker 程式及場次 API。面試官與候選人透過各自的瀏覽器連線，候選人的程式在其瀏覽器執行。設定模型時，由 Python 服務連到選用的 OpenAI 相容端點。執行環境需求以[專案 README](../../README.md)為準，模組與資料流見 [SA-001](../analysis/SA-001_system-overview.md)。

## 啟動與存取

| 情境 | Windows PowerShell | 直接執行 Python | 存取方式 |
| --- | --- | --- | --- |
| 同一台主機試跑 | `.\start.ps1` | `python server.py` | 預設監聽 `127.0.0.1:8765`。同機可用不同分頁分別開啟面試官與候選人連結。 |
| 受信任區網 | `.\start.ps1 -Lan -Port 8766` | `python server.py --bind 0.0.0.0 --port 8766` | 監聽所有 IPv4 介面。瀏覽器使用主機的區網 IP 與指定通訊埠。 |

依環境可使用 `python3`。啟動方式與選項以 [start.ps1](../../start.ps1) 和 [server.py](../../server.py) 為準。

- **區網**　終端機會印出含 `127.0.0.1` 的管理入口。先將網址中的主機改成區網 IP，再開啟入口建立場次，並分享頁面產生的候選人連結。候選人連結沿用面試官當前頁面的通訊協定、主機與通訊埠。主機防火牆與網路路徑須允許所用通訊埠。[邀請連結產生方式](../../app.js)
- **跨網路**　使用雙方可達的 HTTPS 入口或既有 VPN。Python 入口本身提供 HTTP。採 HTTPS 時，由部署環境終結 TLS，再將頁面與 API 請求轉送至同一服務程序。透過 VPN 時，使用雙方可達的 VPN 位址或主機名稱。以實際可達的入口建立場次，並只分享候選人連結。管理入口及面試官場次連結各有對應操作權限。[場次權限](../spec/SPEC-001_session-lifecycle.md)

正式部署的主機、網域、TLS 終結方式及 VPN 設定 `[unverified]`。

## 模型服務設定

設定由啟動服務的環境提供。本機 Ollama 使用 `/api/chat`，自訂的 OpenAI 相容端點使用 `/chat/completions`。[模型呼叫程式](../../server.py)

| 設定 | 用途與預設行為 |
| --- | --- |
| `INTERVIEW_MODEL` | 本機端點預設使用 `gemma4:e2b`。自訂端點需同時指定模型，未指定時使用規則式助手。Windows 可用 `-Model` 選用其他模型。 |
| `INTERVIEW_API_BASE` | OpenAI 相容 API 的基底網址，包含服務要求的版本路徑。未設定時使用 `http://127.0.0.1:11434/v1`，此位址指向 Python 服務所在主機。 |
| `INTERVIEW_API_KEY` | 模型服務要求驗證時設定。伺服器讀取後作為 Bearer 憑證送出。 |

Windows 可用 `-Rehearsal` 指定規則式助手，直接啟動 Python 時可用 `--rehearsal`。使用外部模型時，作答程式、案例與同題近期對話會由伺服器送至該服務。[Agent 資料流](../analysis/SA-001_system-overview.md#資料流)

## 單程序記憶體儲存限制

- 場次憑證、作答、事件與評分都在單一 Python 程序記憶體。重啟或程序結束會清除場次，原連結隨之失效。
- 多個服務程序各自保存場次。面試官與候選人的請求須到達建立該場次的程序。現行部署以單程序為範圍。
- 評分完成後，由面試官下載 HTML 報告或 JSON 紀錄留存。HTML 可在服務關閉後離線開啟，下載檔不作為場次還原來源。[評分與匯出](../spec/SPEC-001_session-lifecycle.md#評分與匯出)

Windows 啟動腳本以 Python launcher 選擇 3.15 系列；本機安裝與驗證使用 CPython 3.15.2 正式版。
