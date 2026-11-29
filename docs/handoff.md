# 交接筆記

更新：2026-11-28（第 1–8 部分寫完之後）；2026-11-29 加了 AI 失敗的原因代碼，同一天改成照 Claude Code 自己的 `api_error` 判斷用量上限，之後又照審查修正了這個規則、加了 `needs_credits`、log 每一行加了 Claude Code 的版本；之後 `needs_credits` 會馬上壓縮記憶，所以又有 Try Again。給接手的人（或壓縮後的 Claude）看：現在做到哪、還沒驗證什麼、要使用者決定什麼、設計文件裡沒有的東西。

## 先看這裡：2026-11-30 早上的進度

main 在 `a0bb97f`，CI 在 macOS 26 和 27 全綠（run 46301608353）。`build/Invic.app` 是這一版，使用者的 Mac 上跑的就是它。

**這一晚做完、推上 main 的**（細節在下面各自的段落）：
- CI：real-app 和 web 的紅燈修好；開機閃 Home、字型（打開筆記用備用字、AI 量錯字寬）兩個真 bug 修好。
- STT 網址：基礎網址、完整端點、帶 `?api-version=` 的都接受。
- 語音轉換中：麥克風變轉圈、提示字掃光、文字淡入（Figma「缺少的畫面」V1b）。
- 提示詞：問題答在畫布上，回覆只說放在哪；每個請求最後附 `prompts/reminder.txt`；取消的請求不接著做、不再提起。
- AI 的虛線框：請求開始時不猜位置，AI 畫下第一筆才出現並跟著長大；做完沒完整露出就最少量地移過去（Figma 頁「AI placeholder follows the result」）。
- 設定的 API base URL、Model 欄位：單行，太長時可以橫向捲動。
- AI 輸入框：會換行、最多長到 5 行再捲動；有選東西時往下長，沒選時往上長；Enter／⌘Enter 送出，Shift／⌥Enter 換行（Figma 頁「AI input grows」）。
- `diagnostics` 多了 `devicePixelRatio`、`canvasBackingRatio`、`visibilityState`（查字糊用）。

**等使用者回來一起做（要用全螢幕操作，需要他按允許）：**
- 在真的 App 裡看：輸入框長高（含 ⌥Return 在 WKWebView 裡有沒有被 macOS 先攔走）、設定欄位貼長網址時的捲軸、語音轉換中的轉圈和掃光。
- 用一個真的 AI 請求確認取消過的請求不會被拿出來講（花一次額度，先問他）。
- 重新 build 的 App 第一次讀鑰匙圈時 macOS 會跳 SecurityAgent，要他按允許。

**還沒解決：畫布上的字靜止時變糊。** 使用者說打開筆記、加東西之後，或放著一陣子不碰，字會變糊（移動時糊是刻意的）。Codex 讀程式碼推的原因（沒證實）：
1. 雙指縮放用的 `shouldCacheIgnoreZoom` 被讀進來的筆記寫回 `true`，或 `gesturestart` 後沒有 `gesturechange` 時計時器沒啟動（`bridge.ts` 的 `loadSceneJson`、`pinchZoom.ts`）。
2. 打開時自動縮放到比較小。
3. 字型超過 3 秒才載好，沒觸發重畫。
4. 換螢幕倍率時 Excalidraw 的文字快取沒更新。

2026-11-30 讀到的當下狀態是 `zoomFromCache: false`，所以「放著就變糊」可能是 WebKit 在視窗不在前景時丟掉了畫布的清晰版本。下一步：使用者看到糊時，用 `node web/test/bridge-call.mjs "$HOME/Library/Application Support/Invic/bridge.sock" diagnostics` 讀 `canvasBackingRatio` 對 `devicePixelRatio`、`zoomFromCache`、`visibilityState`，確定是哪一種再修（多半是視窗重新看得到時叫畫布重畫或清文字快取）。這是機制性的修改，這週可以交給 Codex。

**使用者決定不做的（不要再提）：** 多視窗；File 選單裡 macOS 自己加的「Close All」。

**這週的分工（只到 2026-12-06）：** 見記憶 `codex-task-routing`。

設計在這幾份，這份筆記不重複細節：

- [architecture.html](architecture.html)：整體、畫面、已經決定和還沒決定的、實測過的。
- [backend-architecture.html](backend-architecture.html)：後端的模組和檔案、`/generate` 和 `/transcribe` 的格式、錯誤種類、Agent 的選項、記憶、啟動設定、log、驗證到哪裡。2026-11-28 照做出來的程式改寫過。
- [AI筆記App_技術架構.md](AI筆記App_技術架構.md)、[AI筆記App_概念文件.md](AI筆記App_概念文件.md)。
- 網頁和外殼之間的訊息（`set_shell_state`、`aiSend`、`voiceStart`…）：`mac/Sources/ExcalidrawApp/CanvasController.swift` 最上面的註解。
- 兩個 HTML 頁面原本是用不在 repo 裡的腳本產生的：要改就直接改 HTML，圖的原始檔在 `docs/excalidraw/`。2026-11-28 直接在 HTML 裡改了幾個圖上的字，原始檔沒跟著改（頁尾有寫是哪幾個）。
- Figma（畫面的唯一來源）：<https://www.figma.com/design/5DfsHafSo4iqhnIUUlmVWN/Untitled?node-id=0-1>，file key `5DfsHafSo4iqhnIUUlmVWN`，`App` 頁，22 個畫面：Home 2、Canvas 側邊欄關 10、Canvas 側邊欄開 2、Settings 3、Setup check 5，加元件和設計變數。兩個 Archive 頁是舊版，不要照它們做。另有 agent 畫的「缺少的畫面」頁（見「要使用者決定的事」）。匯出的尺寸、元件、圖示在 `docs/figma/`。

- Biome（2026-11-28）：`web/`、`server/` 用 Biome 排版和檢查（根目錄 `biome.json`，4 空白縮排）；`bun run check`。改縮排的那次 commit 記在 `.git-blame-ignore-revs`，要在 blame 裡略過它：`git config blame.ignoreRevsFile .git-blame-ignore-revs`。要人判斷的 lint 規則（`useBlockStatements`、`noExplicitAny` 等）設成 warn。2026-11-29 清到 0：能讓程式更清楚的直接改（大括號、`type="button"`、`const`、型別、拿掉 `!`），其他在 `biome.json` 放窄的設定（`biome.json` 不能寫註解，理由寫在這裡）：`useNamingConvention` 關掉 `strictCase`（`sttBaseURL`、Excalidraw 的 `excalidrawAPI`），物件和型別的屬性名稱可以是 snake_case／CONSTANT_CASE（物件還可以 PascalCase），因為它們照外面定的名字（MCP 工具和 bridge 訊息名、SDK／API 的 JSON 欄位、和 Mac 共用的錯誤代碼、環境變數、HTTP 標頭）；`noExcessiveCognitiveComplexity` 上限 25（原本 15，被抓的大多 16–21、從上讀到下就懂；遠超過的 5 個（34–254）和 `polishShortcuts`（把 `forEach` 改成迴圈後 28）用 `biome-ignore` 寫理由）；CSS 關掉 `noImportantStyles`（每個 `!important` 都是蓋 Excalidraw 的 `!important`，或蓋我們自己的動畫：換主題、Reduce Motion）和 `noDescendingSpecificity`（被抓的是寫在更具體的 `:active` 規則後面的基本規則；更具體的那條不管順序都贏）；測試（`server/test`、`web/test`）關掉 `noNonNullAssertion` 和 `useDomNodeTextContent`（UI 測試要的是畫面上看到的字，`innerText`）。hook 的 dependency 一個都沒改，刻意不完整的都加了 `biome-ignore` 和理由。

## AI 輸入框會換行、會長高（2026-11-30，只改 `web/`，使用者核准；Figma「AI input grows」G1–G3）

- 輸入框從 `<input>` 改成 `<textarea>`：長字自動換行，從 1 行長到 5 行（44 → 116 px），再多就在框裡捲（系統捲軸）。一行時和以前一模一樣。高度每打一行直接變，沒有動畫（Reduce Motion 也一樣）。
- **長的方向**：在選取下面時上緣不動、往下長，選取一直看得到；碰到畫布下緣（留 16 px）才改成往上長。沒選東西時置中在下面，下緣不動、往上長。下面的提示照輸入框真的高度避開它。
- **按鍵**：Enter（和 ⌘Enter）送出，Shift+Enter 和 ⌥Enter 換行（Mac 上 Return 送出的欄位都這樣）；選字（中文、日文）時按 Enter 不送出。貼上的文字保留換行，送出時照原樣；換行後用語音輸入，換行會留著、前面不加空白。下面的提示只有真的和輸入框重疊（左右也重疊）時才移到輸入框上面。chip 留在第一行左邊，麥克風和送出按鈕對齊最後一行。輸入框空的時 ⌘Z 照舊給畫布（`bridge.ts` 的 `isEmptyAiField` 改認 textarea）。
- **沒驗證**：WebKit／真的 App 裡的樣子（換行寬度、捲軸、選字），只在無頭 Chromium 跑過。

## AI 的載入框跟著 AI 畫的東西走（2026-11-30，只改 `web/`，使用者核准）

- **為什麼改**：以前請求一開始就在交給 AI 的元素下面 33 px 畫一個固定 362×180 的虛線框，那是 AI 還沒決定前的猜測。真的 App 測試裡 AI 把一個很大的說明框放在圖的右邊，和下面的小框對不上；結果只有完全在畫面外時才捲過去，一半在畫面裡的會被切掉。使用者看到後核准了下面的做法。Figma 由另一個 agent 同時在畫，匯出在 `docs/figma/ai-placeholder/`（P1–P3，這次沒加進 git）：P1 是改之前的「一開始在選取下面」，已經不用；框貼齊結果的範圍（P2）和結束時只捲需要的距離（P3）照著做了。
- **載入框**：請求開始時不再有框（「AI is working…」和交出去元素上的遮罩照舊）。草稿裡第一次有新增或改過的元素時，框在那些元素的畫面範圍淡入（貼齊，不留空）（`--dur-fast`），之後範圍變大時約 220 ms ease-out 跟過去（`--dur-panel`，要的是約 250 ms，最接近的 token）；拖曳、縮放畫布、開關側邊欄時直接跟著，不滑。Reduce Motion：直接跳。只刪除（連帶改到鄰居的 `boundElements`、綁定、`frameId`）不算結果，什麼都沒畫的請求不會出現框。框不擋操作（`pointer-events: none`）、半透明。框小於 80×180（放不下狀態列和四條橫條）時只留底色、虛線和掃光；直線至少 4 px 寬／高。量範圍時用整個草稿，所以只改箭頭上的字時，字照箭頭放的位置量。虛線改成跟著框伸縮的 SVG。沒選東西時畫了東西也會出現框（以前沒選東西就沒有框）。
- **結果落地時**：結果沒有完整在看得見的範圍裡（扣掉上面的工具列、下面重新打開的輸入框和它上面的提示，共 104 px），只往被切掉的方向捲、只捲需要的距離，留最多 24 px（空間不夠就留少一點，不會因為這 24 px 縮小；像 P3）；不加邊距也放不下時才縮小並放在中間，絕不放大。已經完整看得見就不動。**使用者在請求進行中動過畫布**（在畫布上按鍵、點、拖，或捲動、縮放、開關側邊欄改了畫面）**就不捲**：不跟使用者搶畫面，框已經讓他知道結果在哪。改的是原本 `draft.ts` 的「完全在畫面外才捲」那段（`bringIntoView`），用 Excalidraw 的 `scrollToContent`（有動畫；Reduce Motion 時沒有）。
- **程式**：`bridge.ts` 每次寫草稿的工具呼叫後叫 `noteDraftChange()`（`draft.ts` 量一次結果的範圍，送 `draft-change`）；`openDraft` 也送一次，讓上一個沒套用的（失敗、取消）請求的範圍不會留到下一個；`ai.tsx` 的 `useCanvasView` 收到後換算成畫面座標。`diagnostics` 多了 `scrollX`／`scrollY`（測試用）。測試：`web.test.mjs`「AI draft and lock」的新測試（畫之前沒有框、刪掉有箭頭綁著的框也沒有、畫了之後框貼齊那個元素、`pointer-events` 是 none、太小時只有外框、畫第二個時框長大、捲動畫布時跟著、捲過畫布就不在最後捲；取消的請求畫過的框不會在下一個請求出現；一半在畫面外的結果最後完整捲進來、只往需要的方向捲；被下面輸入框蓋住 10 px 的結果往上捲到離它 24 px；縮小到 50% 時小結果不放大、太大的結果縮小；完整看得見的不動）。「Voice input」裡把框放到畫面最下面的那步改成使用者拖過去（用 AI 放的話，結果會被捲到輸入框上面）。**沒驗證**：WebKit／真的 App 裡的樣子和動畫（框的 transition、SVG 百分比大小的虛線、`scrollToContent` 的動畫），只在無頭 Chromium 跑過。

## 字型還沒載入就畫、就量：修好了（2026-11-30，只改 `web/`，使用者核准）

- **原因**：Excalidraw 只在畫第一張圖（`initialData`）時載入它用的字型；`load_scene_json` 走 `updateScene`，不載入，字型等畫布第一次用到才開始載。載完後 Excalidraw 只在瀏覽器送 `loadingdone` 時重畫，而它自己的原始碼註解說 Safari 可能不送。所以打開用程式碼字型（Cascadia、Comic Shanns）的筆記，畫布一直是後備字型（Times），要等別的東西讓它重畫。AI 的工具也一樣：字型（或 CJK 那一段字）還沒載入時，`convertToExcalidrawElements`／`restoreElements` 用後備字型量寬度，字比框寬。
- **做法**（`bridge.ts` 的 `loadFonts`）：`load_scene_json` 在 `updateScene` 之前、`add_elements`／`add_mermaid`／`update_elements` 在量字之前，`document.fonts.load` 每段字用的字型和它的字（加上 Excalidraw 的後備：手寫字型的中日文在 Xiaolai）。所以第一格就是對的字型，量到的就是真的寬度。打開時不重新量寬度（會改到元素版本，打開就變成「改過」）。載不到的字型照舊用後備，不擋住打開。`App.tsx` 啟動時先載 Excalifont 那段留著（使用者自己打字也靠它）。
- **等多久**：一個字型一次 `load`（所有字一起）；3 秒還沒載好就不等，用後備字型量（`ponytail:`，之後不會重量）。也載箭頭端點直接寫的字（`start`／`end` 是 text）。
- **測試**：`web.test.mjs`「an opened note's fonts are loaded before its first frame is drawn」、「update_elements measures a text in a font nothing has used yet in that font」（修之前 157.7，該是 176.3）；`server/test/canvas/index.test.ts` 的 round-trip 拿掉先載 Cascadia 那行，改成檢查 Cascadia 的字量出來是等寬字的寬度（修之前是 82.4，該是 114.8）。
- **真的 App 裡看過**（2026-11-30，用全螢幕操作）：修之前打開 Comic Shanns 的筆記先畫成襯線字，點一下畫布才變對；修之後重開 App 直接進筆記、從側欄切到另一份筆記，第一眼就是對的字型。**沒驗證**：AI 在 App 裡用還沒載入的字型寫字的寬度（要真的送 AI 請求，只靠測試）。舊筆記裡已經存下的寬度不會被修正：`docs/excalidraw/agent-sdk.excalidraw`（Comic Shanns）存的寬度比真的字寬約 9%（每個字 0.6 em，真的是 0.55 em），字不會超出框，只是框偏寬。打開 432 個不同中文字的筆記要多等約 50 ms（載 57 個 Xiaolai 分段檔，無頭 Chromium，CPU 慢 4 倍時一樣）。

## 側邊欄列出筆記所在的專案：做好了（2026-11-29，使用者選的「A」，像 Cursor；照 Figma「Project sidebar」頁）

設計：Figma `Project sidebar` 頁，匯出在 `docs/figma/project-sidebar/`：P1／P2（淺／深）、P3（專案裡只有這份）、P4d（長名字：靜止時尾巴淡出、滑過時捲動；`P4d-long-name-rest-fade-light.png`、`P4d-long-name-scrolling-light.png`，Figma 節點 199:5030、199:5240）、P5（固定的標頭、捲動時的細線）、P5b／P5b-dark／P5c／P5d（一次 10 份、Show more、開著的是第 17 份時一開始就 20 份）。P4／P4b／P4c 是沒採用的版本。Figma 上這頁的畫面旁邊還寫著「not approved」，是使用者口頭核准的。

- **專案** = 開著的筆記資料夾的上一層資料夾。首頁不變（全部專案的最近筆記）。
- **Swift**（`NoteFolder.swift` 的 `projectNotes(in:)`、`sidebarNotes(showing:)`、`placing`，`CanvasController.swift`）：只看專案資料夾裡直接的子資料夾，用 `noteCanvas` 判斷是不是筆記（只算 `.existing`）；隱藏的、package（.app 等）、symlink、檔案、沒有畫布的資料夾、更深的都不算。每個子資料夾只列名字、讀畫布檔的修改時間，不讀內容。照最後編輯排，新的在上，同時間照路徑。**開著的筆記一定在清單裡**：專案列不到（資料夾不見、沒有權限）或它自己的資料夾是不算的那種（隱藏、package、symlink）時，另外加進去（時間用它的畫布檔，沒有就用現在）。列的路徑一律是 `noteKey`（和 `note.path` 同一個字串：測試裡查過 NFC／NFD、大小寫、`/var` 和 `/private/var`）。ShellState 多 `project: { name, path, notes } | null`（`notes` 和 `recentNotes` 的列同格式），從開著的筆記（或啟動時的 `opening`）算；`openRecentNote` 也接受 `project.notes` 裡的路徑（照最後送出的那份）。約定寫在 `CanvasController.swift` 最上面。
- 不算筆記的：在 iCloud 裡還沒下載到這台 Mac 的筆記（畫布檔只是 `.icloud` 佔位檔）不列出來。
- 算筆記的：只有一個 `.excalidraw` 的資料夾，不管檔名，也不管旁邊有沒有 `memory.jsonl`（`noteCanvas` 的第 2 條，給改過名的筆記），所以一個只放一張圖的普通資料夾也會出現在清單裡。
- **什麼時候重新列**：顯示的筆記換了（開、關、啟動）時在主執行緒同步列一次，讓啟動外殼和換筆記的那次 push 一開始就是對的專案；結果存著，其他 push（Claude Code、設定）不重列。專案資料夾有東西加、刪、改名時（`DispatchSource` 只看那一個資料夾，最後一次變動後 0.3 秒，Finder 也算）、App 變成前景時、點到一份已經不見的筆記時：在背景列（`runInBackground`），列完才送，之前的清單留著；有編號，比較舊的結果不會蓋掉新的，顯示的筆記換了就丟掉。第一次存檔和每換一分鐘的存檔不重列，只改開著那份的時間（它排到最上面）。關筆記回首頁就不看了。專案資料夾本身被改名、搬走或刪掉時：descriptor 跟著資料夾本身走，不是跟著路徑，所以收到 delete／rename 就停止看，在舊的路徑重列（開著的筆記也跟著搬走了，清單裡只剩它自己），那個路徑又有東西時再看。`ponytail:` 註解寫了上限：子資料夾裡面的變動（別的 App 存了另一份筆記、從 Finder 拷進來的資料夾的畫布晚一步寫進去）要等 App 變成前景或開別的筆記才出現；換筆記時的那次列表在主執行緒，慢的磁碟（網路磁碟、iCloud 沒下載的資料夾）會卡一下。用一個小 Swift 腳本在暫存資料夾確認過：新增和改名子資料夾會觸發，子資料夾裡寫檔不會。
- **在 Finder 改了開著的筆記的資料夾名字，再點新名字那一列**：沒有用特別的方式處理，走原本的路。離開 Invic 去 Finder 時已經存過（App 不在前面就存），回來沒再改就直接打開新名字的那份，什麼都不會丟。回來之後又改過才點：先存舊路徑，資料夾不見，畫布先寫進恢復副本，然後跳原本的「資料夾不見了」提示：Make Folder and Save（在舊名字重做一個資料夾存進去，等於多一份）、Cancel（留在原本的筆記）、Don't Save（改動留在舊路徑的恢復副本，舊路徑不在了，所以不會自己回來）。不會默默丟掉，但 Don't Save 那條等於丟了這幾秒的改動。要做得更好得在打開時記住資料夾的檔案 ID，點列時認出是同一份並改指到新路徑；這會動到存檔和恢復副本的 key，這次沒做。
- **New Note…**（側邊欄 ＋、File → New Note…、⌘N）：開著筆記時存檔面板從那個專案資料夾開始，新筆記就出現在清單裡；首頁照舊（`newNoteParentFolder`）。
- **網頁**（`shell.tsx`、`shell.css`、`App.tsx`）：標頭是專案資料夾的名字（13 Semibold、text/primary，位置不變），＋ 和資料夾按鈕照舊。清單一次 10 份，「Show more」（列的樣子、text/secondary、13 Regular）每按一次多 10 份，全部出來就消失；開著的筆記不在前 10 份時一開始就展開到看得到它（10 的倍數）；同一個專案裡清單不會變短（存檔後開著的筆記排到最上面也不收起來）；換專案從頭開始（`Sidebar` 用專案路徑當 key）。標頭不動，只有清單捲動；捲動時標頭下面一條 1px `color/border` 細線（整個側邊欄寬）。長名字：不加「…」、沒有彈出框；靜止時到 ＋ 前 8px，最後 16px 淡出（CSS mask）；滑過 500ms 後每秒約 30px 往左捲到看得到結尾，停 1 秒，300ms 用 `--ease-out` 回到開頭；滑開時從目前位置回去；捲動中兩邊都淡出，停在結尾時只有開頭淡出。放得下的名字不動、沒有 mask。Reduce Motion：不捲動，改用 App 自己的提示（`data-mac-tip`）顯示全名。另外：用鍵盤按最後一次 Show more 時，按鈕消失，焦點移到新出現的第一列。側邊欄 `<nav>` 的 aria-label 是專案的全名（VoiceOver 拿得到被截掉的名字）。開著的筆記第一次存檔排到最上面時，它那列原本看得到才跟著捲過去，使用者捲開了就不動。長名字的動畫：滑開、Reduce Motion 中途打開、標頭消失時計時器和動畫都停掉；開始捲的時候重新量要捲多少；回到開頭後動畫拿掉。`ponytail:` 由右到左的名字（阿拉伯文、希伯來文）照一般的方式從左邊排，所以看得到的是結尾、被截掉和捲過去的是開頭；要做對得把淡出和捲動左右反過來，這次沒做。
- **啟動外殼**（`index.html`）：從筆記啟動、側邊欄開著時，外殼也畫專案的標頭、第一頁（或到開著的筆記那頁）的列和日期、Show more、長名字的淡出、捲到開著的筆記和細線，和 React 的第一格一樣。`__invicSession.shellState` 本來就是整份 ShellState，所以 session 只多了 `project`。
- **測試**：`ProjectNotesTests.swift`（暫存資料夾裡的筆記、改過名的筆記、不算的各種東西、排序、列不到的資料夾）。`web.test.mjs` 新的「the project sidebar: header, order, paging, fixed header, long names」（標頭名字和字型、照 shell 的順序、10 + Show more、存檔後不收起、換專案回到 10、第 17 份一開始 20 份且看得到、標頭不動和細線、放得下的名字不動、長名字到 ＋ 前 8px 且淡出、捲到結尾再回來、滑開時回去、Reduce Motion 不捲且提示是全名、點列送 `openRecentNote`）；「startup shell and session」多 4 項外殼和 React 比對（40 份從第 1 份、第 17 份在 600 高的視窗、深色長名字、只有一份），比框、字、樣子、捲動位置和像素（選中那列的背景在比像素時拿掉：無頭 Chromium 裡它的圓角反鋸齒兩邊差一點點，顏色由框和樣子的比對檢查）。原本的側邊欄測試改成送 `project`（標頭從「Notes」改成資料夾名，顏色從 tertiary 改成 primary）。
- **和設計對照**（無頭 Chrome 1728×989，左上 240×420 和 PNG 並排看）：P1、P2、P3、P5、P5b、P5b-dark、P5d、P4d（靜止、捲動中）一樣；日期因為測試資料不同而不同。P5c 沒單獨看（和 P5b 同一種列，只是 20 份）。
- **滑過的效果只在 Invic 的視窗是 key window 時才有**（長名字捲動、＋／資料夾按鈕滑過的底色、提示）：WKWebView 收滑鼠移動的 tracking area 是 `activeInKeyWindow`（2026-11-29 在這台 Mac 上印出 `WKWebView.trackingAreas` 確認：`mouseMoved` 那個是 `activeInKeyWindow`），所以從 Finder 回來、還沒點 Invic 的視窗時，滑過什麼都不會動；點擊不受影響（第一下點擊照樣送到網頁）。側邊欄的列本身沒有滑過的底色（只有按下和選中），不能拿來判斷滑鼠移動有沒有送到網頁，要看 ＋ 滑過有沒有變底色。用離屏的 WKWebView（同一份 `web/dist`、注入同樣的 session）把指標從清單移到專案名字上，網頁收到的是 `pointerout`（清單，relatedTarget＝名字）和 `pointerover`（名字，relatedTarget＝清單），React 的 `onPointerEnter` 有觸發，0.5 秒後開始以每秒約 30px 捲動（6 秒捲到 −162px），和無頭 Chromium 一樣。
- 舊的 `docs/images/screen-sidebar.png`（舊的「Notes」最近筆記清單）移到 `docs/archive/`；`architecture.html` 改用 P1。
- **沒驗證**：真的 App（WKWebView）裡的樣子和捲動、watch 在真的 Finder 操作（新增、刪除、改名、拷貝資料夾）時有沒有跟上、App 變成前景時重列、⌘N 的存檔面板真的從專案資料夾開始、Reduce Motion 時 App 的提示、大資料夾（~/Desktop）列表要多久、專案資料夾被改名或刪掉時清單和 watch 的反應、背景列表在真的 App 裡的時機。

## 關閉視窗像 Cursor（2026-11-29，使用者要的）

開著筆記時按紅色關閉按鈕（或 File → Close／⌘W）會存好、關掉筆記並收起視窗，一下就好；在首頁按也只收起視窗，App 不再結束，留在 Dock，點 Dock 圖示回到首頁。設定／Setup check 開著時還是先關面板；存不了時照舊跳提示，按 Cancel 留在筆記、視窗不收。結束（Dock → Quit、⌘Q）時開著的筆記下次啟動會再打開；關過視窗再結束就開在首頁（網頁當掉後才按關閉也一樣：那份筆記不會再自己打開）。視窗用 `window.close()` 收起（`isReleasedWhenClosed` 是 false，視窗和 WKWebView 都留著；全螢幕時也照 AppKit 自己的路離開），而且等網頁畫好首頁（兩個 animation frame，最多等 5 秒）才收，為的是回來時不要閃一下舊筆記（有沒有用還沒在 App 裡看過）。視窗收著時從 Finder 或 Open Recent 打開筆記，一開始就顯示視窗。程式：`CanvasController.swift` 的 `windowShouldClose`、`closeWindowOnceHomeShows`、`closeNote(then:)`、`forgetShownNote`、`show()`、`WindowCloseTarget.window`；`AppDelegate.swift` 的 `applicationShouldHandleReopen`。**沒在真的 App 裡點過。**

## 畫布選單和側邊欄：做好了（2026-11-29，照 Figma「Canvas menu (round 2)」頁，使用者核准）

設計匯出在 `docs/figma/canvas-menu/`：S1c／S2c（開著筆記、側邊欄開著）、S4／S5（首頁）、M2／M3（☰ 選單）。N*、S1–S3、S1b／S2b 是沒採用的版本。

- **☰ 選單只放畫布的東西**（`App.tsx`）：Export image…、Command palette、Find on canvas、Help、Reset the canvas、分隔線、Canvas background。拿掉 New Note…、Open…、Save（在側邊欄和 File 選單）和 Excalidraw 的深淺色切換。指令面板的「App」三項（New Note…、Open…、Save）留著。
- **主題只在 Settings 和 View > Theme 換**：`UIOptions.canvasActions.toggleTheme: false`。Excalidraw 0.18.1 用這個旗標同時關掉選單項、⌥⇧D（`ActionManager.handleKeyDown` 先濾掉 `canvasActions` 裡為 false 的動作）和指令面板的「Toggle theme」（action 的 `predicate`）。所以 `noteThemeChange`（把 Excalidraw 自己切的主題記成偏好）用不到了，拿掉；`themeState.applied` 只有它在讀，一起拿掉。
- **右上只剩 Library**：Export 按鈕、它的圖示和 `t.export` 拿掉。匯出走 ☰ 的 Export image…、⇧⌘E 或 File > Export Image…。
- **側邊欄**（`shell.tsx`、`shell.css`）：「Open Other…」那列拿掉；「Notes」那行右邊兩個 20×20 的圖示按鈕：＋（New Note…，送 `menu new`，和 ⌘N 一樣）、資料夾（Open…，送 `menu open`）。圖示 14、線 1.2、text/secondary，圓角 6，間隔 2，資料夾的右邊和筆記列的右邊對齊，垂直置中在「Notes」上；滑過和按下是 bg/active；鍵盤焦點用面板按鈕那種 2px 藍框（`:focus-visible`）。提示「New Note… (⌘N)」「Open… (⌘O)」直接放 `data-mac-tip`（`macPolish.ts` 的提示只自動接手 `.excalidraw` 和 `.mac-top-actions` 裡的 `title`）。＋ 的路徑照 Figma 的 icon/plus。
- **側邊欄預設打開**：沒存過選擇（或存不了）時，開著筆記就有側邊欄；使用者關掉會記得（`invic.sidebarOpen` 存 `"false"`）。`index.html` 的啟動外殼照同一個規則畫。
- **首頁沒有側邊欄，也沒有開關**：標題列左邊那格寬度不變，標題還是置中。回首頁時側邊欄消失，打開筆記照存的選擇（或預設）再出現。View > Show Sidebar（⌃⌘S）在首頁本來就是灰的（`validateMenuItem` 看 `hasDocument`，首頁是 false），網頁那邊找不到開關也什麼都不做，所以 `mac/` 沒改。網頁送的 `sidebar` 是看得到的（`App.tsx`，首頁是 false），所以那個灰的項目在首頁寫「Show Sidebar」。啟動外殼在首頁也拿掉開關。
- **首頁的卡片**改成「New Note…」（React 和啟動外殼）。
- **鍵盤留在畫布上**（審查後）：換筆記（側邊欄的列、＋ 之後開的新筆記）時畫布重新拿到鍵盤（`App.tsx` 的 focus effect 也看筆記的路徑）；頭上兩個按鈕按下時不搶焦點（`onMouseDown` 取消預設），用 Tab 移到上面時 Space／Return 照樣有用。
- **Help 對話框**不再列「Toggle light/dark theme ⌥⇧D」（`macPolish.ts` 把那列藏起來；不拿掉，因為那個元素是 React 管的）。上面的連結只留「Found an issue? Submit」（GitHub 圖示），改連到 <https://github.com/TingGeorge/better-ai-note/issues>；Documentation、Read our blog、YouTube 藏起來（2026-11-29，同樣是藏起來、改 `href`，不換掉元素）。連結照原本的路在瀏覽器打開（`target=_blank` → `CanvasController.swift` 的 `createWebViewWith` → `NSWorkspace.open`）；沒在真的 App 裡點過。
- 測試：`harness.mjs` 預設在沒存過時存 `"false"`（大部分測試量的是整個寬度的畫布；server 的畫布測試也經過它），要預設行為的傳 `sidebarClosed: false`。新的「sidebar open by default, its header buttons, none at Home」查預設打開、兩個按鈕的大小和位置、提示、送出的 `menu`、首頁沒有側邊欄和開關。啟動外殼多查首頁沒有開關、從筆記啟動且沒存過時側邊欄和網頁一樣是開的、標題列按鈕的位置一樣。⌥⇧D 那項反過來：現在查它不改主題、不送 `themePreference`。☰ 選單那項查項目剛好是那五個；指令面板查沒有主題的項目。
- 和設計對照（建好的頁面在無頭 Chrome 裡開成 1728×989，和 PNG 同一塊放大並排看）：S1c（側邊欄的頭、＋ 滑過的底色和提示、右上只有 Library）、S2c（深色的頭）、S4／S5（首頁沒有開關、標題置中、「New Note…」）、M2／M3（☰ 選單的項目）都一樣。看得到的差別都是本來就有的：我們的筆記列寬 196（Figma 195，側邊欄右邊那條線 Figma 算在裡面），所以兩個按鈕跟著列往右 1 pt；☰ 選單比 Figma 窄幾 pt（沒查是不是本來就這樣）。
- 沒驗證：真的 App（WKWebView）裡的樣子、滑過的底色和提示、⌃⌘S 在首頁是灰的（程式本來就這樣，沒在 App 裡看）。`ui-mac.test.mjs` 只把一句說明的「Library/Export」改成「Library」，沒跑（會操作滑鼠鍵盤）；它量的是間距和高度，側邊欄預設打開後畫布往右移，應該還過，要在 CI 上跑才確定。

## 深色模式：做好了（2026-11-29，照 Figma「Dark mode」頁，使用者核准）

- **一個主題管整個 App**：Settings／View > Theme 的 System／Light／Dark 決定首頁、側邊欄、標題列、狀態列、面板、AI 的浮動元件和 Excalidraw 的畫布。網頁在 `<html data-theme>` 標上主題：`index.html` 的 `<head>` 在畫第一格前就從 `__invicSession.theme`（System 看 `prefers-color-scheme`）設好，之後 `setPageTheme`（`bridge.ts`）跟著畫布的主題改（Settings、View 選單、System 跟著 Mac 即時變；當時還有 Excalidraw 自己的 Dark mode，2026-11-29 拿掉了，見「畫布選單和側邊欄」）。原本的 `data-startup-canvas` 拿掉了，深色時畫布框是 `#121212`（`shell.css`）。
- **顏色都是 CSS 變數**：淺色的值一個都沒變；深色在各檔的 `:root[data-theme="dark"]`（`ai.css`、`shell.css`、`dialogs.css`），值是 Figma Tokens 的 Dark mode，加上 Figma 在深色畫面上直接設的值：浮動元件 `#2C2C32`、強調色當文字 `#8FAEFF`、遮罩黑 45%、選中的段 `#505056`、一般按鈕 `bg/active`、面板陰影。SVG 的顏色改成 `style="stroke: var(...)"`（`index.html` 和 React 一樣改）。
- **Excalidraw 的深色**（`mac.css`）：紫色換成藍色；選取框 `#3c69fd`，深色濾鏡下看起來是 Figma 的 `#6A91FF`；選中的按鈕 `#1F2A4F`、圖示 `#8FAEFF`、滑桿 `#3A4C80`（圓鈕 `#E8E8ED`）、選中顏色的外框 `#8FAEFF`（Excalidraw 會把它套上深色濾鏡，所以拿掉濾鏡直接給顏色）、選單按鈕填滿 `#2C2C32`（不填的話中間透出深色畫布，像空心框）；其他幾個是從 Excalidraw 的深色紫推算的藍（標 derived）。
- **我們自己選的值（設計裡沒有）**：鎖住元素上的薄紗在深色是畫布色 35%（淺色是白 35%）；佔位框的光帶在深色是白 6%（淺色 55%）。浮動元件的白色細線 Figma 匯出是 spread 0（看不到），我用 0.5px，和深色面板、Excalidraw 的浮動列一樣。
- **Mac 外殼**：視窗一開始就用存好的主題（重做收回的 d6c383a）；之後跟著主題偏好，不跟網頁回報的主題。System 時是 `nil`，交給 Mac（以前每次 `appearance` 訊息都把視窗釘成 aqua／darkAqua，WKWebView 的 `prefers-color-scheme` 跟著視窗，System 可能就不再跟 Mac 變）。網頁畫出來之前，視窗和 WKWebView 的 `underPageBackgroundColor` 是網頁的底色（白／`#1E1E20`），WKWebView 自己不畫白底（`drawsBackground` 關掉；沒有公開的 API，用 KVC，`swift test` 會抓到這個 key 不見）；網頁的 `<html>` 自己塗滿底色（`index.html` 的 `<style>`），所以沒有地方是透明的。
- **Setup check 的 Copy**（Figma「UX polish (round 1)」P2／P2b）：指令框佔滿一列，Copy 是框裡最右邊 26×26 的圖示按鈕；按了圖示變灰色勾 1.5 秒，不再有「Copied」字，讀螢幕的「Copied」還在。它的提示「Copy」現在放進面板的 `<dialog>` 裡（放在 `<body>` 會被 modal 的 top layer 蓋住，以前在面板裡從來看不到）。
- 測試：`web.test.mjs` 的「startup shell and session」首頁三種和側邊欄那項在淺色、深色各跑一次；新的「dark mode」查首頁、AI toast、Settings 的顏色和 token 一樣、文字對比 ≥ 4.5、選取框是藍不是紫（看像素）、System 即時跟著變、Excalidraw 自己的切換也讓整頁變深（這項後來反過來，改查 ⌥⇧D 不改主題）；Copy 的測試改成新的樣子（深淺色都查）。這些在改動前的程式上跑過，都會失敗（「Home in light: as it was」本來就該過，是確認淺色沒變）。`ShellBehaviourTests` 多兩項（主題 → 視窗外觀、畫之前的視窗顏色），沒有改動時編不過。
- **審查後修正**（2026-11-29）：
  - Dark／Light 改回 System：視窗剛解除釘住時，網頁的 `prefers-color-scheme` 可能還是舊的。Swift 在視窗解除釘住（改回 System）時送 `set_mac_appearance`（`NSApp.effectiveAppearance`，沒人釘它），只帶 Mac 的外觀、不帶偏好；網頁在 System 時用它，改成 Light／Dark 時忘掉它（釘住時 Mac 可能變了）。之後 Mac 再變，照樣跟 media query。
  - 首頁即時切主題不再有卡片從舊顏色淡過去：`setPageTheme` 切換時關掉所有 transition，到下一格之後才打開。
  - 首頁時視窗的顏色是首頁的（深色 `#1E1E20`），打開筆記才是畫布的。
  - 深色：按住／正在打開的列，路徑和日期用 text/secondary（tertiary 在 bg/active 上只有 4.08:1）；提示框看 `<html data-theme>`；右鍵選單有深色浮動元件的細線和陰影。
  - 「從筆記啟動、側邊欄開著」那項以前只比外殼和網頁，兩個都錯也會過（在改深色前的程式上也過）；現在查主題、視窗顏色、側邊欄文字，在改深色前的程式上會失敗。新的 5 項（兩條改回 System 的路、釘住時 Mac 變了再改回 System、切主題不淡入、首頁的視窗顏色）拿掉各自的修正時都會失敗（View > Theme 那條另外試過：留著 `set_mac_appearance` 但不用它，也失敗）。
  - 沒有 `__invicSession` 時（App 外）第一格跟 Mac，存的 Light／Dark 要等 React；App 一定會放 session，留了 `ponytail:` 註解。
- 和設計不一樣、看得到的地方：Canvas 7（AI 工作中）鎖住的元素被深色薄紗壓暗了，Figma 的深色畫面上沒有壓暗（淺色也一樣是我們自己加的薄紗）。要不要拿掉請使用者決定。
- 淺色沒變：同一組淺色畫面用改之前（`d8bbc41`）和現在各截一次、逐像素比：首頁、Settings、Setup check 1／3 完全一樣；畫布那幾張只有畫上去的長方形不同（Excalidraw 每次隨機的手繪線條），介面一樣；Setup check 2／4 只有 Copy（故意改的）。
- 沒驗證：真的 App 裡啟動時有沒有閃（視窗、WKWebView 第一格之前畫什麼）、System 時 Mac 切深淺色網頁有沒有跟著變、紅綠燈在深色視窗的樣子、每個深色畫面在真的 App 裡和 Figma 對照。無頭 Chrome 裡和 `docs/figma/dark/` 對照過：Home 1、2，Canvas 1、2、3、4、5、6、7、8、9（6 和 8 是用測試的訊息做出來的近似狀態），側邊欄開 1、2，Settings 1、2，Setup check 1、2、3、4。沒對照：Canvas 10（Claude Code 有問題的 toast）、Settings 3、Setup check 5（檢查通過那一下）。

## 網頁的使用體驗修正：做好了（2026-11-28，只改 `web/`；審查後修過一輪）

- **AI 失敗或取消時，打的字不會丟**：送出後字留著，失敗／取消時輸入框打開、整段選取（Enter 再送、打字取代）；做完才清空。**Try Again 送的是框裡現在的字**（改過就送改過的）。框裡的字和放回去的請求一樣才算「沒動過」＝「沒打字」：點畫布照樣關掉輸入框，字留著，下次打開還是選取的；改過就算使用者自己的字。
- **只有「狀態」提示（busy、取消、「Done.」）4.5 秒後自己消失**，用原本的離場動畫。要使用者做事的失敗（用量上限、「Update Invic.」、bad_request、步數上限）沒有按鈕也不會消失。不計時（之後重新算 4.5 秒）：滑鼠在上面（包括 Undo 被拿掉、提示換成新的那一刻滑鼠本來就在上面：沒有 mouseenter，改看 `:hover`）、視窗不在前面、Settings／Setup check 蓋著（在面板底下出現、或面板打開時都一樣；面板全部關掉才重算，Settings 換成 Setup 不算關）。Undo／Try Again／Open Setup 照舊留著。
- **AI 的回覆**：畫布有改時，回覆和 Undo 一起看過了，Undo 被下一個改動拿掉後，回覆也照常 4.5 秒消失。畫布沒改時（只聊天）回覆是唯一的結果，不會自己消失。**（我決定的，要使用者確認）**
- **⌘. 取消正在跑的 AI 請求**（Escape 不動，給 Excalidraw）。不算「使用者在畫布上動了」，所以取消後輸入框照常帶著原本的字打開；請求中按 ⌘J 也不算。
- **外殼選單用的 bridge 方法**（Swift 那邊加選單）：`toggle_ai_input`（Ask AI…，⌘J；請求中、有面板時、**在首頁（沒開筆記）時**不做事）、`cancel_ai_request`（Stop AI Request，⌘.；沒在跑就不做事）、`close_panel`（回 `{ closed }`：File > Close 先問它，`true` 就不要關筆記）。工具列 AI 按鈕的提示改成「Ask AI (⌘J)」。
- **⌘W 有 Settings／Setup check 時只關面板**：網頁先收到按鍵，關掉面板就 `preventDefault`，選單收不到。按住不放時，關掉面板那一下的重複按鍵也擋掉，不會接著關筆記（下一次重新按才算新的）。啟動時一定要的 Setup check 關不掉，⌘W 照常交給選單。
- **VoiceOver**：「More tools」按鈕有名字了（`adoptTitles` 把 `title` 搬走時，沒有名字的按鈕留下 `aria-label`）。
- **AI 失敗的原因**：改成看原因代碼了，見下面「AI 失敗的原因代碼」。
- **Setup check 的指令旁加「Copy」**（只有要貼進 Terminal 的；`claude → /login` 沒有）：按了 1.5 秒顯示「Copied」、寬度不變。用選取 + `execCommand("copy")`，失敗時指令保持選取讓人按 ⌘C。VoiceOver 只由狀態區念一次「Copied」（按鈕的名字一直是 Copy），再按一次會再念。
- 測試：`web.test.mjs` 後面那幾個。提示消失的測試把 Playwright 的時鐘在結果到之前停住、用 `runFor` 走，4.5 秒的邊界是準的（4499 還在、4500 消失）；畫布工具要時間在走，所以呼叫前先 `resume`。新加的測試拿掉對應的改動都會失敗，只有「輸入框開著時消失」「視窗在背景」兩項測的是原本就有的行為。
- **沒驗證**（沒開 App）：WKWebView 裡 ⌘W／⌘. 是否真的先到網頁（⌃⌘F 打開搜尋側欄的現象說明是）、按住 ⌘W 時 WKWebView 送的重複按鍵是不是 `repeat`；提示出現在不動的滑鼠底下時 WebKit 會不會補送 mouseenter（Chromium 一幀後會送，量過；WebKit 沒測）；`execCommand("copy")` 在 `excalidraw://` 頁面能不能寫進剪貼簿；VoiceOver 實際念出的內容；Figma 沒有這幾個畫面（失敗原因、Copy），要補。
- **和設計文件不一致的地方**（沒改文件，要使用者決定）：`architecture.html` 的「畫面」寫「失敗顯示訊息和 Try Again」，現在步數上限、用量上限、unexpected_tools、bad_request 沒有 Try Again；`backend-architecture.html` 的錯誤種類表寫 agent_failed（含超過 12 步）「可以再試一次」，網頁對步數上限不再給 Try Again。原因代碼（下一節）也還沒寫進這兩份文件：使用者說先不改文件，建議的句子另外交給使用者審。

## AI 失敗的原因代碼：做好了（2026-11-29，使用者決定的做法）

以前網頁看 `message` 的開頭挑短句，很脆弱；最常見的真實失敗（Anthropic API 忙、5xx、斷線）都變成「The AI request failed.」。現在每個 `agent_failed` 都多一個 `reason`，網頁照 `reason` 顯示字；`message` 只進 log（log 那一行多一個 `reason` 欄位，在 `outcome` 和 `message` 中間，只有 agent_failed 有）。

| reason | 誰給、什麼時候 | 畫面上 | Try Again |
| --- | --- | --- | --- |
| `unreachable` | Swift：伺服器沒在跑、連不上；伺服器：Claude Code 回報 API 錯誤但沒有 HTTP 回應（斷線、逾時） | Couldn’t reach the AI. | 有 |
| `server_error` | Swift：伺服器回了網頁不認得的東西（401、404、不是 JSON），或 URLSession 讀不懂回應（`URLError.badServerResponse`、`.cannotParseResponse`）；伺服器：API 回 5xx | The AI server had a problem. | 有 |
| `timeout` | Swift：`URLError.timedOut`（看錯誤碼，不看字） | The AI took too long. | 有 |
| `overloaded` | 伺服器：API 529（重試完還是 529），或 429 但 Claude Code 沒標成用量上限（沒有 `api_error`，見下面） | The AI is busy right now. Try again in a moment. | 有 |
| `needs_credits` | 伺服器：對話超過 200K token，要用量額度才能送（Claude Code 的 `api_error` 是 `long_context_credits_required`，429，文字「Usage credits required for 1M context」） | This note’s conversation got too long for your plan. Invic shortens its memory when it can — try again. If it keeps happening, start a new note. | 有（被拒後伺服器馬上把記憶壓到 20 萬以下，見「記憶改成自己壓縮」第 13 條；壓不下去時字也還是對的） |
| `crashed` | 伺服器：`runAgent` 丟出例外、Claude Code 沒給結果就結束 | The AI stopped unexpectedly. | 有 |
| `max_turns` | 伺服器：超過 12 步 | The AI stopped after too many steps. | **沒有** |
| `memory_open` | 伺服器：記憶檔打不開或格式不認得 | Couldn’t open this note’s memory. | 有 |
| `memory_save` | 伺服器：這次的對話沒能全部寫進記憶 | Couldn’t save this request to the note’s memory. | 有 |
| `unknown`／沒有／不認得的 | 伺服器：其他錯誤（例如模型名字錯） | The AI request failed. | 有 |

截圖失敗是網頁自己的（Couldn’t take a picture of the canvas.），不經過伺服器。Try Again 出現的地方和以前一樣（只有步數上限、用量上限、unexpected_tools、bad_request 沒有）。`needs_credits` 一開始也沒有，記憶會馬上壓縮之後改成有。

- **Claude Code 實際回報什麼**（讀 SDK 0.3.332 附的 `claude` 執行檔 2.1.332，沒有真的打到 API）：重試完的 assistant 訊息 `error`，529 是 `server_error`（文字「Repeated 529 Overloaded errors…」），5xx、斷線、逾時也都是 `server_error`；結果是 `subtype: "success"`、`is_error: true`，`api_error_status` 是 HTTP 碼（529、5xx；沒有 HTTP 回應時是 `null`）。529 那個：重試完丟出的錯誤包著原本的 529 回應（`cause`），轉成訊息時拿它的 status，所以也是 529（讀程式確認的）。`"overloaded"` 只出現在重試時的 `system/api_retry` 訊息。所以伺服器看 `api_error_status`，也接受 assistant 的 `overloaded`（以防之後的版本改）。都是結構化的欄位，沒有比對文字。
- **用量上限怎麼判斷（使用者選的做法 A）**：照 Claude Code 自己的規則：`api_error` 是 `usage_limit_reached` 或 `model_requires_usage_credits` 才算 `usage_limit`（`billing_error` 也算）。`api_error` 看哪裡：有結果時**只看結果的**（結果沒帶就是沒有，前面 assistant 錯誤訊息帶的不算，因為那可能是更早的一次 API 呼叫）；沒有結果就結束的，才看 assistant 錯誤訊息帶的。原因：用訂閱登入時，Claude Code 2.1.332 碰到**每一個** 429 都送 `rate_limit_event` 的 `rejected`，連「Server is temporarily limiting requests (not your usage limit)」這種一下子就好的也是，所以 `rejected` 分不出來；那種暫時的 429 沒有 `api_error`，算 `agent_failed` + `overloaded`（有 Try Again）。`rejected` 事件只在**確定**這個 Claude Code 不標 API 錯誤時才拿來判斷：要看到一個有 `error` 但沒有 `is_api_error_message` 的 assistant 訊息（2.1.332 每個都標；哪些版本不標沒查過）。完全沒有 API 錯誤訊息的（例如沒給結果就當掉、`error_during_execution`）不算，`rejected` 不會讓它變成用量上限。`isUsingOverage: true`（正在用額外用量）的 `rejected` 也不算，之後的 5xx 不會被當成用量上限。第一個結果之後才來的 `rejected` 也不算（和結果之後的 assistant 訊息一樣）。這和 `backend-architecture.html` 錯誤種類表的 `usage_limit` 那一列不同（文件沒改，建議的句子交給使用者審）。
- **對話太長要用量額度（`needs_credits`，使用者決定的）**：Claude Code 2.1.332 在一次請求超過 200K token、需要用量額度時，回 429，assistant 訊息 `error: "rate_limit"`、`api_error: "long_context_credits_required"`，結果也帶同一個 `api_error`（讀執行檔確認：產生訊息的地方和結果欄位的說明「The api_error of the API error that ended the turn」）。以前算 `overloaded`（叫使用者再試），但那時再試也一樣，所以改成自己的 reason。現在被拒後馬上把記憶壓到 20 萬以下（第 13 條），再試就可能過，所以有 Try Again（下一次請求先等 Organizing memory…）；壓不下去（最新 3 輪就超過 20 萬）時再試也沒用，所以字說「能縮時會縮」、一直這樣就開新筆記。沒有真的碰過這個錯。
- **log 每一行有 Claude Code 的版本（`claudeCodeVersion`）**：`/generate`、`/transcribe`、`memory`（壓縮）每一行都有，例如 `"2.1.332"`；還沒有任何一次執行回報過就是 `null`。來源：每次執行（Agent 和 Summarizer 都算）的 init 訊息的 `claude_code_version`，Agent 沒有 init 訊息時（例如畫布工具沒接上）用 `initializationResult()` 的；伺服器記住最後一次回報的（`server/src/claude-code.ts`）。不為了問版本多開程序，所以沒有自己執行的那幾行（bad_request、busy、聽寫）寫的是上一次執行回報的版本，剛升級完會是舊的，下一次執行之後才對。壓縮那一行是 Summarizer 這次執行回報的；只有它在 init 訊息之前就失敗時，才是上一次的。位置：回應那一行在 `model` 後面、`cacheReadInputTokens` 前面；壓縮那一行在 `durationMs` 後面、`message` 前面。
- **靠的是 @internal 欄位，升級 Claude Code 後要重查**：`api_error`、`is_api_error_message` 是 Claude Code 2.1.332 的 @internal 欄位，不在 `sdk.d.ts`（SDK 把 Claude Code 每一行輸出原樣轉過來，所以讀得到）。都是讀 `server/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude` 確認的，**沒有真的用完額度看過**。升級 SDK／Claude Code 後，在新的執行檔裡找 `api_error==="usage_limit_reached"` 和 `is_api_error_message`，（還有 `long_context_credits_required`）確認還在；改名了的話，真的用完額度會顯示「busy, try again」。log 每一行的 `claudeCodeVersion` 說是哪一版寫的。log 那一行有 `reason` 和 `message`，用完額度時看 message（例如「You've hit your limit」）就知道有沒有判斷錯。另外：Claude Code 只在額度訊息是它認得的開頭（「You've hit your」「You've reached your」等）時才加 `usage_limit_reached`，認不得的也會顯示「busy, try again」。
- 程式：`server/src/generate/types.ts`（`FailureReason`、`Ending`：型別上 agent_failed 一定要有 reason）、`agent.ts`（`apiFailureReason`、`errorKind`）、`index.ts`、`respond.ts`、`log.ts`（型別上只有 agent_failed 能帶 reason）；`mac/Sources/ExcalidrawApp/AIRequest.swift`（`requestFailed`、`answerForPage`；伺服器的 body 照原樣轉，reason 不動）；`web/src/ai.tsx` 的 `AGENT_FAILED_REASONS`、`toastFor`，`web/src/native.ts` 的說明和 `AiResult`。
- 測試（拿掉對應的改動都會失敗，有跑過）：`server/test/generate/agent.test.ts`（每個 reason，529 照真的形狀：`api_retry` → assistant `server_error` → 結果帶 `api_error_status`；429：帶 `api_error` 的兩種是用量上限；`api_error` 只在結果上、只在 assistant 訊息上（沒有結果）分開測；`billing_error` 是用量上限；先有用量上限的訊息、後來 500 的訊息和結果，是 server_error；暫時的 429 照 2.1.332 真的會送的 `rejected` 事件來，還是 overloaded；不標 `is_api_error_message` 的 Claude Code（測試裡有沒標的錯誤訊息）退回看 `rejected`；`rejected` 加上沒有 API 錯誤訊息就當掉，是 crashed 不是用量上限；額外用量的 `rejected` 之後的 5xx 是 server_error；`long_context_credits_required` 是 needs_credits，沒有結果、只有帶它的 assistant 訊息也是；500 的結果之後才來的用量上限訊息不改判斷，還是 server_error；結果之後才來的 `rejected` 事件也不改判斷，不標的 Claude Code 的暫時 429 還是 overloaded；版本從 init 訊息和 `initializationResult()` 來，沒回報版本的執行留著上一次的）、`index.test.ts`（回應和 log 都有 reason；agent_failed 少了 reason 編譯不過；log 那一行有執行回報的版本，bad_request、busy 那一行有上一次回報的）、`memory/summarizer.test.ts`（Summarizer 記下它 init 訊息的版本）、`memory/index.test.ts`（壓縮那一行有 Summarizer 回報的版本）、`transcribe/index.test.ts`（聽寫那一行有上一次回報的版本）、`log.test.ts`（欄位順序、版本不知道時寫 `null`）、`mac/Tests/ExcalidrawAppTests/AIRequestTests.swift`（`URLError` → timeout／unreachable／`badServerResponse` 和 `cannotParseResponse` 是 server_error、看不懂的回應 → server_error；「伺服器的 reason 照原樣轉」那個測的是本來就有的行為）、`web.test.mjs` 的「agent_failed shows the text for its reason」（每個 reason 的字和有沒有 Try Again）和「an error kind the page does not know, even toString」（不認得的 error 用 `Object.hasOwn` 查，`toString` 也算 agent_failed）。截圖失敗的字沒有測試（以前也沒有）。

## 自動存檔：做好了（2026-11-28，使用者決定拿掉「要不要儲存」）

以前只有 ⌘S 會寫畫布檔，AI 每做完一次筆記就變「Edited」，切換筆記、⌘W、結束幾乎每次都問要不要儲存。現在像 Apple 的 App 一樣自己存：

- **什麼時候存**：畫布改了、停下來 2 秒，網頁送 `autosave`，外殼照 ⌘S 的路寫進 `<資料夾>/<名字>.excalidraw`（`get_scene_json` → 先寫暫存檔再換名，當掉不會寫壞 → `mark_saved` 帶當時的 key）。切換筆記、⌘W、結束、App 不在前面、Mac 要睡覺時馬上存，不再問。⌘S 還在，等於「現在存」。只打開不改、捲動、選取、換深淺色都不寫。
- **「— Edited」和關閉鈕上的點**只在等著存的那一兩秒出現（存失敗時一直在）。
- **復原副本**（`autosave/<hash>.excalidraw`）平常不寫了：只有寫畫布檔失敗時才寫（寫入次數和以前差不多：以前每次停 3 秒寫副本，現在每次停 2 秒寫畫布檔）。存成功一次就刪掉。當掉最多丟最後 2 秒。
- **一直改、不停 2 秒**：第一個還沒存的修改滿 30 秒時，下一次修改就直接存，不再等停下來（之後的 30 秒從這次存起算）。所以當掉最多丟約 30 秒。
- **筆記放在 iCloud Drive／Dropbox 裡**：每停一次（2 秒）就寫一次畫布檔，同步軟體就會把整張圖重新上傳一次。圖片很多的大畫布會一直在上傳；先接受，真的太多再改成停久一點才存。
- **存不了時**（資料夾被改名、搬走、刪掉；磁碟滿）：第一次自動存失敗跳一次說明（資料夾不見時有原本的「Make Folder and Save」），之後不再跳，改寫復原副本，「— Edited」一直在；不會自己把資料夾建回來。⌘S 會再問一次。切換、⌘W、結束時存不了：同一個提示多一個「Don't Save」（不存就關；修改留在復原副本，下次打開這份筆記時回來，重開 App 也一樣；只有網頁根本沒給出畫布時才會丟）；按 Cancel 留在這份筆記。網頁卡住不回時最多等 5 秒就當作存不了，所以不會卡住關不掉。自動存檔正在寫時按 ⌘W／⌘Q，會等它寫完，失敗也只跳一次提示。
- **AI**：鎖不會被存進去、也不會觸發存檔；草稿在請求中不在畫布上，所以存到的是請求前的畫布；結果套上後照常 2 秒後存。存檔不改畫布、不產生 undo 步驟。切換、⌘W、結束時先取消還在跑的請求，再拿畫布來存（已經送到網頁的結果會在存之前套上）；所以存不了時按 Cancel 留下，那個請求也已經取消了。打不開的畫布檔（壞掉的檔）不會拿掉請求的鎖和草稿。
- **最近筆記的排序**：每次存檔後外殼只有在「這份筆記打開後第一次存」或「時間跨到下一分鐘」才重送 `set_shell_state`（它會讀最多 50 份筆記的畫布檔時間），因為側邊欄的時間只顯示到分鐘。
- 程式：`web/src/bridge.ts`（`sceneKey`、`noteSceneChange`、`markSaved`、`markLoaded`：剛載入的畫布用還原出來的 appState 算 key，因為同一輪裡 `getAppState()` 還是上一份的）、`App.tsx`、`native.ts`；`CanvasController.swift`（`autosave`、`saveBeforeClosing`、`writeDrawing`、`report`、`answerWithin`）、`Store.swift`（`saveAutosave` 只在失敗時、`drawingSaved`、`documentClosed` 有沒存進檔案的副本就留著）、`NoteFolder.swift`（`editedMinuteChanged`）、`AppDelegate.swift`（結束）。
- 測試：`web/test/web.test.mjs` 的「autosave」用 Playwright 的假時鐘（打開不同背景色／格線的筆記不送也不閃「— Edited」、關掉回空白畫布也一樣、2 秒才送一次、外殼存完就清掉、一直改滿 30 秒會送、存的同時又改要再存、別的筆記載入後舊的 `mark_saved` 不算、換深淺色不送），「AI draft and lock」多一項壞掉的檔案；鎖那一項改成等 2.5 秒確認鎖不觸發存檔；`StoreTests`（Don't Save 留下副本）、`NoteFolderTests`（`answerWithin` 逾時）各加了測試，拿掉各自的改動都會失敗。
- **沒驗證**（沒啟動 App）：真的 App 裡的整條路（停 2 秒寫檔、切換／⌘W／⌘Q 不再問、App 不在前面時存、睡覺前存、`kill` 時存）；資料夾被刪掉時的提示和 Don't Save（副本留著、下次打開回來）；網頁卡住時 5 秒後跳提示；自動存檔失敗時 ⌘W 只跳一個提示；WKWebView 裡「— Edited」和關閉鈕的點只閃一下的樣子；大畫布（很多圖片）每次停下來在主執行緒寫檔會不會卡一下。
- **設計文件已改**（使用者同意的字句）：`architecture.html`、`backend-architecture.html`（記憶圖上的「⌘S」改成「autosave」）、`AI筆記App_技術架構.md`。

## 記憶改成自己壓縮：做好了（2026-11-28 深夜到 29 日，先讀這一節）

使用者決定**壓縮不用 SDK 內建的，由我們自己的 Memory 模組做**。文件先改、他確認、然後才改程式；現在程式做好了，獨立審查過（兩個問題和幾個小地方都修了），沒 push。

**做出來的樣子**
- `server/src/memory/`：`index.ts`（`openMemory`：先等正在跑的壓縮；`compactAfterRound`：背景跑、不會丟例外、每次寫一行 log）、`store.ts`（從 `generate/memory.ts` 搬來，裁檔邏輯拿掉）、`rounds.ts`、`summarizer.ts`（規則在 `server/prompts/summarizer.txt`）。
- `server/src/claude-code.ts`：Agent 和 Summarizer 共用的 Claude Code 行程設定（路徑、cwd、去掉 `ACCESS_TOKEN`／`STT_*` 的環境）。
- `generate/index.ts` 打開記憶、交給 Agent、Agent 結束的同一刻啟動壓縮（在回應送出之前啟動，回應不會被拖慢；這樣新請求不可能在壓縮算「正在跑」之前打開記憶）。`agent.ts` 設 `autoCompactEnabled: false`、`idleCompaction: false`。
- 改寫時我們的摘要紀錄多一欄 `invicLastKeptUuid`；上下文大小只看這之後的模型呼叫（審查抓到的：不然 25 萬壓完、下一個請求沒叫到模型時會用舊數字再壓）。
- "Organizing memory…"：請求在等 Summarizer 時，伺服器經畫布 socket 送 `memory_status { organizing }` 給 app，殼原樣轉給頁面，頁面換掉工作中膠囊的字（底下的狀態列本來沒有工作中的顯示）。每則通知 1 秒沒回應就跳過。
- 實作自己加的（設計沒寫）：Summarizer 60 秒逾時；工具那幾行各截到 2,000 字；摘要缺 `Preferences:`／`Topic:`／`Unfinished work:` 任一個標籤算失敗；摘要最多 400 字；整個伺服器同時只有一個壓縮（別的筆記的請求也會等）。
- 測試：server 150、web 139、mac 51 都過；`scripts/build-app.sh` 過。實驗程式 `docs/experiments/memory-module.ts`（Haiku，27 輪跑兩次，另在編譯好的 `invic-server` 跑 16 輪三次）。
- **帶截圖和畫布工具的真實輪次也測了**（`docs/experiments/memory-drawing.ts`，Haiku，真的 `generate`、真的頁面在無頭 Chrome、每個請求帶真的截圖，18 輪）：第 15 輪後自己壓縮（15 → 5 輪，6.1 秒，檔案 857 KB → 313 KB），Summarizer 沒拒絕；改寫後工具呼叫和結果成對、沒有斷掉的 `parentUuid`、留下的截圖都在；第 16 輪等了 6 秒，膠囊字樣「AI is working…」→「Organizing memory…」→「AI is working…」；之後照常用工具畫，記得只在留下那輪說過的暗號。帶截圖和一次工具的一輪約多 1.6 到 1.9K token。
- **沒驗證**：真的 Mac app（殼轉送 `memory_status`、膠囊在 app 裡的樣子、由 app 啟動的伺服器）：這個對話壓縮後沒有操作螢幕的工具，沒做；Sonnet／Opus；25 萬那條路只有單元測試；工具結果裡的圖（`render_image` 沒被叫到）；大畫布。
- **要使用者決定的**（審查提出，沒改）：最新 3 輪就超過 25 萬時每輪都會壓一次；Summarizer 一直失敗時沒有提醒、記憶一直變大；摘要用 user 身分放進去（畫布文字被濃縮後地位變高）；Haiku 的摘要偶爾不準。
- 舊的兩個實驗程式（`auto-compaction.ts`、`memory-compaction.ts`）import 的檔搬走了，不能直接跑，留作紀錄。


**他的想法**（和我原本提的「只記摘要」不同）：記憶檔存的仍然是模型的上下文（文字、工具呼叫、圖片），只是壓縮這個動作自己做。

**2026-11-28 定下的規則**
1. 記憶永遠只有兩部分：一段摘要 + 最新幾輪原樣對話。
2. 一輪 = 使用者一句話 + AI 為它做的全部事情（工具呼叫、結果、圖片、回答）。只在輪與輪之間切。
3. 滿 15 輪就把最舊的 10 輪連同舊摘要交給另一個 agent 寫成一段新摘要，留最新 5 輪。
4. 門檻是 25 萬 token：一輪做完後如果上下文超過 25 萬，就壓縮（就算還沒滿 15 輪）。30 萬是目標上限，不是硬性的：一輪做到一半超過了也不打斷，讓它做完、回答完使用者，再壓。永遠不在一輪中間壓縮（使用者 2026-11-28 改的，原本說硬上限）。
5. 壓縮在 AI 回答完之後背景做，摘要由 Haiku 寫（我提的，使用者沒反對，當作定案）。
6. 還原：最近幾輪內的東西 AI 能原樣還回來，更早的靠 ⌘Z 或照摘要重畫。

7. 摘要固定保留三樣：使用者的偏好、筆記的主題、還沒做完的事（讓 AI 接著做；都做完了就寫「沒有」）。其餘才濃縮。
8. 壓縮失敗（例如 Haiku 那次呼叫出錯）：這次不壓，記憶檔原樣留著，下一輪回答完再試；壓縮一直失敗、上下文遠超過門檻時怎麼辦還沒細談（原本說超過 30 萬就讓請求失敗，但 30 萬已改成不是硬性的）。

9. 25 萬先觸發、還沒滿 15 輪時：一樣留最新 5 輪；還是超過就再少留，**最少留 3 輪**（使用者定的）。留 3 輪還超過就接受，30 萬不是硬性的。
10. 壓縮在那一輪結束後由 app 自己馬上接著做，不等使用者的下一個請求。壓縮還沒做完時使用者又送出請求：請求先等壓縮做完（實測約 4 秒），等的時候狀態列的「工作中」效果照常顯示，文字說明正在整理記憶（使用者要的；英文字樣 "Organizing memory…"，他同意了）。
11. 壓縮一直失敗：每輪做完都再試，請求照常進行，不因記憶太大而失敗（我提的，使用者沒反對）。

12. 記憶搬出 `generate/`，變成獨立模組 `server/src/memory/`：`index.ts`（對外只有「打開記憶」和「一輪做完，該壓就壓」）、`store.ts`（讀寫檔）、`rounds.ts`（分輪、算上下文大小）、`summarizer.ts`（叫 Haiku 寫摘要，自己啟動 Claude Code，不經過 Agent）。呼叫只有一個方向：`generate` → `memory`。使用者同意了。
13. 對話太長、要用量額度而被拒（`agent_failed` 的 `needs_credits`）：被拒的請求不加 usage，25 萬和 15 輪都不會觸發，這份筆記會一直被拒。所以這種請求結束後馬上壓縮，和「一輪做完、上下文超過門檻」走同一條路（背景跑、不丟例外、記一行 log、等的請求顯示 Organizing memory…）：留最新 5 輪，還是超過就少留，最少 3 輪；但目標是 **20 萬以下**（要額度的界線），不是 25 萬。一定至少丟一輪（全部留著就是被拒的大小），而且丟的那幾輪裡要有模型呼叫（只丟還沒回答就取消的輪等於什麼都沒丟，算放不下，再少留一輪）。被拒的請求不算一輪（沒有回答）：結尾**所有**被拒的請求都不留、也不交給 Summarizer，改寫時拿掉（上一次被拒的壓縮沒改寫檔案時，例如壓不下去、Summarizer 失敗或逾時、檔案被改了，那個被拒的請求還在檔案裡，再被拒時它也要拿掉，不然會被當成真的一輪，一直再試會把真的幾輪摘要掉、只留被拒的提問）；只拿結尾的，中間的不拿（拿掉會讓下一個提問的 `parentUuid` 指到不存在的紀錄）。認法：壓縮是被拒之後馬上跑的，所以最新一輪最後一筆 assistant 帶 `apiError: "long_context_credits_required"`，或是 Claude Code 的 API 錯誤訊息（`isApiErrorMessage`）而且根本沒有 `apiError`，那一輪就是被拒的請求，拿掉；`apiError` 是別的（`usage_limit_reached`、`connection_failed`）就是別的錯，什麼都不拿。更早的結尾幾輪：帶 `"long_context_credits_required"` 的拿掉；最新那輪沒有 `apiError` 時，長得和它一樣的（API 錯誤訊息、沒有 `apiError`、`error` 相同）也拿掉；碰到第一個不是這樣的就停。這只在 needs_credits 的壓縮用，一輪做完（round_done，overloaded、server_error 結尾的也是）的壓縮不拿任何一輪。其他規則不變（使用者 2026-11-29 同意；設計文件還沒改）。程式：`memory/index.ts` 的 `compactAfterRound(memory, "needs_credits")`、`rounds.ts` 的 `roundsToKeepUnderCreditsLimit`、`withoutRefusedRequests`；`generate/index.ts` 照 reason 選。測試：`memory/index.test.ts`（被拒後壓縮、被拒的請求不見了；留 5 輪還有 20.5 萬時留 4 輪；只剩 3 輪就被拒：不叫 Summarizer、檔案不動、記一行 `compaction_failed`「cannot shrink」；3 輪又被拒兩次還是「cannot shrink」、檔案不動；第一次被拒時 Haiku 掛了，第二次被拒時留 5 輪真的、兩個被拒的都拿掉；沒有 promptId 的檔，被拒時也只記那一次「no rounds」；被拒的紀錄沒有 `apiError` 也拿掉；一輪做完時 overloaded 結尾的那輪留著）、`memory/rounds.test.ts`（上一次呼叫在 20 萬以下也不全部留；要丟的幾輪都沒有模型呼叫（例如還沒回答就取消）時不算放得下，多丟一輪；結尾的被拒請求全部拿掉、在答過的一輪前面的不拿；最新一輪是別的 `apiError`（`usage_limit_reached`、`connection_failed`）時不拿；最新的被拒沒有 `apiError` 也拿掉，結尾兩個都拿，前面 `error` 不同的（`model_not_found`）不拿）、`generate/index.test.ts`（needs_credits 會壓、overloaded／server_error／crashed 不會）。因為馬上壓縮，網頁上 `needs_credits` 有 Try Again，字是「This note’s conversation got too long for your plan. Invic shortens its memory when it can — try again. If it keeps happening, start a new note.」（下一次請求先等 Organizing memory…；壓不下去時字也還是對的）。**沒驗證**：真的被拒時記憶檔長什麼樣（`apiError` 寫在紀錄上是讀執行檔看到的，本機的紀錄裡別的 API 錯誤（`usage_limit_reached`、`connection_failed`）有 `isApiErrorMessage` 和 `apiError`，`model_not_found` 等只有 `isApiErrorMessage` 和 `error`，這個錯沒看過；`apiError` 和 `isApiErrorMessage` 都沒有的話什麼都不拿，每次被拒就多摘要掉一輪真的）。**接受的限制**（2026-11-29 決定先這樣，程式裡有 `ponytail:` 註解）：估法少算新的提問，和系統提示、工具、新摘要、壓縮後第一輪的提問（約 6.5K，見 `keptTokens`），所以重試還是可能被拒，那就再壓一次，到 3 輪為止；最多 3 輪就超過 20 萬的筆記壓不下去，會一直被拒，畫面說能縮時會縮、一直這樣就開新筆記，只有壓縮那一行 log 說（`compaction_failed`，message 有「cannot shrink」；請求自己那一行在壓縮之前就寫了，不知道這件事）；一輪做到一半才被拒的，整輪從記憶裡拿掉，那一輪做過的畫布操作 AI 不記得（畫布上還在）；被拒的紀錄沒有 `apiError` 時，緊接在它前面、`error` 相同又沒有 `apiError` 的另一個失敗請求也會被當成被拒的拿掉（它本來也沒有回答）。

**順序**（使用者要求）：先改文件 → 他確認 → 才改程式。

**連帶的要求**：SDK 內建的自動壓縮要關掉或設得很遠，才不會在一輪中間插手（模型視窗 100 萬，超過 30 萬一點不會壞）。

**實驗結果**（[`experiments/self-compaction.ts`](experiments/self-compaction.ts)，Haiku，2026-11-28，結果也寫在檔頭）
- **SDK 接受我們改寫的紀錄**：記憶檔仍是 SDK 的紀錄格式，內容是「一筆帶摘要的普通 user 紀錄（`parentUuid: null`、筆記的 sessionId）+ 留下的幾輪原樣」，第一筆留下的紀錄的 `parentUuid` 指到摘要。接續沒錯誤；知道摘要裡和留下那幾輪的事，不知道被丟掉的事；之後照常 append、快取命中；改寫過的檔再壓一次也行。沒有編號的雜項行全丟也沒事。
- **一輪的邊界**：同一次請求的 user 紀錄帶同一個 `promptId`，`promptId` 變了就是新的一輪；也可以自己給 prompt 一個 uuid 記下來。
- **上下文大小**：看最後一筆 assistant 訊息的 usage（input + cache read + cache creation），不是 `result.usage`（那是每次 API 呼叫加總）。
- **關掉 SDK 壓縮**：`autoCompactEnabled: false`、`idleCompaction: false`，實測超過舊門檻也沒壓。
- **摘要呼叫**：另開一個 Haiku `query()`，沒工具、不存 session、`maxTurns: 1`；3.8 秒，約 1.3K token。
- **真實的一輪多大**（3 到 5 個元素的小筆記）：有截圖約 2 到 3K token，沒截圖 1 到 1.5K，純聊天約 100；底約 4.8K。15 輪約 5 萬，所以平常先撞到 15 輪；25 萬是大筆記的保險（幾百個元素的 `get_scene` 一次可能 6 到 17K，這是推估，沒量過）。
- **沒驗證的**：Sonnet/Opus；改寫的檔走真的 `memory.ts`；大畫布的長筆記；關掉壓縮後接近 100 萬會怎樣。副作用：每次改寫後的第一個請求會重新加一次 SDK 的開場附件（裡面有帳號 email）。
- 實驗留下的暫存資料夾沒刪（scratchpad 的 `selfcompact/`、`~/.claude/projects/` 底下兩個 `…selfcompact-base`、`…selfcompact-autooff`）。

**其他還沒做完的**（用真的點擊走流程時看到的，沒查）：按 ⌃⌘F 沒有進全螢幕卻打開了 Excalidraw 的搜尋側欄（已修，見下一節）；畫完方塊後直接進入打字狀態；新筆記的存檔視窗只看到跳出來，沒建出筆記；Cancel 沒按到（Haiku 太快）。

## Swift 外殼的使用體驗（2026-11-28，外殼 UX 分支）

只改行為，不改樣子。網頁只改了幾行：`bridge.ts` 的 `view` 多 `toggleSidebar`（面板開著時不動）、`shell.tsx` 送 `{ type: "sidebar", open }`、`dialogs.tsx` 送 `{ type: "panel", open }`，View > Theme 時 Settings 的 Theme 跟著變。約定寫在 `CanvasController.swift` 最上面。

- **選單**：Edit 多「Ask AI…」⌘J、「Stop AI Request」（沒有快捷鍵，只在請求進行中可按；按了一定取消，不管網頁怎麼回）；File 多「Show in Finder」；View 多「Show/Hide Sidebar」⌃⌘S，「Dark Mode」換成「Theme」子選單（System／Light／Dark，和 Settings 一樣，打勾跟著存的設定）；Window 多「Bring All to Front」；App 選單多 Services；Open Recent 沒有筆記時「Clear Menu」是灰的。
- **⌘. 交給網頁**：選單項目就算灰掉也會吃掉快捷鍵（NSMenu 回 true），所以拿掉 ⌘.，讓它照舊取消提示框、在網頁裡等於 Esc；請求進行中網頁自己用 ⌘. 取消（main 的 `ai.tsx`）。
- **快捷鍵先給選單**：⌃⌘F、⌃⌘S、⌘N、⌘O、⌘,、⌘J 不再先給網頁（以前 ⌃⌘F 被 Excalidraw 拿去開搜尋、⌃⌘S 會觸發它的存檔）。⌘Z、⌘C 這些編輯鍵照舊給網頁。
- **⌘W／關閉鈕**：網頁在可以關的 Settings／Setup 面板出現、消失時送 `{ type: "panel", open }`（啟動時關不掉的那個 Setup check 算 `false`）。外殼照這個馬上決定：有面板就叫 `close_panel`，沒有就存好、關掉筆記並收起視窗，在首頁只收起視窗（App 不結束，見「關閉視窗像 Cursor」）。不再等網頁回答，所以網頁卡住也不會誤關筆記。網頁重新載入時當作沒有面板。
- **Setup check**：App 回到前景時，如果正顯示問題，就安靜地再檢查一次（不閃「checking」），最多 30 秒一次（每次可能跑 `zsh -i -l`）。
- **全螢幕**：動畫一開始就告訴網頁要去的狀態，標題列的空位不會在動畫後才跳。
- **換筆記**：先在背景讀新畫布檔（`load_scene_json` 的 JSON 也在背景編），讀完才存目前的筆記，只存一次（以前讀檔前後各存一次，存失敗按 Don't Save 會再問一次）。新筆記：先存、再寫空白畫布、再載入。讀檔時舊筆記還能用、自動存檔照做；這時再開別的筆記、⌘W、⌘Q（登出、關機也是）都會蓋過這次打開。
- **不卡主執行緒**：STT 金鑰寫鑰匙圈也在背景。設定訊息照順序套用；語音、Test 都會等還在寫的金鑰（語音按下時金鑰還在寫，就等寫完再看有沒有金鑰）。
- **鑰匙圈錯誤**：用 `SecCopyErrorMessageString` 的字，不再是數字；在鑰匙圈的對話框按 Deny 只說金鑰沒變、要改就再輸入一次並按 Allow。
- **New Note**：預設放在最後打開的筆記所在的資料夾（沒有就 Documents），名字用那裡還沒有的「Untitled note」「Untitled note 2」…，不會一開就問 Replace。
- **錯誤提示**：標題說是什麼失敗（「“Trip” can’t be opened」「“Trip” could not be saved」），內文說原因和怎麼做；拿掉完整路徑，只在「筆記不在原處」時留位置。載入失敗不再附網頁的原始錯誤（寫進 log），首頁或當掉後也不說「目前的筆記還開著」。
- **重開 App 回到上次的筆記**：一律回到（像 Apple Notes），不看系統設定「結束 App 時關閉視窗」，⌥ 的兩種 Quit 也一樣。走啟動時的 `opening`，不會先閃首頁。要開它之前先把「上次的筆記」從 `state.json` 拿掉，載入成功才寫回，所以一份讓啟動失敗、卡住或當掉的筆記下次不會再試。資料夾最多列 1 秒（卡住的網路磁碟、還在下載的 iCloud 就首頁，下次啟動還會再試）；只開已經有畫布檔的筆記，不會寫空白畫布；資料夾不見或不是筆記就首頁、不跳提示。Invic 自己開的筆記（啟動時、當掉後）在網頁準備好後 30 秒內沒載入完，就回首頁並提示；之後才載入完會再送 `new_scene`。
- **網頁程序一直當**：只有 Invic 自己重開的那份筆記（啟動時、當掉後）還在載入、或載入後 10 秒內又當，才算迴圈：不再重開，回首頁並跳提示，重開 App 也不會帶回它。在首頁或使用者自己開的筆記上當掉不算。時間用 `systemUptime`，不受調時鐘影響。第二次當在那份筆記還沒載入完時，跳的是「could not be opened again」那個提示。
- **沒做**：Undo 標成「Undo AI Changes」：`editState` 沒有說最上面一步是不是 AI 的，外殼不知道。
- **要等網頁那邊**：`toggle_ai_input`、`cancel_ai_request`、`close_panel` 在 main 的網頁（這個分支沒有）；合併前 ⌘J 沒反應、Stop AI Request 只由外殼取消（請求本身會回 `cancelled`）、面板開著時 ⌘W 什麼都不關。
- 測試：`ShellBehaviourTests.swift`（哪些鍵先給選單、新筆記的名字、迴圈只算重開的筆記、重開的判斷和不收沒有畫布的資料夾、先讀再存一次、⌘W／⌘Q 蓋過讀檔、⌘W 照面板訊息決定）、`ServerProcessTests`（安靜重查和 30 秒、金鑰寫入中的順序和等待）、`StoreTests`（記住上次的筆記、啟動先拿掉它）、`VoiceInputTests`（語音等還在寫的金鑰）、`web.test.mjs`（`panel` 訊息、面板開著時側邊欄不動、View > Theme 時 Settings 跟著變）。Swift 的每個都把修正拿掉跑過，會失敗；網頁的三項用同樣內容的獨立小腳本拿掉修正跑過（`web.test.mjs` 裡只有側邊欄那條實際紅過）。沒有測試的：load 的 JSON 在背景編、Stop AI Request 一定取消、啟動時拿掉上次筆記的那一行呼叫、30 秒逾時。
- **沒驗證**（沒有啟動 App）：所有選單和快捷鍵在真的 App 裡；⌘. 在提示框和網頁裡（只用離屏的 AppKit 小程式看過：選單不再吃 ⌘.，沒處理的 ⌘. 會到 `cancelOperation:`；不在螢幕上的提示框連 `cancelOperation` 都不理，所以提示框那條沒看到）；⌃⌘F 真的進全螢幕；面板開著時 ⌘W；回到前景重查；全螢幕動畫的標題列；大畫布讀檔時不卡；讀檔中再開別的筆記或 ⌘W、⌘Q；New Note 的預設位置和名字；錯誤提示的字；鑰匙圈的 Deny（當成 `errSecUserCanceled` 或 `errSecAuthFailed`，沒對真的對話框試）；當掉迴圈（沒辦法故意讓 WebContent 當掉）；重開 App 回到筆記和 30 秒逾時。啟動時 `shellState()` 還是在主執行緒看每個最近筆記的檔案時間（原本的 ponytail），卡住的磁碟在那裡還是會卡。

## 介面的動態（2026-11-28，motion 分支）

網頁的島、面板和按鈕加了安靜的進出場動態。Figma 沒有動態，值是我們訂的（研究和規格在 scratchpad 的 `invic-motion-spec.md`，沒放進 repo）。目標只有 macOS 26 以後（Safari 26 那一代的 WebKit），不為更舊的 WebKit 寫備案。

**設計變數**（`web/src/shell.css` 最上面）
- `--dur-fast` 120ms：小的出現、所有離場、按鈕放開。`--dur-base` 180ms：輸入框、pill、提示、placeholder 和鎖住的淡化消失。`--dur-panel` 220ms：第一次打開的面板。
- `--ease-out` `cubic-bezier(0.23, 1, 0.32, 1)`：所有進出場。`--ease-panel` `cubic-bezier(0.32, 0.72, 0, 1)`：面板縮放。`--ease-ambient` `ease-in-out`：placeholder 的光帶。沒有 spring、沒有彈跳。

**會動的**（只動 opacity、transform、filter）
- AI 輸入框：從選取那邊下來 4px，置中時從下面上來 4px。pill 上來 4px。提示：底部的從 .96 縮放加 2px 模糊進來；在輸入框旁邊的從輸入框出來（晚 40ms）。
- 請求結束：鎖住的淡化和 placeholder 用「離場副本」淡掉（placeholder 加一點模糊），結果在底下已經畫好。placeholder 做事時有一條很淡的光帶由上往下（Figma README 說要有，值是我們的）。
- Settings／Setup 從頁面打開：遮罩淡入、面板從 .98 放大；從 Settings 換到 Setup 只淡入（`Panels` 傳 `enter` 給 `Dialog`）。
- 按下的回饋：背景按下就變、放開 120ms 回去（工具列的 AI 按鈕放開是瞬間）；獨立的按鈕（首頁卡片、送出、浮動 AI 按鈕、面板按鈕）另外縮到 .97。
- **Hover**（2026-11-29，使用者要的；Figma 沒有）：新變數 `--color-bg-hover`，淺色 `#F6F6F8`、深色 `#2B2B2E`（窗戶底色到 `bg/active` 的一半，按下還是比較深），`--dur-fast`／`--ease-out` 淡入淡出，不動、字色不變。用在標題列開關和齒輪、側邊欄筆記列和 Show more、首頁最近筆記列和 View all、狀態列的 Claude Code、面板關閉鈕（後兩個連同 View all 也加了按下）；其他底色上用自己底色和按下的中間（首頁卡片、AI 島上的按鈕、分段控制：只淡入，滑開和選擇本身都是瞬間），藍／紅按鈕 `brightness(.96)`，深色的 Default 按鈕和 Cancel 平常就是 `bg/active`，所以 hover 稍微變亮 `#3E3E42`、按下再亮一點 `#45454A`；淺色的 Default 按鈕 hover 用 `bg/subtle` 和 `bg/active` 的中間，在 Settings 的灰底上也看得出來。選中的列沒有 hover，開著的側邊欄開關稍微更深（瞬間，和它的開著樣子一樣）。標題列按鈕和筆記列的 hover／按下畫在 inset 陰影上，`.active`／`.selected` 照舊瞬間換。側邊欄標頭的 ＋／資料夾也用 `bg/hover`（按下還是 `bg/active`）：和 Figma S1c 的 hover（`bg/active`）不同，是為了一致的決定。沒動：Setup 的 Copy、工具列 AI 按鈕、Excalidraw 自己的按鈕。只在無頭 Chromium 看過截圖，**沒在真的 App 裡滑過**。
- **Settings 開著時齒輪的按下樣子**改由 React 的狀態決定（2026-11-29）：`Panels` 用 `onOpenChange` 把開著的面板告訴 `App`，`TitleBar` 的 `settingsOpen` 給齒輪 `.active`（和側邊欄開關同一條規則，樣子不變）；拿掉 `dialogs.css` 的 `.shell:has(.panel-overlay[data-panel="settings"])`。原因：使用者在真的 App 裡很快開關 Settings 幾次後，齒輪一直是按下的樣子（亮的圖示只有那條 `:has()` 規則給），WebKit 的 `:has()` 有已知的失效（invalidation）問題。**這是防禦性的修正**：在無頭 Chrome 和離屏的 WKWebView（程式送的點擊和 AppKit 滑鼠事件，5–300ms 間隔）都重現不出來，沒有殘留的 `.panel-overlay`；有沒有修好要在真的 App 裡照原本的方式試。測試：快速開關後齒輪是平常的樣子，Settings 開著時是按下的，Setup check 開著時不是。
- 點筆記列（側邊欄、首頁）馬上標起來，直到那份筆記打開、那列不在清單裡、或 1.5 秒；別的 shell state（存檔、Claude Code 狀態）不會清掉它。
- 麥克風按下到 `voice_started` 之間保持按下的樣子，不再變灰。

**故意不動的**：輸入框和面板的關閉（鍵盤關的、或副本會讓頁面一直 inert）、首頁和筆記之間、側邊欄、畫布上的元素和結果本身（會改場景版本、弄髒筆記、拆開 undo）、跟著平移縮放的東西、清單的 stagger。下一個東西佔同一個位置時離場就是瞬間的：pill 換成提示；底部的提示在置中的輸入框打開時直接消失。

**Reduce Motion**：只留淡入淡出；位移、縮放、模糊和光帶都拿掉，按下的背景留著。

**離場副本**（`ai.tsx` 的 `useExitCopy`）：東西消失時留一份凍結的副本播離場，`data-leaving`、`aria-hidden`、`inert`、不吃滑鼠，`animationend`（最晚時間加 50ms）就拿掉。同一個東西回來、新的請求、畫布捲動或縮放、換了別的圖（草稿被丟掉，或交出去的元素都不在了）都會馬上拿掉。一次只有一份。進場的提示只往回填（`backwards`），結束後不留 transform／filter，以免 WebKit 的字變糊。

**首頁最近筆記列**：按下和等待中的底色比文字左右各多 8px（文字位置不變，有測試）。這是新的 UI，之後要在 Figma 補一個畫面。

**沒驗證的**（測試都在 Chrome 跑）
- 在真的 WKWebView 裡看過任何一個動態、和 Figma 對照：都沒有。
- mousedown 呼叫 `preventDefault()` 的按鈕（輸入框裡的、提示上的）在 WebKit 裡 `:active` 還會不會出現；不會的話要改成 pointer 事件設 `data-pressed`。
- 動畫結束後的字在 WKWebView 裡是不是清楚。
- 感覺：淡化消失和光帶要用 Web Inspector 放慢 3 倍看，隔天再看一次；1.5 秒對很慢打開的筆記夠不夠。

## 現在做到哪

**第 1–8 部分都寫好、commit 了**（`main`，比 `origin/main` 多 20 個左右的 commit，沒 push（用 `git log origin/main..main` 看）；使用者說 push 才 push）。

| 部分 | 內容 | commit | 審查 |
|---|---|---|---|
| 1 | excalidraw-mac 搬進來、改名 Invic | `80e9ce5`、`eaad45d` | 有 |
| 2 | 伺服器 `/generate`：Agent、畫布工具 `server/src/canvas/`、記憶、log | `cee5730` | 有（Opus xhigh），修正在同一個 commit |
| 3 | 外殼啟動伺服器、`build-app.sh` 編伺服器進 App（只編 arm64） | `78a55d8` | 有（Opus xhigh），修正在同一個 commit |
| 4 | 網頁的 AI 按鈕、輸入框、處理中／完成／失敗；外殼送 `/generate` | `2fa5d8f`、`516ae44` | 有（網頁和 Swift 各審一次），修正在同一個 commit |
| 5 | 草稿一次套上畫布、鎖住並淡化 | `fc6955d` | 有，修正在 `11dd349` |
| 6 | 外殼：一個視窗、筆記是資料夾 | `eb433df` | 有（Opus xhigh），修正在同一個 commit |
| 6 | 網頁：標題列、狀態列、首頁、側邊欄 | `11dd349` | 有，修正在 `d62c6ad` |
| 7 | 外殼：設定、鑰匙圈、Setup check | `06c374a` | 有：審查找到的 12 項在 commit 前修；清單上寫下來的 10 項在程式裡都看得到 |
| 7 | 網頁：Settings、Setup check 面板 | `d62c6ad` | 有，修正在 `7e82652` |
| 8 | 伺服器 `/transcribe` | `8b3c5cf` | 有（Opus xhigh），修正在同一個 commit |
| 8 | 外殼錄音 | `fa3a7fd` | 有（Opus xhigh），修正在同一個 commit |
| 8 | 網頁的麥克風按鈕 | `4e0e114` | 有，修正在 `fb41b23` |
| 收尾 | 拿掉 Swift 的 `excalidraw-mcp` | `1e779fd` | — |
| 9 | 記憶模組 `server/src/memory/`：自己壓縮、Summarizer、"Organizing memory…" | `c607819` | 有（Opus xhigh），修正在同一個 commit；修過的地方再審一次 |

最後一次實測（2026-11-28，`build/Invic.app` 是用現在的程式 build 的，85 MB，zip 41 MB，簽章驗證通過）：

- 測試全過：`web` 138、`server` 116、`mac` 的 `swift test` 51。（第 9 部分之後：`web` 139、`server` 150、`mac` 51；這次沒有在真的 App 裡操作，見最上面那一節的「沒驗證」。）
- **螢幕整段時間都是鎖著的，所以沒有截圖、沒有真的滑鼠鍵盤。** 用暫時的除錯入口（在 App 的頁面裡執行 JS；測完已拿掉，重新 build 後確認不在）操作頁面，以頁面狀態、socket、log、檔案判斷：
  - 啟動：外殼回 `claudeCode.state: "found"`（2.1.332、已登入），狀態列「Claude Code ready」，沒有跳出 Setup check。
  - 首頁、最近的筆記、點列開筆記、用 `open` 開筆記資料夾、標題列和狀態列的文字、側邊欄開關和標記：正常。
  - 草稿流程（真的 Haiku）：處理中畫布維持 2 個東西、交出去的那個鎖住；完成後一次變 8 個；提示上的 Undo 一次退回 2；redo 回到 8；存檔裡沒有鎖。Cancel：0.28 秒出現取消的提示、畫布不變、log 記 `cancelled`、4 秒後沒有 `claude` 子程序。
  - 記憶：`memory.jsonl` 在筆記資料夾；關掉 App 重開後再問，不用工具就答得出之前畫了什麼。
  - 設定面板、改模型、從狀態列開的 Setup check 和它的 Continue：正常。頁面沒有 console 錯誤，字型都載得到。
- 不靠畫面查過的：只會開一個 Invic；伺服器只聽 127.0.0.1、沒 token 回 401；正常關閉和 `kill -9` 後伺服器 1 秒內消失；伺服器被殺會自動重啟一次。

還沒做的：

- **在真的 App 裡看畫面、對照 Figma。** 需要螢幕解鎖。到現在所有的 Figma 對照都是無頭 Chrome 的畫面（`docs/figma/built/`）。沒在 App 裡做過的操作：新筆記的存檔視窗、關閉鈕／⌘W 收起視窗再從 Dock 回到首頁、自動存檔（切換筆記、⌘W、結束時不再問；資料夾不見時的提示）、從 Finder 點兩下開啟、語音、STT 的 Test。
- `docs/excalidraw/` 裡三張圖的原始檔還是舊的標籤（`backend-components`、`backend-generate-flow`、`request-flow`）。
- **AI 直接畫在畫布上**（2026-11-30 使用者考慮過、先擱著，先用載入框）：(1) AI 不經草稿、直接畫到畫布上：就不需要載入框，但 Undo 會變成每個工具呼叫一步、Cancel 會留下畫到一半的東西、自動存檔會存到一半的結果、和使用者同時的修改會衝突、AI 自己改正時畫面會跳。(2) 折衷：請求進行中把草稿半透明地畫在畫布上，只是預覽，最後才一次套用；Undo、Cancel、存檔都不受影響，但比載入框多很多工。

實測時發現、沒改的：

- 畫布工具（`get_scene`、`add_elements` 等）在 AI 請求之外一律被頁面拒絕，所以不能再用 `bridge-call.mjs` 從外面讀或改畫布；`status`、`diagnostics`、`window_info`、`zoom_to_fit` 還能用。
- 從終端機啟動 Invic 時，終端機的環境變數會整個傳給伺服器（設計如此；只有 `ACCESS_TOKEN` 和 `STT_*` 在啟動 Claude Code 前拿掉）。從 Finder 啟動沒有這個問題。
- 舊格式的「最近檔案」沒有轉成新的「最近的筆記」，新的清單從空的開始。
- File 選單多一個「Close All」，推測是 AppKit 自動加的，沒在畫面上看過。
- 被取消的請求會留在記憶裡（截圖和一句「使用者中斷了請求」），AI 之後會提到它。

其他要知道的：`8b3c5cf` 誤帶了刪除 `StartWindowController.swift`，到 `eb433df` 才恢復 `mac/` 可 build；審查用的兩個 `git worktree` 登記還在（指到暫存資料夾裡的 `rv-fc6955d` 和 `wt`），要拿掉用 `git worktree remove`，沒有替使用者刪。

## 要使用者決定的事

做的那一晚使用者不在，下面每一項都先做了一個選擇，他還沒確認。

- **完成提示上的 Undo 按鈕**：Figma 有，他之前說不做撤回按鈕。留著，只等於按一次 ⌘Z；畫布一有別的變化（選取也算）它就消失，所以不會 undo 到使用者自己的步驟。
- **`memory.jsonl` 裡有帳號 email 和一些 id**（Claude Code 寫進紀錄的）：照存，沒拿掉。筆記資料夾分享給別人時會帶出去。
- **Figma「缺少的畫面」那一頁 14 個 agent 畫的提案**（`docs/figma/missing/`：A1–A4、H1、N1、S1、T1–T3、V1–V4），和沒有設計的狀態自己寫的字串（例如 Claude Code 沒回應、鑰匙圈讀不到金鑰、STT Test 成功、錄音失敗）：都照提案做了。
- **單獨的 `.excalidraw` 檔**：要先「Move into New Folder」（搬進旁邊一個同名的新資料夾）才能打開。
- **拿掉 Save As**：另存會把畫布和記憶分開。
- **伺服器當掉只自動重啟一次**；因為改設定而重啟之後重新算。
- **淡化用 35% 白**（設計沒有給數值）。
- **衝突時以使用者的修改為準**：同一個東西兩邊都改了，AI 對它和綁在它身上的東西的修改都丟掉。
- **STT 的 Test 每按一次送一筆很小、要計費的請求**（半秒靜音，走 `/transcribe`）。
- **Setup check 4（版本太舊）的登入那一項顯示「Not checked yet」**：舊版可能不認得 `auth status`，所以不查。
- **啟動時打開的 Setup check 關不掉**：如果誤判成「沒回應」（每次查最多 10 秒），使用者會被擋住，直到 Check Again 通過。
- **每次聽寫轉出的文字都寫進 log，留 30 天**，使用者沒送出也一樣。
- **錄音中按 Esc**：取消錄音並關掉輸入框。
- **時間格式跟系統的 12／24 小時設定。**
- **首頁的「View all」在原地展開**（沒有另一個畫面）。
- **第三層文字（tertiary）的顏色對比低於 AA**：是設計變數本身的值，沒改。
- **AI 做完後畫面不再縮放到全部**：只有結果不在畫面裡時才移過去。
- **一次只能開一個 Invic**（`LSMultipleInstancesProhibited`）。
- **自動存檔拿掉了「沒按 ⌘S 就不會寫進檔案」這層保護**：AI 動錯了 2 秒後就進檔案，剩下 ⌘Z 和叫 AI 還回來。
- **存不了時關筆記多一個「Don't Save」**：不然資料夾被刪掉時筆記關不掉、App 也結束不了。按了修改留在復原副本，下次打開這份筆記時回來（使用者確認保留這個按鈕，但不能丟掉唯一的一份）。
- **自動存檔只看畫布檔裡有的東西**：元素、圖片、背景色、格線；所以換背景色現在也會存（以前 ⌘S 不會），換深淺色不存。
- **HTTP 碼**：`cancelled` 499（借 nginx 的）、`stt_failed` 502、`stt_not_configured` 503。
- **看不懂格式的記憶檔**：不清空，這次請求回 `agent_failed`，檔案原封不動。
- **畫布工具 10 秒內沒接上**也回 `unexpected_tools`。
- **錯誤分類**：`authentication_failed`、`oauth_org_not_allowed`、`account_on_hold`、`verification_required`、`cloud_credential_error` 算 `claude_code_unavailable`；`billing_error` 和 Claude Code 的 `api_error`（`usage_limit_reached`、`model_requires_usage_credits`）算 `usage_limit`；`rate_limit` 不算，`rate_limit_event` 的 `rejected` 只在看到 Claude Code 沒標 `is_api_error_message` 的錯誤訊息時才算（2026-11-29 改的，見「AI 失敗的原因代碼」）。實際的訂閱額度用完回哪一個沒驗證。
- **記憶寫不進去時**：AI 做完也回 `agent_failed`，網頁把草稿丟掉、畫布不變（因為 AI 下次不會記得這次）。
- **設定改了之後的重啟**：等送出的請求都回來，再等 3 秒；連改幾個欄位只重啟一次。
- **Claude Code 最低版本 `2.1.332`**（量 SDK 時用的那一版）；更新的版本當作可以用。
- 2a：`runAgent` 的輸入分成 `rules`（固定的系統提示）和 `content`（這次請求的訊息）；多一個錯誤種類 `cancelled`。

### 還沒決定的（之前就開著的）

- 主色要不要改回和 icon 完全一樣的 `#3D6BFF`。沒說就維持 `#3C69FD`。
- icon 在 Figma 首頁 22px、白底上外框很淡，要不要加細框。

## 只有使用者的 Mac 能驗證、還沒驗證的

- 自動存檔在真的 App 裡：停 2 秒寫檔、切換／⌘W／⌘Q 不問、App 不在前面和睡覺前存、`kill` 時存、資料夾不見時只提示一次。
- 真的麥克風和 macOS 的權限視窗。
- 真的 STT 服務（還沒有金鑰）；Settings 的 Test。
- 真的鑰匙圈（測試都用假的）：存、讀、讀不到時的對話框。
- Claude Code 沒登入（只用假的 `claude` 模擬過）。
- 訂閱額度用完實際長什麼樣。
- 真的模型上按 Cancel 後 Agent 和畫布工具真的停下、`claude` 子程序消失。
- 重新 build 的 App：整條路（選取 → AI → 草稿 → 一次套上 → Undo）、單一視窗、首頁、側邊欄、設定、Setup check；App 被 `kill -9` 時伺服器跟著結束；包進 App 的那一份編好的伺服器真的叫模型。
- 每個畫面在真的 App 裡和 Figma 對照（做的那一晚螢幕鎖著，沒截到圖）。
- 啟動畫面用眼睛看：視窗出現時有沒有一瞬間全白、首頁的最近筆記是不是一開始就在、從 Finder 打開筆記時完全沒有首頁、畫布那塊不閃白也沒有「Loading scene…」、側邊欄開關在第一個畫面就在對的位置（紅綠燈的真實位置在 init 時已經算好，只在測試裡用假的值）、打開後不用點就能用快捷鍵、首頁圖示在 React 換掉外殼時不閃（無頭的 WKWebView 小程式裡同一個網址的圖不會再要一次、新的 `<img>` 立刻 complete，所以沒改；真的 App 裡沒看）。量的時候螢幕鎖著（網頁是「隱藏」狀態），只量到各步驟的時間，沒看到畫面。
- 深色模式在真的 App 裡：啟動時視窗和 WKWebView 第一格之前不閃白（`drawsBackground` 關掉之後）、Dark／Light 改回 System 時 Swift 解除釘住和訊息的先後、首頁 live resize 時視窗邊的顏色、System 時切 Mac 的深淺色整個 App 跟著變、紅綠燈和深色視窗、每個深色畫面和 Figma「Dark mode」頁對照。
- 側邊欄列出專案（2026-11-29）：真的 App 裡的樣子、Finder 裡新增／刪除／改名／拷貝筆記資料夾時清單跟上、App 回到前景時重列、⌘N 的存檔面板從專案資料夾開始、Reduce Motion 時長名字的提示、~/Desktop 這種大資料夾列表的時間。
- ⌘W 的存檔問題還開著時網頁的程序結束：問題結束後回首頁（`closeNote` 結束 `opening`）。沒有測試能做到，沒驗證。
- （舊設計的項目，已不適用：SDK 自動壓縮關掉了）在真的設定（門檻 267,000）下壓縮；Sonnet、Opus 上的自動壓縮；很長的真實對話壓縮後 AI 還記得多少。（自動壓縮本身在 Haiku、視窗 100000 時試過了，見下面的實驗。）

這些在 PR 或這份筆記裡明白列成「沒驗證」，不要寫成已完成。

## 已經定案的設計（摘要）

### 架構

- Mac 桌面 App，名字 **Invic**（bundle id `io.github.tinggeorge.invic`，資料夾 `~/Library/Application Support/Invic/`）。只支援 Apple 晶片。
- 三塊：Swift AppKit 外殼（`mac/`）、WKWebView 裡的 React 網頁（`web/`）、Bun 伺服器（`server/`，編成單一程式 `Contents/MacOS/invic-server` 包在 App 裡，由外殼啟動）。
- **外殼留 Swift，而且只留薄薄一層**：視窗、選單、開檔存檔、啟動伺服器、存設定、檢查 Claude Code、錄音。2026-11-28 查過「fork 官方 Excalidraw 加 Electrobun、全部用 TS」，決定不換：Electrobun v2.0.7 缺存檔對話框、系統的最近檔案、網頁當掉的偵測、`alert`/`confirm`、全螢幕事件和深淺色 API、資料夾型文件；麥克風、簽章後叫起 Claude Code、Agent SDK 跑在它的工作執行緒這三項從文件無法確定；只有一個維護者，v2 才三個月。只讀了文件和原始碼，沒有實際跑。
- **不 fork Excalidraw**，繼續用 `@excalidraw/excalidraw` 套件。
- **畫布外面的畫面全部用 React 做在 `web/` 裡**（首頁、側邊欄、標題列、狀態列、設定、Setup check），和畫布在同一個 WKWebView。AppKit 的首頁和設定視窗已經拿掉，不要再用 AppKit 做新畫面。
- **畫面要的資料全部經過外殼**：外殼用 `set_shell_state` 把整個狀態（開著的筆記、最近的筆記、Claude Code 狀態、設定）交給網頁；網頁用 `postMessage` 送指令。網頁不直接連伺服器、不碰檔案，token 只有外殼知道。約定在 `CanvasController.swift` 最上面。
- **畫布工具用 TypeScript 寫在 `server/src/canvas/`**，和伺服器同一個程序，用 Agent SDK 的內建 MCP 交給 Claude。Swift 的 `excalidraw-mcp` 已拿掉，App 外面的 agent 不能操作畫布。
- **AI 用哪個模型由使用者在設定裡選**：Haiku／Sonnet／Opus，預設 Sonnet。外殼存這個值，每次 `/generate` 帶著它（短名 `haiku`、`sonnet`、`opus`）；伺服器只接受這三個值並明確傳給 SDK；換模型不重啟伺服器。換模型後那份筆記的快取要重新建一次。
- Claude Code 用使用者已裝好、已用訂閱登入的那一份，不載入使用者的設定，不需 API 金鑰。
- 兩個端點：`/generate`、`/transcribe`。不逐字串流，等待時顯示載入動畫。
- 語音：OpenAI 相容的 STT API，使用者自己的金鑰（存在鑰匙圈）；錄音由外殼做。
- 整個專案只用 Bun 安裝套件。`web/` 的 build 和測試還是用 Node 跑（由 `bun run` 啟動）。

### 畫面

- 一定照 Figma 做：版面、間距、顏色、文字、狀態。看不到的畫面不要自己設計，停下來向使用者要。
- 一個視窗，一次開一份筆記。上面細的標題列（側邊欄開關、標題、設定齒輪），下面細的狀態列（筆記的資料夾、Claude Code 狀態），底色和中間一樣白，只用很淡的線隔開。
- **啟動不閃**（2026-11-28）：`web/index.html` 裡有一份「啟動外殼」，是第一個畫面的框（標題列、狀態列、首頁固定的部分；從筆記啟動時是那份筆記的畫布框和標題），用和 React 一樣的元素和 class、同一份 CSS，在 JS 跑之前就畫出來；React 掛上時同一次 commit 換掉它。首頁的最近筆記（前 5 列、「View all (N)」、沒有筆記時那一行）外殼也照 `shell.tsx` 畫好，所以首頁第一個畫面就完整；從筆記啟動時側邊欄的專案標頭和第一頁的列（用使用者的日期格式）外殼也畫好（2026-11-29 起，見最上面「側邊欄列出筆記所在的專案」）。外殼用 WKUserScript 在文件開始前放進 `window.__invicSession`（`JSON.parse` 一個字串，裡面的東西只是資料，不會被執行；和 `__native__/session` 同樣的內容，fetch 留著給沒有它的時候；網頁讀完就刪掉），同一段也設好紅綠燈結束的位置。素材庫不在 session 裡（大的素材庫不拖慢第一個畫面）：Excalidraw 要的時候網頁才拿 `GET __native__/library`，存檔前它也再拿一次來套上改動（以前每次都給它啟動時那一份，同一次開 App 裡第二次加進素材庫會把第一次加的弄丟；測試「two library adds in a row」）。從筆記啟動時，畫布那塊在 Excalidraw 準備好之前維持外殼的顏色（深色主題是 `<html data-theme="dark">` 下的 `#121212`），Excalidraw 的「Loading scene…」藏起來，Excalidraw 一開始就用那個主題（`theme` prop，`toggleTheme: true` 讓主題開關還在）。從 Finder 打開筆記啟動時，ShellState 的 `opening` 讓網頁先顯示那份筆記的畫布，不經過首頁；打不開就回首頁。`web/test/web.test.mjs` 的「startup shell and session」在外殼和 React 的畫面不一樣時（包括首頁的列）、或從開始到 ready 有任何一格畫布變色、出現 Loading、主題不對時會失敗。
- 視窗一開始用存好的主題的外觀：d6c383a 收回過（那時首頁只有淺色），做深色模式時重做了（見「深色模式」）。「啟動時打開上次的筆記」做好了：那份筆記傳給 `CanvasController(opening:)`，再像 Finder 那樣打開（見「Swift 外殼的使用體驗」）。
- 筆記是資料夾：New Note 先用系統的存檔視窗選名字和位置；Open 可以選資料夾或裡面的畫布檔。關閉鈕或 ⌘W 存好、關掉筆記並收起視窗，在首頁也只收起視窗；App 留在 Dock，點圖示回到首頁，結束用 Dock 的 Quit 或 ⌘Q。
- 側邊欄開著筆記時預設打開（2026-11-29 起，見最上面「畫布選單和側邊欄」），首頁沒有；放開著的筆記所在專案（上一層資料夾）的筆記，一次 10 份，上面是資料夾的名字，旁邊有 ＋（New Note…）和資料夾（Open…）（2026-11-29 起，見最上面「側邊欄列出筆記所在的專案」）。側邊欄和首頁的筆記都照最後編輯（存檔）的時間排，像 Apple Notes：點一列切換筆記不會讓列跳動，改過（自動存檔）後那份才排到最上面；側邊欄的時間也是最後編輯的時間。（這個排序只有單元測試驗證過，沒有在真的 App 裡檢查。）首頁是置中的窄欄。
- 設定和 Setup check 是跳出的面板：同一個大小（800×584）、置中、四邊留白一樣、放不下就上下捲。Claude Code 有問題時 Setup check 啟動就打開，檢查通過之前關不掉。
- 介面文字用英文。使用者很在意風格統一、不要大色塊、要簡約。
- 深色模式照 Figma 的「Dark mode」頁做了（2026-11-29，見最上面「深色模式」）；主題（System／Light／Dark）管整個 App。
- **主色是藍色，不是 Excalidraw 的紫色。** Figma 的 `App` 頁 2026-11-28 已改；網頁用 CSS 把 Excalidraw 的紫色蓋成這組藍（`2fa5d8f`）：

  | 原本 | 現在 | 用在哪 |
  |---|---|---|
  | `#6965DB`（含各種透明度） | `#3C69FD` | 主色：選中的工具、主要按鈕、選取框、AI 圖示（變數 `color/accent`） |
  | `#4A47B1` | `#2246CC` | 較深：選中色塊的外圈 |
  | `#030064` | `#001352` | 很深：選取標籤的字、選中選項的圖示 |
  | `#E0DFFF` | `#D6E3FF` | 淡：選取標籤、選中選項的底 |
  | `#CECAF9` | `#BBD0FF` | 淡：不透明度滑桿 |
  | `#EFEEFB` | `#E9F0FF` | 很淡：側邊欄選中的列（變數 `color/bg/selected`） |
  | `#F1F0FF` | `#ECF2FF` | 很淡：AI 按鈕 hover |

  - 主色是 `#3C69FD`，不是 icon 的 `#3D6BFF`：白字放在 `#3D6BFF` 上對比 4.43，不到 AA 的 4.5；`#3C69FD` 是 4.53。
- icon 定案（B · Corner：紙白圓角方塊、黑色轉角線、藍點），在 `mac/Resources/AppIcon-1024.png` 和 `AppIcon.svg`，打包腳本從那張 PNG 產生 icns。

### AI 和畫布

- 叫 AI 的方式：固定的 AI 按鈕，選了東西時選取框旁邊也有一個小的；按下去打字或語音。先選了東西 AI 就知道指的是哪些。
- 請求附畫布的截圖（PNG、base64、長寬設上限）；拿不到截圖時可以不附。
- AI 用六個畫布工具放、改、刪；結果是一般圖形和文字。沒有 `clear_canvas` 和 `zoom_to_fit`，不加「畫表格」的工具。範圍靠提示詞（`server/prompts/rules.txt`），不加程式限制。
- 2026-11-30：提示詞新增「Questions」：使用者問問題時，AI 把答案寫在畫布上、放在問題所指的東西旁邊；回覆只剩一句純文字（不用 Markdown），說明答案放在哪裡。原因：owner 發現問「這張圖在說什麼」時，AI 回了一大段 Markdown，畫布上卻什麼都沒畫。真的測試：新筆記會答在畫布上；但對話紀錄裡已經有文字回答的筆記，就算加強了規則，還是繼續用文字回答（紀錄比系統提示更有分量）。所以每個請求最後都附上 `prompts/reminder.txt`（一句提醒，放在使用者訊息最後，靠近請求；規則不動，提示快取才會命中）。**這句提醒還沒用真的模型驗證。**
- **草稿**（`web/src/draft.ts`）：請求開始時網頁複製一份畫布，工具都對草稿做；收到 `done` 才一次 `updateScene` 套上畫布（一個 ⌘Z），其他結果整份丟掉。只套 AI 改過的東西，使用者同時的修改留著；衝突時使用者贏。請求以外的工具呼叫一律拒絕。
- **鎖**（`web/src/lock.ts`）：交給 AI 的東西用 Excalidraw 自己的 `locked` 鎖住，蓋 35% 白變淡；鎖不會變成 undo 步驟、不會讓筆記變成「Edited」、不會進存檔和剪貼簿。畫布其他地方照常可以改。
- 畫布右下角的「AI agent connected」已拿掉。
- `update_elements` 給沒有標籤的方框、橢圓、菱形或箭頭 `{id, text}`，會幫它加一個置中的標籤（顏色、角度、字型照改完的圖形），跟著圖形移動；圖形為了放下標籤變高時，連著的直箭頭會重新接到新的邊上。同時修好：改字之後文字沒有重新換行、量尺寸（Excalidraw 0.18.1 的 `restoreElements` 沒有 `repairBindings: true` 就不會重算）。只在測試頁驗證過，沒有在真的 App 裡讓 AI 實際做過；彎的或只有一端接著的箭頭在圖形變高時不會跟著調整。
- **畫布工具補齊**：AI 能改到畫布的每個部分，工具還是那六個。
  - `get_scene` 用 `add_elements` 吃的格式列出來，由後往前（z-order）：只列不是預設值的樣式；標籤是 `label: {id, text, 樣式}`；箭頭兩端是 `start`／`end: {id}`；也列 `frameId`；角度到小數第 4 位（以前第 1 位，最多差 3°）。把輸出換掉 id（標籤的也換）給回 `add_elements`，畫出來大致一樣（差在哪見下面的限制）；原樣給回 `update_elements` 不會改到東西：已經是那個值的欄位當成沒改（`x, y, width, height, points` 差不到 0.05，因為列出時四捨五入到 0.1；角度差不到 5e-5），留原來的值，連著的箭頭不重新走線，標籤不重新排、不重新量，舊圖的 Virgil（1）也不會變成 Excalifont。測過：`add_elements` 畫的、`load_scene_json` 讀進來的、`add_mermaid` 畫的。置中或靠右的文字，`x, y` 一律是左上角（以前 Excalidraw 把它當成對齊的那一點）。
  - 標籤的 `id` 只給複製用：拿它當箭頭的一端、frame 的 `children` 或 `update_elements` 要改的東西，會被拒絕，錯誤訊息指出它的形狀（以前箭頭會接到標籤上，Excalidraw 自己不讓；標籤會被單獨放進 frame；改字級會偏離中間）。
  - image、freedraw、embeddable、magicframe 會列出來，但 `add_elements` 做不出來，說明裡有寫。
  - `update_elements`：`label` 可以是物件，改標籤的字和樣式（字級、字型、顏色、透明度、對齊）；標籤照對齊方式放（以前一律置中），算法和 Excalidraw 的 `computeBoundTextPosition` 一樣（橢圓、菱形的取整也一樣）。改形狀的 `opacity`、`locked`，標籤跟著（和 Excalidraw 自己一樣）。`start`／`end` 給 `{id}` 接到別的東西、給 `null` 斷開；兩端都接著的直箭頭重新走線，其他只移那一端，彎的點不動。把一端接到另一端那個東西上（兩端同一個）又沒給 `x, y, points`，會被拒絕（以前箭頭縮成一點）；兩端對調可以。`frameId` 可以改（frame 的 id 或 `null`），標籤跟著。移 frame 時裡面的東西一起移；frame 裡的箭頭，接著的東西沒有跟著一起移的（例如一端在 frame 外），不整條移，照兩端重新走線，所以還是接著。
  - `add_elements`：frame 的 `children` 可以是畫布上已有的東西（`frameId` 由網頁自己設，不靠 Excalidraw 的轉換，它遇到不在同一次呼叫裡的 id 會丟錯）；新的東西也可以直接給 `frameId`。標籤的 `id` 會照用，所以也要不重複。新的東西照給的順序由後往前疊（以前接到 `{id}` 的箭頭一律放在最上面）。標籤拿形狀的 `opacity`（除非給了 `label.opacity`）、`groupIds`、`locked`：以前 Excalidraw 的轉換給預設值，opacity 0 藏起來的字給回去會看得到。
  - 刪 frame：裡面的東西留著、移出 frame，和 Excalidraw 0.18.1 自己的刪除（`actionDeleteSelected`）一樣。
  - 拿掉 `add_elements`／`add_mermaid` 從來沒被讀過的 `zoom_to_fit` 參數（網頁的 `zoom_to_fit` 方法還在，Mac App 自己用）。
  - 草稿（`draft.ts`）：AI 把東西移出 frame（刪 frame 或改 `frameId`），使用者同時改了那個 frame，以前會只套一半（frame 留著、裡面的東西被移出）；現在兩個版本的指向都看，整組丟掉。
  - 工具說明比 HEAD 多 582 字、參數少 230 字：每次請求多約 352 字。
  - 沒驗證：沒有用真的模型試過 AI 會不會照這些格式用；只在測試頁的 Chromium 跑過。已知的限制（給回 `add_elements` 不是每個地方都一樣）：每條箭頭給回 `add_elements` 時，Excalidraw 的轉換都會把兩端移 0.5 px（`bindLinearElementToElement` 沒有 `start`／`end` 也會跑，不只有標籤的）；接著的箭頭的 `focus`／`gap` 不列，給回去變成 0／6；elbow 箭頭給回去變成普通箭頭；複製時 `groupIds` 照用，複本和原本會在同一組（要分開，換掉 `groupIds`）；標籤一律放在它的形狀上面一層，`add_elements` 給箭頭的端點畫的形狀放在最上面；舊圖的 Virgil 字型（1）給回 `add_elements` 會變成 Excalifont；elbow 箭頭不能改兩端；請求中使用者刪掉 AI 剛放東西進去的 frame，這個衝突抓不到（那個東西會指向已刪的 frame）；移 frame 時，frame 裡接著 frame 外東西的箭頭，彎點不跟著 frame 移，另一端沒接東西的話那一端也不動（`ponytail:`）；形狀上的 `textAlign`／`verticalAlign`（不在 `label` 裡）還是寫在形狀上，不會給標籤；`frameId` 指到一個不在它範圍裡的 frame 時，東西照樣看得到（不會被裁掉），只是算在那個 frame 裡；固定寬度會換行的文字給回 `add_elements` 會重新量寬度。以前就有、這次沒改：AI 的一步碰到某個形狀後按 ⌘Z，接在那個形狀上的彎箭頭會被 Excalidraw 自己重新調整（彎點會移），HEAD 上用 `add_elements` 也一樣。
- **請求結束後輸入框留著**（`web/src/ai.tsx`，Figma `缺少的畫面` 的 A5、A6）：完成、失敗、取消之後，輸入框不關，結果的提示（有 Undo 就留著 Undo）在旁邊，鍵盤在輸入框裡，不用再按 AI 按鈕就能接著問。沒選東西時提示在置中的輸入框上面 12 pt（像聊天）；輸入框在選取框下面時，提示照常在底部，碰到輸入框才移到它上面（量提示真的高度，長訊息換行也不會蓋住輸入框）。
  - 使用者在請求進行中動過畫布（在畫布上按了鍵，例如 R 換工具、空白鍵平移，或按了滑鼠），或結果落地時正在拖、畫、打字在標籤或面板裡：只出提示，不搶鍵盤（跟以前一樣）。平移不在 Excalidraw 的 gesture 狀態裡（`cursorButton` 平移時不會變成 down），所以靠「請求中動過畫布」來抓。
  - 鍵盤：Tab 到 Undo 按 Enter，鍵盤回到輸入框；在提示的按鈕上按 Escape 跟在輸入框裡按一樣，關掉輸入框；用鍵盤按 Cancel 之後輸入框也會開回來。輸入框用 `aria-describedby` 指向提示的文字。
  - **D1（使用者決定）**：輸入框有鍵盤而且是空的時，Edit 選單的 ⌘Z / ⇧⌘Z / ⌘C / ⌘X / ⌘A 作用在畫布（⌘V 例外：貼上留在輸入框，因為常把問題貼進來；網頁回 `native: true`，Swift 不用改）（`web/src/bridge.ts` 的 `isEditingText`，`editState.textEditing` 也跟著變，App 才會把選單指令交給網頁）；做完鍵盤回到輸入框。框裡有字時照舊作用在字上。空的意思是一個字都沒有（只有空白也算有字）；轉文字中欄位顯示空的，也算空。
  - **D2（使用者決定）**：輸入框是空的時，在畫布上按下滑鼠就關掉輸入框，提示和 Undo 留著；框裡有字就不關。錄音中也不關（自己決定的：不要讓一下點擊丟掉錄音）。
  - 沒驗證（只在測試頁的 Chromium 跑過）：真的 App 的 WKWebView 裡結果落地時鍵盤會不會真的進到輸入框；選單的 ⌘Z 在空的輸入框時有沒有照 `textEditing` 交給畫布；VoiceOver 會不會念出提示（`aria-describedby`）。已知：語音錯誤的提示蓋掉結果提示、之後結果提示再出現時，螢幕閱讀器可能會再念一次結果，沒有處理。

### 記憶和快取

- 一份筆記是一個一般資料夾，裡面一個畫布檔 `<資料夾名>.excalidraw`（標準格式）和一個記憶檔 `memory.jsonl`。打開時缺畫布檔就補一個空白的；缺記憶檔就從空白的記憶開始。
- 記憶是 Agent SDK 的對話紀錄，透過 `SessionStore` 轉接器（`server/src/memory/store.ts`）存在筆記的資料夾裡。一個檔就夠：要接續的對話編號從檔案裡讀。
- **記憶檔只放 AI 下次會讀到的內容，不是流水紀錄。** 不設保留期限。每次打開記憶時，把最後一個壓縮點之前、SDK 不會再送給模型的內容拿掉（壓縮點列為「保留」的訊息要留著）。看不懂的格式永遠不清空，請求改成失敗。
- **壓縮自己做**（2026-11-28 取代「SDK 在 30 萬自動壓縮」）：規則和做法見最上面那一節。舊設計量到的數字（視窗 100 萬、固定留 33,000、小於 100000 的值被忽略）留在下面「記憶的實驗」。
- **圖片照原樣存進記憶檔**（請求附的截圖和 `render_image` 的結果），不換成文字。原因是快取：快取從頭比對，截圖在每次請求的最開頭，換成字之後下一次讀回來會整段對不上，要用原價重算。
- 快取有效期是 1 小時（使用者說的，沒有另外查證）。
- **寫提示詞要守的規則**：系統提示只放固定的規則文字；這次請求才有的東西（使用者的話、選了哪些東西、截圖）放在對話訊息裡。不然每次都從最前面整個重算。
- 每次回應的 `cache_read_input_tokens` 寫進 log，用來確認真的有命中。
- 畫面上不放「清掉這份筆記的記憶」的動作。想重來的人自己刪掉記憶檔。
- 授權簡單處理：把 Agent SDK 列進第三方授權清單，不另外查證。

### 從上游繼承來的東西

- **介面只用英文。** App 自己的中文字串和照系統語言切換的邏輯 2026-11-28 已拿掉，Excalidraw 的介面語言固定 `en`。Excalidraw 自己的各國語言檔還會被打包（約 1.1 MB，不會被載入），沒有處理。沒驗證：系統第一語言是中文或日文時，畫布上非手寫字型的中文字會不會被挑到不同的備用字型（`<html lang>` 固定 `en`）。
- **程式裡的舊名字**：環境變數已改成 `INVIC_HOME`。其他的不改：Swift 的 package 和 target 名字（`ExcalidrawMac`、`ExcalidrawApp`）、`excalidraw://`、`.excalidraw` 檔案類型。它們在裡面看不到，改了沒有好處。

## 之後要拿掉的東西

| 東西 | 狀態 | 要一起動的 |
|---|---|---|

其他的（Swift MCP、外部 agent 的 setup、「AI agent connected」、AppKit 的首頁和設定視窗、universal build、每個工具直接 commit 到畫布、連到 excalidraw-mac README 的 Help）都已經拿掉。

## 做事的順序（之後的部分也照這樣）

每一部分：先寫明「怎樣算完成」→ 子代理寫 → Opus xhigh 的子代理審查 → 問題修完 → **commit 一次** → 才做下一部分。

### 後端照設計做；遇到做不到的時候

使用者 2026-11-28 說的：

- **後端的實作要照他的設計做**（`backend-architecture.html` 和這份筆記）。他最重視後端的設計。
- 標成「未驗證」的做法試出來不行時，**先自己想辦法**：上網查有沒有人解決過、試別的做法。
- 解法只需要改前端的程式：可以，直接做，記在「要使用者決定的事」。
- 解法會和後端的設計衝突，或真的做不到：停下來問他。整體不要和架構文件有太大的出入。

## 實測過的事實

### Agent SDK 的行為（2026-11-27，使用者的 Mac）

SDK `@anthropic-ai/claude-agent-sdk` 0.3.332，Claude Code 2.1.332，用 Bun 跑，`settingSources: []`，一個叫 `canvas` 的 MCP。實驗程式：[`experiments/sdk-options.ts`](experiments/sdk-options.ts)。當時用的是舊的 Swift 畫布 MCP（它有八個工具），而且 Invic 沒開文件，所以這一組只證明了管線通。

**工具限制（當時量的）**

```ts
tools: [],                         // 沒有內建工具
allowedTools: SIX,                 // 六個 mcp__canvas__* ；少了它每次呼叫都被拒絕
disallowedTools: ["mcp__canvas__clear_canvas", "mcp__canvas__zoom_to_fit"], // 從清單拿掉（Swift 版才有這兩個）
permissionMode: "dontAsk",         // 沒預先允許的一律拒絕，不會問
mcpServersDelivery: "initialize",  // 不加會印 deprecation 警告
```

- 現在的 TS 畫布模組只有六個工具，所以程式裡沒有 `disallowedTools`；現在實際用的選項在 `server/src/generate/agent.ts` 和 `backend-architecture.html` 第 3 節。
- 這樣 init 訊息的 `tools` 剛好是那六個，`mcp_servers` 是 `[{name:"canvas", status:"connected"}]`。
- 只寫 `allowedTools`（沒有 `tools: []`）會多出 28 個內建工具。`tools` 裡寫 MCP 的名字不會過濾 MCP 工具。
- MCP 沒接上：init 的 `tools` 是空的、status 是 `failed`，但這次執行照樣「成功」，所以一定要自己檢查。

**檢查工具清單的時機**

- 串流輸入模式下，init 要等第一則使用者訊息送出後才來。在 init 時 `abort()` 擋不住第一次模型呼叫。
- 不花模型回合的檢查方式：送訊息前 `await q.initializationResult()` 和輪詢 `q.mcpServerStatus()`（一開始是 `pending`，約 0.3 秒變 `connected`）。注意 `mcpServerStatus()` 列的是沒過濾的工具；過濾後的清單只在 init 訊息裡。現在的程式兩個都做。

**中止**

- `abortController.abort()` 不是立刻生效：呼叫後約 2 秒 `for await` 才丟出錯誤（`instanceof AbortError`，訊息 `Claude Code process aborted by user`），這段時間裡**已經送出的工具呼叫還是會執行**。
- `await q.interrupt()` 才是快的：約 40 毫秒，還沒執行的工具呼叫會被拒絕、不會跑；之後來一個 `error_during_execution`（`terminal_reason: "aborted_tools"`）的結果，再丟出一般的 `Error`。`interrupt()` 只在串流輸入模式可用。
- 取消時先 `interrupt()` 再 `abort()`。`claude` 子程序約 1 秒內消失。

**圖片和系統提示**

- 帶圖片一定要用串流輸入：`{type:"user", parent_tool_use_id:null, message:{role:"user", content:[{type:"text",…}, {type:"image", source:{type:"base64", media_type:"image/png", data}}]}}`。
- `systemPrompt` 給一般字串可以用。不給的話看起來是空的（不是 Claude Code 的預設提示），這點是推論。

**結果和錯誤**

- 每一種出錯的結果之後，iterator 都會再丟出 `Error("Claude Code returned an error result: …")`。要用 try/catch 包住，並以先收到的 result 訊息為準。
- 超過回合數：`subtype: "error_max_turns"`。
- 找不到 Claude Code：一開始就丟出 `Claude Code native binary not found at …`。
- 模型名字錯：assistant 訊息 `error: "model_not_found"`，結果是 `subtype: "success"` 但 `is_error: true`。**所以不能只看 `subtype`，要看 `is_error`。**
- 沒登入、額度用完沒有實測（不能為了測試登出）。型別裡有：assistant 訊息的 `error`（`authentication_failed`、`rate_limit`、`billing_error` 等），和 `rate_limit_event`（`status: "allowed" | "allowed_warning" | "rejected"`）。

**模型和速度**（「say ok」，各一次，從開始到結束）

| `model` | 實際模型 | 第一個回應 | 全部 |
|---|---|---|---|
| 不給 | claude-opus-5-5 | 3.6 秒 | 6.4 秒 |
| `sonnet` | claude-sonnet-5-5 | 1.6 秒 | 5.0 秒 |
| `opus` | claude-opus-5-5 | 2.1 秒 | 5.0 秒 |
| `haiku` | claude-haiku-5-5 | 1.6 秒 | 4.2 秒 |

- 啟動到 init 約 0.2–0.3 秒。最後一句話之後還要等 1.6–2.4 秒結果才來，再 0.6–0.9 秒 iterator 才結束。

**其他**

- 一次 Opus 的測試回報了不合理的費用（`total_cost_usd` 約 1.03）；2026-11-28 的 Haiku 實驗也有幾次這樣。原因沒查。

### 做 `/generate` 時用真的模型才發現的（2026-11-28，`cee5730`）

- **Bun 預設 10 秒沒動靜就關連線**，會把久一點的 AI 請求取消掉：`index.ts` 設 `idleTimeout: 0`。外殼那邊的請求逾時設 30 分鐘。
- **使用者的 claude.ai 連接器會連上**（使用者的 Mac 上 131 個工具），`settingSources: []` 擋不住：要 `strictMcpConfig: true`。
- **使用者自己的 auto-memory 會被讀進提示**（`cwd` 在 repo 裡時看到的），`settingSources: []` 也擋不住：要 `settings: { autoMemoryEnabled: false }`。
- **token 被 Claude Code 子程序繼承**：`env` 明確給，拿掉 `ACCESS_TOKEN` 和 `STT_*`。
- `sessionStore` 要 `persistSession: true`（store 是照著本機的紀錄寫的，不能和 `false` 一起用），所以 `~/.claude/projects/` 底下每次也會留一份。
- `cache_read_input_tokens` 是這次請求所有回合加起來的；上一次請求留下的快取看第一個回合（從 `memory.jsonl` 看到的）。
- `bun build --compile` 後 `import.meta.dir` 是 `/$bunfs/root`，拿來當 `cwd` 會讓 `claude` 啟動失敗，要用 `process.cwd()`；外殼把伺服器的工作資料夾設成 App 的資料夾。編出來的程式要重新簽章，不然一啟動就被系統殺掉；`build-app.sh` 也關掉了它從工作資料夾讀 `.env` 和 `bunfig.toml`。

### 畫布工具放進伺服器的實驗（2026-11-28，macOS）

實驗程式：[`experiments/mcp-in-server.ts`](experiments/mcp-in-server.ts)。Bun 直接連 Invic 的 socket，用 SDK 的 `createSdkMcpServer`（`type: "sdk"`）把工具交給 Claude。Haiku 在真的 Invic 上畫了圖並讀回來；回傳圖片也可以。工具名字是 `mcp__canvas__<tool>`。

做的時候照做了的：

- 每個工具都把 `extra.signal` 傳給連線那一層（工具跑在伺服器自己的程序裡，查詢取消後不會自動停；不檢查的話，取消 3 秒後還是畫上去了）。
- 每次查詢建一個新的 `createSdkMcpServer()`，共用一條 socket 連線（同一個物件給兩個查詢用，第二個會悄悄沒有畫布工具，不報錯）。
- Bun 的 `socket.write()` 不會排隊：回傳寫進去的位元組數，剩下的要等 `drain`。
- 伺服器用 `INVIC_HOME` 找到 socket（`bridge.sock`），路徑不能超過 macOS 的 104 位元組上限。App 重開後連線會自己重連。
- `web/test/fake-app.mjs` 接多位元組字會變亂碼的 bug：已修（伺服器的畫布測試在用它）。
- 沒驗證：Linux、App 在呼叫中途關掉（只用假的 socket 測過）、很大的圖、每次呼叫的逾時（沒有做，`ponytail` 註解寫著）。

### 記憶的實驗（2026-11-28，Haiku）

實驗程式：[`experiments/memory-compaction.ts`](experiments/memory-compaction.ts)（結果寫在檔案開頭）。

- 兩次請求、各一張 94 KB 的 PNG：記憶 275 KB，其中 252 KB 是兩張 base64 截圖（各存一次）。之前量到的 490 KB 大部分是 claude.ai 連接器的工具定義，不是圖片。
- `/compact` 之後接續，SDK 只送：最後一個壓縮點、摘要、之後的對話、壓縮點列為保留的舊訊息。沒裁和裁過的檔送出一樣的 3041 個 token；連保留的也拿掉，少 44 個。
- 裁過的檔能接續、能再壓縮再裁，事實、規則、快取都還在。
- 只有記帳行（沒有 uuid）的檔接不下去：「No conversation found with session ID」，所以程式把它當空白記憶。
- 自動壓縮：調低門檻（`CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`）也沒觸發過。改用 `settings.autoCompactWindow` 才會（下一段）。

自動壓縮的實驗：[`experiments/auto-compaction.ts`](experiments/auto-compaction.ts)（結果寫在檔案開頭）。走真的 `runAgent` 和 `memory.ts`，視窗設最小的 100000（門檻 67,000）。

- 三個模型的視窗和門檻用 `getContextUsage()` 量（不叫模型）：都是 100 萬；門檻 = 視窗 − 33,000。
- 對話到 67,679 token 時 SDK 自己壓縮，請求照樣 `done`。壓縮點格式和手動一樣，但壓縮點和摘要中間多兩筆附件（帳號資訊、日期），舊的 `memory.ts` 因此沒裁（191,834 bytes 不變）。已改成：壓縮點後面要有它指名的那份摘要（`preservedMessages.anchorUuid`），而且它列為保留的訊息都在檔案裡，否則整份不裁。加了用真實格式的測試。
- 改完後打開記憶：191,834 → 38,474 bytes。裁過和沒裁的接續都送 8,667 token。裁完接續兩次都記得一開始放的三件事，快取命中 7,775／8,667、8,640／8,750。
- 壓縮的那次請求回報 2 個回合，快取只讀到 3,441（系統提示和工具）：壓縮後第一次請求要重建快取。會不會算進 `MAX_TURNS` 沒驗證。
- 第一次用亂數單字當填充，被安全分類器擋掉（`[bio]`），改用商店庫存清單。錯誤訊息說要開新對話（沒試接下去），被擋的那一輪也寫進了 `memory.jsonl`：一份筆記被擋一次之後會不會卡住，沒驗證。
- 沒試：在 267,000 真的壓縮、Sonnet／Opus、有畫布工具和截圖的請求中壓縮、已裁過的檔再自動壓縮一次；`/compact` 的格式這次沒重量。
- `memory.jsonl` 裡有帳號 email 和一些 id。

### 草稿的實驗

實驗程式：[`experiments/draft-apply.mjs`](experiments/draft-apply.mjs)，在 headless Chromium 裡開 build 好的網頁，用真的滑鼠鍵盤當使用者，沒有 App、沒有模型。四個問題：工具只改草稿；套用保留使用者的修改、衝突怎麼辦；整次套用是一個 undo；草稿畫的圖和畫布一樣。`draft.ts` 和 `lock.ts` 照它做。

## 環境

### 雲端和使用者的 Mac 不一樣的地方

| 事情 | 使用者的 Mac | 雲端 |
|---|---|---|
| build Mac App（`mac/`、`scripts/build-app.sh`）、`swift test` | 可以 | Linux 上不行：AppKit、WKWebView、`codesign`、`sips`、`iconutil` 都只有 macOS 有。只能靠 GitHub 的 macOS runner |
| `web/`（build、typecheck、`bun run test`） | 可以 | 可以。PATH 上要有 Node（^20.19 或 ≥22.12）；`bun run test` 需要 Chromium：`bunx playwright-core install chromium-headless-shell`，或用 `PW_CHROMIUM` 指到現成的 Chrome |
| `server/`（`bun test`、typecheck） | 可以 | 可以。畫布測試開真的網頁：要先 build `web/dist`，要有 Chromium（同上） |
| 真的叫 Claude | 用使用者已登入訂閱的 Claude Code | 沒有登入。測試不能依賴真的模型：用假的 `query()` 測。要在 CI 跑真的模型得由使用者提供 `CLAUDE_CODE_OAUTH_TOKEN`（`claude setup-token`）當 secret，這要他決定，不要自己加 |
| 真的 Invic App | 可以啟動 | 只有 macOS runner |
| Figma | 有 MCP 可以讀 | 多半沒有。用 `docs/figma/`（匯出的尺寸、元件、截圖）和 `docs/images/` |
| 使用者的全域規則、暫存資料夾 | 有 | 沒有。需要的都寫在這份筆記和 `CLAUDE.md` |

### `web/` 用 Bun 要知道的

- PATH 上沒有 Node 時，`bun run` 會悄悄改用 Bun 跑：測試會失敗，build 會過但產出不一樣。CI 要同時裝 Node 和 Bun。
- 沒有 `bun.lock` 時 `bun install --frozen-lockfile` 不會失敗，會直接裝最新版。`bun.lock` 一定要在 git 裡。
- `bun install` 不會先清掉 `node_modules`，所以 `scripts/build-app.sh` 會先刪掉 `web/node_modules` 再裝。
- Bun 的資料夾排法讓幾個 `@radix-ui` 的小套件多打包了一份（主要的檔案多約 4 KB）。審查沒找到會出問題的地方。

### CI（`.github/workflows/ci.yml`，2026-11-29）

push 到 main、pull request、手動（Run workflow）都會跑。全部在 macOS runner 上（伺服器只在 Mac 上、包在 App 裡跑），每個 job 都在兩種 macOS 上各跑一次：

| runner 標籤 | 系統 | Xcode（預設） |
|---|---|---|
| `macos-26` | macOS 26.7.2（arm64） | 26.6，Swift 6.3.3 |
| `xcode-27` | macOS 27.0.1（arm64） | 27.1，Swift 6.4 |

GitHub 沒有 `macos-27` 這個標籤：macOS 27 只在「Xcode 27」映像裡，標籤是 `xcode-27`（2026-10-15 正式推出，見 actions/runner-images#15397）。不用 `-large`／`-xlarge`（要另外付錢）。Bun 固定 1.4.0，Node 22。

| job | 做什麼 | 大約時間 |
|---|---|---|
| `server` | build `web/dist`、裝 `chromium-headless-shell`，再 `bun install`、Biome、typecheck、`bun test` | 1 分 |
| `web` | install、Biome、build、`THIRD_PARTY_NOTICES.md` 是不是最新、typecheck、`bun run test`（Chromium） | 4–5 分 |
| `mac` | `swift build`、`swift test`（沒有相依套件，不用快取） | 1–2 分 |
| `app` | `scripts/build-app.sh`，上傳 `Invic-macOS.zip`（artifact 留 3 天） | 2 分 |
| `real-app` | 等 `app`；下載 zip、開一份筆記、跑 `web/test/*-mac*` | 2.5 分 |

整次大約 6–7 分（`web` 和 `app` → `real-app` 最慢）。所有步驟都用 `bash -o pipefail`（`shell: bash`；有自己 `defaults` 的 job 要再寫一次，不然會換回沒有 pipefail 的 bash，`測試 | tee` 失敗也算過）。網頁的測試只有 Chromium，沒有 WebKit 的模式；WebKit 只有 `real-app` 在 App 的 WKWebView 裡跑到。

**`real-app` 怎麼準備**

- `INVIC_HOME=/tmp/invic-ci`（socket 路徑要短）。
- 假的 `~/.local/bin/claude`：只回答 `--version`（2.1.400）和 `auth status --json`（已登入）。沒有 Claude Code 時 App 一啟動就開 Setup check，而且找到之前關不掉（設計如此），蓋住畫布，所有點擊都點在它上面。真 App 的測試不送 AI 請求。
- 筆記資料夾叫 `diagram`，畫布是 `docs/excalidraw/agent-sdk.excalidraw` 的副本（`ui-mac.test.mjs` 檢查匯出的名字和打開的資料夾一樣）。
- runner 的螢幕只有 1024×768，App 的視窗一開就塞滿；測試前縮成 960×600、放在 (20, 40)。macOS 拖視窗時會在螢幕邊緣擋住它：這個位置往右只剩 44 pt，所以拖標題列的測試只拖 (30, 50)（以前拖 (120, 60)，視窗只移了 (84, 60)，就是被右邊緣擋住；CI 上試過，兩種 runner 都是 (30, 50) 剛好、(120, 60) 只到 (84, 60)，不是 App 的問題）。
- 畫布工具（`add_elements` 等）只在 AI 請求中能用，真 App 的測試不送 AI 請求：`ui-mac.test.mjs` 用 Edit 選單改畫布；`emoji-mac.mjs`、`energy-mac.mjs` 把要用的畫布寫成另一份筆記，用 `open -a` 打開，最後再打開原來的筆記。不受限的 bridge 方法：`status`、`diagnostics`、`window_info`、`zoom_to_fit`。
- Settings 是頁面裡的面板，bridge 和輔助使用的樹都看不到它；`ui-mac.test.mjs` 9 從它的行為判斷：面板開著時 Export Image… 不會打開，⌘W 關面板不關筆記。
- 權限：兩種 runner 上 runner 的程序都已經有 Accessibility（`AXIsProcessTrusted` 是 true），`osascript` 控制 System Events、`mouse.swift` 送出的滑鼠事件都有效。沒有的話那一步會直接失敗並說原因。
- 之後：截圖、bridge 的 `diagnostics`、`ax-tree.swift` 的輸出（只印出來，不檢查），再確認 `invic-server` 有在跑、SIGTERM 後 Invic 和 `invic-server` 都結束了。截圖等上傳成 artifact `real-app-screens-<runner>`（留 7 天）。也上傳 `$INVIC_HOME/Logs/*.jsonl`，但伺服器只在 AI 請求結束時寫 log，CI 不送請求，所以一直是空的。
- `emoji-mac.mjs` 只截一張放大的圖（`emoji-zoom.png`）給人看，沒有量清不清楚。`energy-mac.mjs` 是報告不是檢查（它自己的說明），失敗只出 warning。

**已知的紅燈和限制（2026-11-29）**

- `real-app` 兩種 runner 都綠了（2026-11-29，`ci-fix/real-app` 上兩次 CI）：舊的測試改寫成現在的行為（見上面「`real-app` 怎麼準備」）。
- `web` 以前兩種 macOS 上都會時紅時綠，2026-11-30 修好（`ci-fix/web` 分支，合進 main）。CI 不重跑，所以不穩的測試要修，不能靠重跑：
  - **啟動時閃一下 Home 是真的 bug**：電腦忙時，Chromium 在讀 `index.html` 讀到一半就畫了一幀，那時啟動畫面的標記（裡面有 Home）已經在，但決定第一個畫面的 inline script 還沒跑（它要等 `<head>` 的 stylesheet 載完）。修法：啟動畫面一開始 `style="visibility: hidden"`，script 第一行再拿掉。那一幀只剩視窗底色（和 body 還沒讀到時一樣）。在 WKWebView 裡沒實測，靠的是標準的 HTML 行為。
  - 側欄的專案名稱換了時，同一幀就量寬度（以前要等 ResizeObserver 晚一幀，短名稱會暫時留著長名稱的淡出和提示）。
  - 其他都是測試自己的時序問題，改成等條件：長名稱捲動、標題下的細線（Playwright 為了點「Show more」把清單捲下去了）、Cancel 和截圖（Enter 和 Cancel 放在同一個 evaluate）、hover 的淡入淡出、Reduce Motion 的第一幀。
  - 本機模擬慢機器：`PW_CPU_THROTTLE=4 bun run test`（`web/test/harness.mjs`）。
- `server` 的 `get_scene_output_given_back_to_add_elements_draws_the_same_elements` 以前時紅時綠：是字型還沒載入就量的真 bug，2026-11-30 修好，測試裡的預先載入拿掉了（見最上面「字型還沒載入就畫、就量」）。
- `xcode-27`（macOS 27）上截圖裡 Invic 視窗的網頁內容是空白的，但頁面在動（點擊、`diagnostics` 都正常，測試都過）；`macos-26` 上同樣的步驟截得到畫面。不是權限：兩種 runner 上 `CGPreflightScreenCaptureAccess` 都是 true（Accessibility 那一步會印出來）。截圖裡視窗的框、紅綠燈、選單列、Dock，連 Settings 面板的捲軸都看得到，只有網頁內容是白的，而且一分鐘內每張都這樣，所以也不像是太早截。原因沒查證（猜是 macOS 27 runner 的虛擬螢幕截不到 WebKit 的網頁內容）。拿 Safari 開一頁本機的 HTML 當對照時，兩種 runner 上 Safari 的頁面都是空白。macOS 27 上靠截圖的檢查都沒驗證；使用者自己的 Mac 是 macOS 27，如果他那邊畫面正常，就多半是 runner 的問題。
- `macos-26` 的截圖裡畫布上的字是襯線字，匯出預覽是正確的字型：同一個字型 bug，已修；CI 上還沒再看過截圖。
- 遠端的雲端分支 `claude/wonderful-ritchie-9g02hh`（舊的 CI、舊筆記）使用者說放棄，不要管。

### 測試的限制

- `web/test/` 的 `*-mac` 測試和 `mouse.swift` 會把按鍵和滑鼠送給「最前面的 App」。在 CI 的乾淨機器上可以跑；**在人的 Mac 上不可以跑**。
- 在使用者的 Mac 上：畫面用只針對 Invic 的 computer-use 工具檢查（螢幕鎖著時不能用）；畫布用 `web/test/bridge-call.mjs` 連 Invic 的 socket。
- 真的叫 Claude 測試：使用者說平常用 Haiku，每部分結束用 Sonnet 驗一次。
- 不管什麼時候都**不要碰原本的 Excalidraw**（`/Applications/Excalidraw.app`、程序 `Excalidraw`、`~/Library/Application Support/Excalidraw/`）：裡面有沒存檔的東西。`build/Invic.app` 用自己的 bundle id、資料夾和 socket，啟動它不會動到原本的。

## 留著沒清的東西

刪除一律先列出確切路徑、得到使用者同意；在使用者的 Mac 上只能用 `trash`。

使用者說等全部結束再處理的：

- `~/Desktop/ai-note-test.excalidraw`（開在 Excalidraw App 裡，AI 畫的東西沒存檔）
- `~/Desktop/ai-note-test/`（實驗的記憶檔）
- `~/.claude/projects/-Users-apple-Desktop-ai-note-test/`（SDK 留的副本）

`build/Invic.app`、`build/Invic-macOS.zip` 是用現在的程式 build 的，不在 git 裡；下次跑 `scripts/build-app.sh` 會自動換掉。

## 和這位使用者工作的方式

- 用繁體中文回覆。他用語音輸入，字常常辨識錯（例如「Cloud Code」是 Claude Code、「Excalibur／Xcode」是 Excalidraw、「A 群／A 卷」是 agent、「INVSE」是 Invic），照意思理解。
- 他先看圖，文字多了會迷路。討論時在對話裡直接畫圖，用 Excalidraw 的內嵌工具。
- 每個不確定的地方要說清楚「沒查證」；他會要求去查證。沒跑過的不要說成通過。
- **他細看的是後端**和「各部分怎麼接起來」，而且要看得懂（TypeScript、Bun）。前端和 Mac App 他只用用看，所以要自己對照 Figma 檢查仔細、留截圖。
- **誰做什麼**（照任務挑模型，不是全部都用 Opus）：主對話只和使用者討論和計畫。需要邏輯的程式由 Opus high 的子代理寫；簡單的任務用 Sonnet；寫測試用 Opus high 或 medium，很簡單的測試用 Sonnet；檢查程式對不對的審查由 Opus xhigh 的子代理做，給它程式，不給結論；頁面（HTML）由 Opus medium 的子代理建；Figma 是使用者叫改才改，用他指定的模型，沒指定就用 Opus 或 Sonnet。性質不同、互相獨立的工作可以同時開幾個子代理（兩個寫的不能動同一批檔案）。
- 寫程式的規則在 `CLAUDE.md`：最少的程式、不加沒要求的抽象和依賴；每個模組資料夾一個主檔 `index.ts`；函式由上往下排；一定加大括號；Bun 的原生 API 和 `bun:test`；只改必要的地方；刻意的簡化用 `ponytail:` 註解標出來。
- 頁面做完要在瀏覽器檢查整頁，並說明沒檢查到的地方。
- 過時的文件移到 `docs/archive/`，不刪；還有效的內容要留在現行文件裡。
- 刪檔案：用 `git rm` 刪被追蹤的檔案可以（留在歷史裡）；其他一律先問。
- 他要 commit 時才 commit，要 push 時才 push。
