# 第三方元件

發票辨識使用 Tesseract.js 7.0.0（Apache-2.0）。本庫存應用程式的授權狀態與這些第三方元件各自適用的授權分別管理。

- Tesseract.js，https://github.com/naptha/tesseract.js/tree/v7.0.0
- 本地瀏覽器程式與 worker 的授權全文保存在 assets/vendor/TESSERACT-LICENSE.txt，套件打包的其他聲明保存在同目錄的 *.LICENSE.txt。
- 執行時由 jsDelivr 下載 Tesseract.js-core 7.0.0（Apache-2.0），https://github.com/naptha/tesseract.js-core
- 執行時下載繁體中文與英文 Tesseract 語言資料（Apache-2.0），https://github.com/naptha/tessdata

照片由瀏覽器內的 Web Worker 處理，應用程式不會將照片傳送到 OCR 伺服器。首次辨識需連網下載上述執行元件及語言資料。

商品條碼查詢使用 [Open Food Facts 系列公開 API](https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/tutorials/scanning-cosmetics-pet-food-and-other-products/)。查詢結果與保存後的物品資訊提供商品來源連結。資料庫採 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)，個別內容採 [Database Contents License](https://opendatacommons.org/licenses/dbcl/1-0/)。

手機商品條碼的備用辨識使用 [ZXing JS 0.22.0](https://github.com/zxing-js/library/releases/tag/v0.22.0)（Apache-2.0）。授權全文位於 assets/vendor/ZXING-LICENSE.txt，瀏覽器程式內含 [ts-custom-error](https://github.com/adriengibrat/ts-custom-error)（MIT），授權全文位於 assets/vendor/TS-CUSTOM-ERROR-LICENSE.txt。相機畫面在裝置上處理。
