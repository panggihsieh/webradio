# 網路收音機

在瀏覽器使用的網路收音機，附時鐘、農曆、月曆與四日天氣。手機、平板、電腦都能用，不必安裝，也不需要帳號。

## 功能

- **電台：**內建 19 台（台灣、古典音樂、New Age、大陸科技），可以收藏、移除、上一台／下一台。
- **自訂電台：**
  - 搜尋：依名稱、國家或類型尋找世界各地的電台，試聽後加入。
  - 輸入網址：直接加入 `https://` 開頭的 MP3、AAC 或 m3u8 串流。
- **自訂地區：**選台灣縣市、搜尋世界各地的地名，或使用目前位置。
- **定時停止：**30 分鐘或 1 到 4 小時後自動停止播放。
- **自動重新連線：**斷線時最多重試三次。
- **其他設定：**抬頭文字、12／24 小時制、農曆與月曆的顯示。
- **備份：**匯出設定檔，再到另一台裝置匯入。

## 使用

這是純靜態網頁，沒有後端，也不需要建置。放到任何 HTTPS 網站空間即可，例如 GitHub Pages：

1. 開啟專案的 **Settings → Pages**。
2. **Source** 選 **Deploy from a branch**，**Branch** 選 `main` 與 `/ (root)`，按 **Save**。
3. 稍等幾分鐘，頁面上方會出現網址。

在電腦上試用：

```
python -m http.server 8773 --bind 127.0.0.1
```

再用瀏覽器開啟 <http://127.0.0.1:8773/>。直接點兩下 `index.html` 不能使用，因為瀏覽器不允許讀取電台清單。

## 改成自己的版本

| 檔案 | 內容 |
|---|---|
| [stations.json](stations.json) | 內建電台：分類、國家、名稱、串流網址 |
| [regions.json](regions.json) | 地區按鈕：名稱、緯度、經度 |
| [app.js](app.js) 的 `DEFAULTS` | 預設抬頭、地區、音量與顯示項目 |

修改電台後，可以檢查每一台是否仍有回應（需要 Node.js 20 以上）：

```
node tools/check-stations.mjs
```

## 限制

- 只能播放 `https://` 的串流。瀏覽器會擋下安全網頁裡的 `http://` 內容。
- m3u8 電台需要新版 Chrome、Edge 或 Safari。不支援的瀏覽器會顯示說明，搜尋結果也會略過這類電台。有些 m3u8 電台不允許其他網站播放，試聽時會連不上。
- 不顯示目前的曲名，因為瀏覽器讀不到多數電台隨聲音送出的曲名。
- iPhone 和 iPad 不允許網頁調整音量，請用機身按鍵。
- 電台可能停播或更換網址，也可能限制播放地區。

## 隱私

設定只存在使用者的瀏覽器，沒有帳號，也沒有統計程式。以下功能會連到外部服務：

- 播放時，直接連到該電台的伺服器。
- 天氣會把所選地區的經緯度送到 Open-Meteo。使用目前位置時，只取到小數兩位（約 1 公里）。
- 搜尋地名會連到 OpenStreetMap，搜尋電台會連到 Radio Browser。

## 資料來源

- 天氣：[Open-Meteo](https://open-meteo.com/)（CC BY 4.0）
- 電台搜尋：[Radio Browser](https://www.radio-browser.info/)
- 地名：© [OpenStreetMap](https://www.openstreetmap.org/copyright) 貢獻者

電台名稱與節目內容屬於各電台所有，本專案只連結公開的串流網址。

## 授權

[創用 CC 姓名標示-非商業性-相同方式分享 4.0 國際](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hant)，見 [LICENSE](LICENSE)。
