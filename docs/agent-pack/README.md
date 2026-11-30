# Invic 專案入口（給接手的 agent）

快照：2026-11-30，`main` 在 commit `4a66288`，和 GitHub 上的 `origin/main` 一樣。
這份只放連結和一張地圖；細節都在連結的文件裡，不重抄。

## Invic 是什麼

macOS 26+ 的筆記 App：在 Excalidraw 畫布上寫筆記，選起來按 AI，Claude 直接在畫布上改，或在旁邊畫表格、圖表、心智圖。
AI 用使用者自己已登入訂閱的 Claude Code（Agent SDK），不需要 API 金鑰；語音轉文字用 OpenAI 相容的 STT API。
開源，個人專案；第 1–9 部分都做完、CI 綠燈，剩下的主要是在真的 Mac 上看畫面和幾個 bug（見交接筆記最上面）。

## 連結

| 什麼 | 連結 |
|---|---|
| Repo（公開） | <https://github.com/TingGeorge/better-ai-note> |
| Figma 設計（畫面唯一的來源，要登入） | <https://www.figma.com/design/5DfsHafSo4iqhnIUUlmVWN/Untitled?node-id=0-1>，頁面 `App`；`Archive` 頁是舊的 |
| CI（GitHub Actions，macOS 26 / 27） | <https://github.com/TingGeorge/better-ai-note/actions> |

repo 裡的文件（先讀交接筆記）：

| 順序 | 文件 | 內容 |
|---|---|---|
| 1 | [docs/handoff.md](https://github.com/TingGeorge/better-ai-note/blob/main/docs/handoff.md) | **最重要。** 做到哪、還沒驗證什麼、等使用者決定的事、實測過的事實、雲端和 Mac 的差別、CI。只有最上面「先看這裡」是最新的，下面的段落是各天的紀錄 |
| 2 | [CLAUDE.md](https://github.com/TingGeorge/better-ai-note/blob/main/CLAUDE.md) | 專案規則：資料夾分工、檢查指令、寫程式的規則 |
| 3 | [docs/AI筆記App_概念文件.md](https://github.com/TingGeorge/better-ai-note/blob/main/docs/AI筆記App_概念文件.md) | 這個 App 要做什麼 |
| 4 | [docs/AI筆記App_技術架構.md](https://github.com/TingGeorge/better-ai-note/blob/main/docs/AI筆記App_技術架構.md) | 技術選擇 |
| 5 | [docs/architecture.html](https://github.com/TingGeorge/better-ai-note/blob/main/docs/architecture.html) | 整個 App 的元件、流程、畫面、已決定和未決定的（HTML，讀原始碼或用瀏覽器開） |
| 6 | [docs/backend-architecture.html](https://github.com/TingGeorge/better-ai-note/blob/main/docs/backend-architecture.html) | 後端：模組和檔案、`/generate` `/transcribe` 的格式、錯誤種類、記憶、啟動設定、log（HTML） |
| 7 | [docs/figma/README.md](https://github.com/TingGeorge/better-ai-note/blob/main/docs/figma/README.md) | 從 Figma 匯出的尺寸、顏色、字型、22 個畫面的 PNG：拿不到 Figma 時用這個 |
| — | [README.md](https://github.com/TingGeorge/better-ai-note/blob/main/README.md) | 專案簡介和資料夾樹 |

## 地圖：資料在哪

| 東西 | 位置 | 雲端 agent 拿得到嗎 |
|---|---|---|
| Swift 外殼（視窗、選單、開存檔、啟動伺服器、設定、錄音） | `mac/` | 讀得到；只有 macOS 能 build |
| 網頁：畫布和所有畫面（React + Excalidraw） | `web/src/`，測試 `web/test/` | 可以 build、測試 |
| 後端（Bun + Claude Agent SDK + 畫布工具） | `server/src/`，測試 `server/test/` | 可以測試（假的模型） |
| 給模型的提示詞 | `server/prompts/*.txt` | 可以 |
| 網頁和外殼之間的訊息約定 | `mac/Sources/ExcalidrawApp/CanvasController.swift` 最上面的註解 | 可以 |
| 架構圖的原始檔 | `docs/excalidraw/*.excalidraw` | 可以 |
| 畫面截圖、Figma 匯出 | `docs/images/`、`docs/figma/` | 可以 |
| 實驗程式（結果寫在檔案開頭） | `docs/experiments/` | 可以 |
| 放棄的方向（iPad、獨立伺服器） | `docs/archive/` | 可以，但已過時 |
| CI 設定 | `.github/workflows/ci.yml` | 可以 |
| Figma 原檔、「缺少的畫面」提案頁 | Figma | 多半不行（要登入）；用 `docs/figma/` |
| 每份筆記的記憶 `memory.jsonl`、使用者的 log 和設定 | 使用者 Mac 的筆記資料夾、`~/Library/Application Support/Invic/` | 不行 |
| build 出來的 App | `build/Invic.app`（不在 git）；CI 的 artifact `Invic-macOS.zip` | 只有 CI artifact |

## 怎麼接起來

```text
使用者選取 → 按 AI → 網頁 (web/, WKWebView)
  → postMessage → Swift 外殼 (mac/)
  → HTTP /generate（127.0.0.1 + token）→ Bun 伺服器 (server/, 包在 App 裡)
  → Agent SDK → 使用者的 Claude Code → Claude 模型
  → Claude 呼叫畫布工具 (server/src/canvas/) → socket → 網頁的草稿
  → 做完一次套上畫布；這輪對話寫進筆記資料夾的 memory.jsonl

語音：外殼錄音 → /transcribe → STT API → 文字放進輸入框 → 使用者確認 → /generate
```

## 在雲端做事要知道的

- 雲端不能 build Mac App、不能叫真的 Claude、不能開真的 App；見交接筆記「環境 → 雲端和使用者的 Mac 不一樣的地方」。
- 檢查指令在 `CLAUDE.md` 的「Checks」。
- 寫成「沒驗證」的不要當成已完成；沒跑過的不要說通過。
- 使用者看中文（繁體），先看圖再看字；後端是他最細看的部分。
- 不要 push、不要開 PR、不要改 repo，除非使用者叫你做。
