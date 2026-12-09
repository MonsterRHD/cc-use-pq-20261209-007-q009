# 童装换退服务台

本地零售演示，使用合成小票、规格、价格、岗位和售后条款。台内可以按小票选定一件衣服，为同款规格换货或按实际单件实付退款，办理验收、结算和实物后处理。不连接支付或门店系统。

- Node.js 22.23.4，Rollup 3.29.5，Playwright Core 1.56.0。
- `npm start` 打开 http://127.0.0.1:4173。使用 `?mode=single` 对照整包入口。
- `npm test` 验证小票、权益、库存、验收、结算、恢复及 HTTP。
- `npm run build` 生成真实分包、等价整包与资源清单。
- `npm run acceptance` 使用真实 Chromium 完成换货全程，记录冷缓存、390 像素视口及 624 Kib/s 下行时的传输字节、布局偏移与时间。默认使用镜像中预装的 Chromium 1194，可通过 CHROMIUM_EXECUTABLE 指定同类浏览器。

档案默认写入 `var/counter.json`。通过 COUNTER_FILE 指定单独档案，每份档案由一个进程处理。模拟角色 MEI 办理申请和验收，QIN 办理结算和小票，XI 负责盘点和实物交接。

## 办理约定

同一小票行的实付款按件分摊到分，余分依小票件位顺序分配。附件和洗后问题可在购买日之后的第 30 天开始前办理，尺码不合为第 7 天开始前，日期以 UTC 计算。同一件位存在在途或办结的售后时不可重复受理。取消或不符但实物仍在柜台时，须先办完归还。取消和验收不符释放换货预留。

换货只在同款规格内办理，成功受理后预留 20 分钟。预留过期不取消售后，结算时只能使用实际可用库存。账面库存在换货结算后扣减，收到的旧衣不进入可售库存。盘点如低于仍有承诺的预留，柜台会报告冲突。申请、验收、结算及实物处理都保留正式结果。原凭证不随当前库存更新。

## HTTP

- GET /api/queue，支持 state 查询。GET /api/catalog 可查商品规格。
- GET /api/sale/T-210 查小票，POST /api/sale 补录小票，需 id、store、sold 和 lines，每行含 id、variant、quantity、paid（分）。
- POST /api/case 新办，需 sale、unit（如 L1:1）、reason（attachment、wash 或 fit）、remedy（exchange 或 refund）、replacement 和 note。
- GET /api/case/A1 查售后。POST /api/case/A1/receive 提交 expected、tag、result（verified 或 mismatch）、note；/settle 提交 expected、reference、note；/cancel 提交 expected、note。
- GET /api/stock，支持 state 查询。GET /api/stock/YS-80 查单个规格。POST /api/stock 提交 variant、expected、counted、note。
- POST /api/custody/TAG-01 提交 state（quarantined 或 returned）与 note。
- GET /api/payments，可按 sale 过滤。GET /api/payments/PAY-01 查原凭证。

所有业务写入提交 actor 和 request，重复请求在岗位、流水和输入一致时返回原回执。expected 为用户所见的案件版本或盘点前库存。错误响应包含 code、message 与可选 detail。

对账使用实际结算日，按原购买门店汇总，定位到逐笔凭证。GET /api/closeout 可用 start 和 end（首尾均包含），加 download=1 下载清单。库存流水按持久化流水顺序对照盘点和换出，GET /api/journal/YS-80 查询。申请预留不算出货，柜台收回旧实物不增加可售数。
