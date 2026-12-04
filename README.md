# 野外采样本

野外采样员离线记录采样点位和样品编号，封袋后拍照留证，回网后核对本机留存记录并同步提交。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 采样点位 | `location` | 采样点位 | 点位编号、经纬度值、海拔高度 |
| 样品登记 | `specimen` | 样品 | 样品编号、样品类型、采集深度 |
| 封袋记录 | `bag` | 封袋 | 封袋编号、含样品数、封袋时间 |
| 现场拍照 | `photo` | 照片 | 照片编号、拍摄时间、拍摄对象 |
| 路线记录 | `route` | 路线 | 路线编号、起点坐标、终点坐标 |
| 环境条件 | `env_cond` | 环境条件 | 记录时间、温度读数、湿度读数 |
| 地层描述 | `stratum` | 地层 | 描述编号、地层深度、岩性类型 |
| 工具管理 | `tool` | 工具 | 工具名称、规格型号、领用状态 |
| 污染防控 | `contamination` | 污染防控 | 防控编号、风险类型、防控措施 |
| 流转链条 | `chain` | 流转 | 流转编号、样品编号、交接人员 |
| 标签打印 | `label` | 标签 | 标签编号、标签格式、打印数量 |
| 保存条件 | `preserve` | 保存条件 | 条件编号、温度范围、湿度范围 |
| 出发清单 | `checklist` | 出发清单 | 清单编号、任务区域、装备项目 |
| 回网同步 | `sync` | 回网同步 | 同步批次、同步时间、同步条数 |
| 平行样品 | `duplicate` | 平行样 | 平行编号、原始样品、采样比例 |
| 盲样插入 | `blind` | 盲样 | 盲样编号、插入批次、插入位置 |
| 钻孔记录 | `borehole` | 钻孔 | 钻孔编号、开孔直径、终孔深度 |
| 水样采集 | `water_sample` | 水样 | 水样编号、采样深度、浊度值NTU |
| 气体检测 | `gas` | 气体检测 | 检测位置、气体类型、浓度读数 |
| 地质素描 | `geo_desc` | 地质素描 | 素描编号、素描对象、岩石类型 |

## 位置递补回执（盲样插入 ↔ 平行样品）

「盲样插入」在位置用尽时原本没有续办入口，分样确认中断的瓶容易丢。现在 `/blind`
页内置**位置递补工作台**，`/duplicate` 页内置**凭回执确认分样**面板，共用同一套
纯领域引擎 `frontend/src/domain/blind-replenish.ts`（不依赖 Vue / DOM，可直接单测）
与响应式持久化层 `frontend/src/domain/blind-replenish-store.ts`
（localStorage 键 `field-sampler:blind-replenish-v1`）。

B7 剧本与规则：

1. 同批 `B7` 同版 `V1` 的 `1号位`（第一瓶 B7-01）、`2号位`（第二瓶 B7-02）均被暂占，
   「第一瓶退位」与「第二瓶迟到的分样确认」同时进入待办队列。
2. 两个位置均占时加入第三瓶（默认瓶号 `B7-03`，原送检对象 `YSD-B7-03`），
   申请留为**待递补**并保留瓶号与原送检对象，系统出具带原因的
   **位置递补回执**（如 `HC-B7-001`）；候补记录与回执在刷新后仍在。
3. 退回 `1号位` 只释放这一个已经退回的位置并把队首候补兑现到该位置；
   第三瓶**最多取得一次** `1号位`（`awardCount` 与轨迹双重留痕）。
   并发交错（先确认 2 号位再退 1 号位、或先平行确认再退位）终态一致，
   `2号位` 始终归属原瓶 B7-02。
4. 已分样确认的瓶按原位置送检并锁定，不能被递补挪走；已确认的位置不再出现退位入口。
5. 平行样品持回执确认分样（`/duplicate`），生成平行编号（默认 `PL-瓶号`），
   分样结果同步到盲样候补清单与通用 `duplicate` 表；若候补已兑现位置，
   该位置同步锁定为「分样已确认」。
6. 每条操作带 `requestId` 幂等台账，另有按业务事件的幂等键
   （如 `return-slot:B7:1:B7-01`、`parallel-confirm:HC-B7-001`）；
   旧操作重投（含界面「重投上一操作」、回执卡片的「重投确认」、重复点击）
   一律返回首次结果，不产生第二条回执 / 平行记录 / 第二次兑现。
7. 候补卡片的轨迹时间线完整记录 `申请 → 出具回执 → 无位置 → 1号位 → 平行同步`，
   打开原候补清单即可查到它从无位置到拥有 `1号位`。
8. 面板提供「一键演练 B7 剧本」与「重置 B7 场景」；重置会把引擎恢复开局并清理
   本功能同步进通用 `blind` / `duplicate` 表的 `B7-*` / `PL-B7-*` 行。

关键界面 testid：`blind-replenish-board`、`slot-1` / `slot-2`（含
`slot-*-holder` / `return-slot-*` / `confirm-aliquot-*` / `slot-*-locked`）、
`todo-return-b701` / `todo-confirm-b702` 与 `todo-action-*`、
`apply-waitlist` / `replenish-bottle-no` / `quick-add-third`、
`receipt-HC-B7-*`、`waitlist-row-B7-03` / `journey-B7-03` /
`waitlist-trace-B7-03`、`run-scenario-demo` / `replenish-reset` / `replay-last`；
平行页：`parallel-receipt-board`、`receipt-no-input` / `receipt-select`、
`parallel-confirm`、`parallel-confirm-HC-B7-*`、`parallel-replay-HC-B7-*`、
`sync-row-B7-03` / `sync-position-B7-03`。

校验：

```bash
cd frontend
npm test         # 引擎 7 个 B7 剧本 + 真实 store/本地数据层 8 项联动断言
npm run test:ssr # 用 Vite SSR 真实编译渲染两个新面板并核对关键节点
npm run build    # vue-tsc 严格类型检查 + 生产构建
```

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `field-sampler:entries` 这一项，或调用 `resetModule(模块)`。
