---
type: 来源
url: https://baike.mihoyo.com/ys/obc/
site: 米游社 · 观测枢（官方 WIKI）
author: 米哈游 / 观测枢编辑
published: —
fetched: 2026-12-05
trust: 官方
tags:
  - 原神/来源
  - 原神/官方
---

# 观测枢 · 原神 WIKI（官方）

**这是本库的最高权威来源。** 和 B 站演出合集的关系：观测枢给**文字**（任务对话原文、任务链、角色资料、书籍、地图文本），合集给**画面**（分P + 时间戳）。引用优先级：观测枢 > 游戏内原文截图 > 考据 > 传闻。

## 为什么不能直接抓网页

`baike.mihoyo.com/ys/obc` 是 **Nuxt 单页应用**：普通抓取只能拿到标题「旅行者创作平台-观测枢-原神wiki」，正文全靠 JS 渲染。Envoy 浏览器内核没装（需 683 MB），所以走它的**内部 JSON 接口**（无鉴权、站点自用）。

## 接口

站点有**两套后端**，词条 ID 决定走哪一个：

```text
# 老词条（id < ~10000）
GET https://api-static.mihoyo.com/common/blackboard/ys_obc/v1/content/info?app_sn=ys_obc&content_id=<id>

# 新词条（id >= ~500000）—— 必须带 x-rpc-wiki_app: genshin
GET https://act-api-takumi-static.mihoyo.com/hoyowiki/genshin/wapi/entry_page?entry_page_id=<id>
```

列表和频道树走前者：

```text
GET https://api-static.mihoyo.com/common/blackboard/ys_obc/v1/getChannelTree?app_sn=ys_obc
GET https://api-static.mihoyo.com/common/blackboard/ys_obc/v1/home/content/list?app_sn=ys_obc&channel_id=<id>
```

请求头只要带 `Referer: https://baike.mihoyo.com/ys/obc/` 和一个正常 UA；返回 `retcode: 0` 即成功。
`obc-lib.mjs` 会自动判断走哪套（v1 返回 `retcode -2010 内容不存在` 就转 v2）。

## 本地工具

| 工具 | 用途 |
|---|---|
| [obc.mjs](../tools/obc.mjs) | 单条查询：频道树 / 列表 / 搜索 / 读正文 / 官方链接 |
| [obc-sync.mjs](../tools/obc-sync.mjs) | 批量同步整个频道到本地（增量、断点续抓、生成索引） |
| [obc-lib.mjs](../tools/obc-lib.mjs) | 两套后端的统一读取内核 |

```bash
node 原神/tools/obc.mjs tree                    # 全部频道树
node 原神/tools/obc.mjs filters 43              # 某频道的筛选项（任务类型/区域/版本）
node 原神/tools/obc.mjs list 43 --type 魔神任务  # 列词条（content_id + 标题 + 标签）
node 原神/tools/obc.mjs find 天理 --channel 43   # 标题搜
node 原神/tools/obc.mjs get 399                 # 读词条正文（含剧情对话原文）
node 原神/tools/obc.mjs get 509534              # 新词条自动走 v2
node 原神/tools/obc.mjs url 399                 # 给出官方页面链接

node 原神/tools/obc-sync.mjs --concurrency 4     # 全量同步频道 43 到 数据/观测枢/
node 原神/tools/obc-sync.mjs --resume            # 增量补抓
```

## 已同步到本地的数据

见 [数据/观测枢/](../数据/观测枢/README.md)。

## 关键频道

| 频道 | id | 里面有什么 |
|---|---|---|
| 任务 | 43 | **魔神任务 / 传说任务 / 世界任务 / 限时任务**，1134 条，正文含「剧情对话」原文 |
| 角色 | 25 | 角色资料、属性、命座、语音 |
| 角色逸闻 | 261 | 角色相关逸闻 |
| 书籍 | 68 | 游戏内书籍全文（设定重要来源） |
| 地图文本 | 251 | 地图上的文本、告示牌 |
| 区域 | 7 | 地区词条 |
| 观测·考据 | 62 | 官方/编辑整理的考据 |
| 空月之歌 | 257 | 空月之歌专题 |
| 组织 | 255、「灰眸」278 | 组织与灰眸专题 |

## 词条结构（get 出来的是什么）

`content/contents[]` 是一个页签数组，`text` 是 HTML。任务词条正文包含：

- 任务概述、前置任务、起始 NPC、结束 NPC、后续任务、触发条件、等级限制
- 任务过程（`➢` 引导步骤）
- **剧情对话**（`派蒙：……` / `旅行者：……` 形式的原文对白）
- 任务奖励

也就是说：**「任务链」和「对话原文」这两件最贵的东西，官方已经给全了。**

## 引用写法

```text
「派蒙：呀，是不是感受到这个世界的『元素』了？……」
——观测枢《序章 第一幕「捕风的异乡人」》· 剧情对话
https://baike.mihoyo.com/ys/obc/content/399/detail?bbs_presentation_style=no_header
（词条 v? ，更新于 2023-12-04）
```

## 备注与风险

- **剧透全开**：任务词条含后续任务、结局走向，写「某角色生死」前先想清楚要不要看。
- 词条由玩家编辑维护，**不是逐字官方文案**；对话原文可信度高，但「概述/解析」段可能是编辑的归纳 —— 引用前用 `get` 看到的原文核对。
- 这是站点的**私有接口**，没有文档，随时可能变（改路径、加签名）。失效时优先报错而不是硬编造。
- 词条会滞后：新版本上线后一段时间才补齐（见 `待核实.md` 里第七章只到第二幕的记录）。
