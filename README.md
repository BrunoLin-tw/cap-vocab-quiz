# 1200 單字挑戰賽 (CAP Vocabulary Challenge)

這是一個專為國中教育會考 (CAP) 設計的 1200 單字學習與測驗應用程式。

## 功能特點
- **1200 核心單字**：完整收錄會考必備單字。
- **即時測驗**：隨機產生測驗，包含發音與例句。
- **進度追蹤**：真實記錄學習趨勢，視覺化呈現過去 7 天的進度。
- **全球排名**：與其他學習者競爭，激發學習動力。
- **Firebase 整合**：使用 Firestore 儲存進度，支援 Google 登入。

## 使用 Docker 執行

如果您希望在本地環境使用 Docker 執行此專案，請按照以下步驟操作：

### 1. 構建 Docker 鏡像
在專案根目錄執行：
```bash
docker build -t cap-vocab-challenge .
```

### 2. 啟動容器
將容器的 80 端口映射到本地的 8080 端口：
```bash
docker run -d -p 8080:80 --name cap-vocab-app cap-vocab-challenge
```

### 3. 訪問應用程式
開啟瀏覽器並輸入：`http://localhost:8080`

## 開發環境設定
1. 安裝依賴：`npm install`
2. 啟動開發伺服器：`npm run dev`
3. 編譯專案：`npm run build`

## 技術棧
- **Frontend**: React, Vite, Tailwind CSS, Recharts, Lucide React, Framer Motion
- **Backend**: Firebase Auth, Firestore
