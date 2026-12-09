# 童装换退服务台

本地零售演示，使用合成小票、规格、价格、岗位和售后条款。台内可以按小票选定一件衣服，为同款规格换货或按实际单件实付退款，办理验收、结算和实物后处理。不连接支付或门店系统。

- Node.js 22.23.4，Rollup 3.29.5，Playwright Core 1.56.0。
- `npm start` 打开 http://127.0.0.1:4173。使用 `?mode=single` 对照整包入口。
- `npm test` 验证小票、权益、库存、验收、结算、恢复、HTTP 与跨班交接。
- `npm run build` 生成真实分包、等价整包与资源清单（构建对脚本做安全压缩）。
- `npm run acceptance` 使用真实 Chromium 完成换货全程，记录冷缓存、390 像素视口及 624 Kib/s 下行时的传输字节、布局偏移与时间。默认使用镜像中预装的 Chromium 1194，可通过 CHROMIUM_EXECUTABLE 指定同类浏览器。
- `npm run acceptance:handover` 使用真实 Chromium 核对晚班跨班交接：逐件“实际收到”与“尚未交到”两种结果、争议衣物保管人、交接后当前保管人终止未结算原衣并归还、旧入口拦截、退款保护与资金/隔离可查，并断言冷默认入口→库存与保管→交接记录在 390 像素视口的累计脚本不超过 13 KiB。

档案默认写入 `var/counter.json`。通过 COUNTER_FILE 指定单独档案，每份档案由一个进程处理。模拟角色 MEI 办理申请和验收，QIN 办理结算和小票，XI 负责盘点和实物交接。

## 办理约定

同一小票行的实付款按件分摊到分，余分依小票件位顺序分配。附件和洗后问题可在购买日之后的第 30 天开始前办理，尺码不合为第 7 天开始前，日期以 UTC 计算。同一件位存在在途或办结的售后时不可重复受理。取消或不符但实物仍在柜台时，须先办完归还。取消和验收不符释放换货预留。

晚班接管暂存柜（含隔离区）时办理跨班实物交接：交接单逐件覆盖柜内全部未返还实物，每件登记“接班人实际收到”或“实物尚未交到接班人”；未交到或有争议的衣服必须填写当前保管人，实际收到件的保管人记为接班人。交接单与逐件结果持久化，可在“跨班交接”页查看已完成记录与明细，库存与保管页同步显示每件保管人。交接后顾客来取“收下但未结算”的原衣时，当前保管人可在售后页一次性“终止办理并归还原物”（案件转取消、实物转已返还并留事件与交接说明）；此后旧的单件交接入口、旧交接单均不得再次交接同一件。已正式退款并隔离的商品不能走该终止归还路径，原小票同一件位仍被正式结算占用，不能再次申请；退款凭证与隔离状态始终可通过结算凭证、对账和库存筛选查询。

换货只在同款规格内办理，成功受理后预留 20 分钟。预留过期不取消售后，结算时只能使用实际可用库存。账面库存在换货结算后扣减，收到的旧衣不进入可售库存。盘点如低于仍有承诺的预留，柜台会报告冲突。申请、验收、结算及实物处理都保留正式结果。原凭证不随当前库存更新。

## HTTP

- GET /api/queue，支持 state 查询。GET /api/catalog 可查商品规格。
- GET /api/sale/T-210 查小票，POST /api/sale 补录小票，需 id、store、sold 和 lines，每行含 id、variant、quantity、paid（分）。
- POST /api/case 新办，需 sale、unit（如 L1:1）、reason（attachment、wash 或 fit）、remedy（exchange 或 refund）、replacement 和 note。
- GET /api/case/A1 查售后。POST /api/case/A1/receive 提交 expected、tag、result（verified 或 mismatch）、note；/settle 提交 expected、reference、note；/cancel 提交 expected、note；/return 由当前保管人（actor XI）对已收待结原衣提交 expected、note，原子完成终止办理与归还原物。
- GET /api/stock，支持 state 查询。GET /api/stock/YS-80 查单个规格。POST /api/stock 提交 variant、expected、counted、note。
- POST /api/custody/TAG-01 提交 state（quarantined 或 returned）与 note，是验收不符、取消后归还及隔离的旧单件实物入口；实物已返还后再次提交返回 custody-closed。
- GET /api/handovers 返回 records（已完成交接单摘要）与 cabinet（柜内逐件现状、类别、当前保管人与资金快照）；GET /api/handovers/H1 查交接单逐件明细。POST /api/handovers 提交 actor（XI）、fromClerk、toClerk、note 与 lines，每行含 tag、outcome（received 或 not-handed）、custodian（not-handed 必填）、note；lines 必须逐件覆盖当前柜内全部实物，重复签、已离柜、覆盖不全分别返回 422/409。
- GET /api/payments，可按 sale 过滤。GET /api/payments/PAY-01 查原凭证。

所有业务写入提交 actor 和 request，重复请求在岗位、流水和输入一致时返回原回执。expected 为用户所见的案件版本或盘点前库存。错误响应包含 code、message 与可选 detail。

对账使用实际结算日，按原购买门店汇总，定位到逐笔凭证。GET /api/closeout 可用 start 和 end（首尾均包含），加 download=1 下载清单。库存流水按持久化流水顺序对照盘点和换出，GET /api/journal/YS-80 查询。申请预留不算出货，柜台收回旧实物不增加可售数。
