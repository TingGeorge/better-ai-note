# Invic（AI 筆記 App）

在 Mac 的畫布上寫筆記，把內容選取起來按 AI 按鈕，AI 直接在畫布上幫你改，或在旁邊加上表格、圖表、心智圖。

開源：後端包在 App 裡，用量算在你自己的 Claude 訂閱上（要先裝好並登入 Claude Code）。

這是開發用的倉庫，保留完整的開發過程（設計文件、計畫、交接筆記、實驗、影片專案）。要下載和使用 App，請看整理過的 [note-with-ai](https://github.com/TingGeorge/note-with-ai)。

## 影片

[![Invic 發佈影片（60 秒）](docs/images/launch-film.jpg)](https://youtu.be/0Wc2_lO0Euo)

## 文件

- [概念文件](docs/AI筆記App_概念文件.md)：這個 App 要做什麼
- [技術架構](docs/AI筆記App_技術架構.md)：技術選擇
- [架構圖](docs/architecture.html)：App 的元件、流程和畫面（用瀏覽器開）
- [後端架構](docs/backend-architecture.html)：伺服器的模組、請求格式、記憶和設定（用瀏覽器開）
- [畫面設計](https://www.figma.com/design/5DfsHafSo4iqhnIUUlmVWN/Untitled?node-id=0-1)：Figma 上的完整畫面
- [archive](docs/archive/)：放棄的 iPad 與獨立伺服器方向，留作紀錄

## 資料夾

```text
ai-note-app/
├── docs/                          文件和圖
│   ├── AI筆記App_概念文件.md
│   ├── AI筆記App_技術架構.md
│   ├── architecture.html
│   ├── backend-architecture.html
│   ├── handoff.md                 交接筆記：做到哪、還沒驗證什麼
│   ├── archive/                   過時的文件，留作紀錄
│   ├── excalidraw/                架構圖的原始檔
│   ├── experiments/               實驗程式（結果寫在檔案開頭）
│   ├── figma/                     從 Figma 匯出的畫面和尺寸
│   └── images/                    畫面設計的截圖
├── server/                        Bun 後端
│   ├── src/
│   │   ├── index.ts               入口：檢查 token、把請求分派給模組
│   │   ├── generate/              模組：/generate
│   │   │   ├── index.ts           主檔：一次 AI 請求的流程
│   │   │   ├── request-body.ts    檢查請求的內容
│   │   │   ├── prompt.ts          組提示詞（規則 + 使用者的話 + 截圖）
│   │   │   ├── agent.ts           啟動 Agent、接上畫布工具、檢查工具清單
│   │   │   ├── respond.ts         寫 log、回應
│   │   │   └── types.ts           共用的型別
│   │   ├── memory/                模組：每份筆記的記憶（筆記資料夾裡的 memory.jsonl）
│   │   │   ├── index.ts           主檔：打開記憶；一輪做完，需要就壓縮
│   │   │   ├── store.ts           讀寫 memory.jsonl（SDK 的儲存轉接器）
│   │   │   ├── rounds.ts          切成一輪一輪、看上下文多大、決定留幾輪
│   │   │   └── summarizer.ts      叫 Haiku 寫新摘要
│   │   ├── canvas/                模組：六個畫布工具，連著 App 的 socket
│   │   │   ├── index.ts           主檔
│   │   │   ├── tools.ts
│   │   │   └── app-socket.ts
│   │   ├── transcribe/            模組：/transcribe
│   │   │   ├── index.ts           主檔
│   │   │   ├── stt.ts             叫 STT API
│   │   │   └── respond.ts         寫 log、回應
│   │   ├── claude-code.ts         Agent 和 Summarizer 共用的 Claude Code 啟動設定
│   │   └── log.ts                 Response log
│   │                              （每個檔旁邊有 *.test.ts）
│   ├── prompts/                   給模型的提示詞文字檔
│   ├── package.json
│   ├── bun.lock
│   ├── tsconfig.json
│   └── .env.example               手動跑伺服器時的設定範本（複製成 .env）
├── mac/                           Mac App 外殼（Swift；以 excalidraw-mac 為基礎，App 叫 Invic）：視窗、選單、開檔存檔、啟動伺服器、設定、Claude Code 檢查、錄音
├── web/                           畫布和所有畫面（React + Excalidraw；以 excalidraw-mac 為基礎；用 Bun 安裝，build 和測試要 Node）
├── scripts/build-app.sh           把 web/、mac/ 和編好的伺服器包成 build/Invic.app
├── THIRD_PARTY_NOTICES.md         第三方軟體的授權（web 的 build 產生）
├── .gitignore
├── LICENSE
└── README.md
```

規則：每個模組資料夾只有一個主檔 `index.ts`，其他檔案是它的小幫手；別的模組只能引用主檔。

## 跑伺服器

需要 [Bun](https://bun.sh)。

```bash
cd server
cp .env.example .env    # 然後填入 ACCESS_TOKEN
bun install
bun run dev
```

檢查：

```bash
bun test          # 畫布的測試要先 build web/（cd web && bun run build），並要有 Chromium（或設 PW_CHROMIUM）
bun run typecheck
```

手動跑時伺服器聽 `127.0.0.1:3000`。平常不用手動跑：它被編成單一程式包進 Mac App，由 App 啟動並給它設定。
