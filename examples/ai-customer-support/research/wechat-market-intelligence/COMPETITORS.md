# 竞品数据库与重点分析

> 任务 OD-WECHAT-CUSTOMER-SERVICE-MARKET-INTELLIGENCE-R1；核验 2026-12-02；仓库基线 1b55c227c60d14365ce3f66452e32ff3eaf2e393；状态：RESEARCH_PARTIAL / 建议决策，非实机验收、非法律意见、非平台授权。

数据库 [competitors.csv](competitors.csv) 包含38条去重候选（ClawBot、iLink和官方插件合并为一个通道；产品与其通道可各自记录但不算独立商家）。列含平台、许可、更新时间、授权、功能、数据、定价、风险、复用和未知项。没有用户规模或独立实测就不填。以下按参考价值而非市场份额排序。

## 五个优先产品参考

| 顺位 | 产品 | 理由 | 边界 |
|---|---|---|---|
| 1 | 微响 | 最贴近Mac个人客户，草稿/自动、联系人记录、操作时暂停 | 厂商证据；不复制个人微信自动化 |
| 2 | 有客RPA | 直接商业需求、半自动/全自动模式、知识与客户意向 | RPA销售不等于授权；营销功能非本项目 |
| 3 | 微客AI | Windows与小商家定价、知识校验与人工协同 | 实际运行、价格与隐私需验证 |
| 4 | 智齿 | 明确的客服授权流程、接待状态、转人、统计 | 独立客服入口，不读个人好友 |
| 5 | 腾讯Desk | 官方全渠道、智能体/人工、授权独占及快速试用 | 可采购/参考，接口与成本另核 |

### 微响（S01-S03）

产品提供私聊接待及群中明确@本人时回复，人工操作微信时暂停；开启需电脑微信在线且会话列表可见，macOS辅助功能、录屏、BYOK。草稿需确认。资料和记录在本机，核心记录约14天；消息、近期上下文及业务资料片段会交给配置模型，部分截图也可能外送，默认Moonshot AI。独立用户实测、软件售价、App Store/下载安装、精确版本、并发、是否可在窗口完全不可见时工作、腾讯许可均UNKNOWN。官方页面有接待首页图，引用而不拷贝：[S01](https://thais.com/weixiang/)、[S02](https://thais.com/weixiang/support/)、[S03](https://thais.com/weixiang/privacy/)。

### 有客RPA（S04-S06）

个人微信AI替身，半自动确认或全自动，厂商称RPA控制PC，帮助中心介绍智能体与知识/问答库；多个账号管理宣称不等于并行接待测量。官网有产品图及下载试用入口，站点版本v2026.11.27.1不等于客户端release。未取得完整收费、支持OS版本、隐私/服务合同、前台要求、独立运行/事故、授权证明。不要借鉴养号/批量营销或规避检测。[S04](https://www.wymi.net/rpa/)、[S05](https://www.wymi.net/help/)、[S06](https://www.wymi.net/)。

### 微客AI（S07-S09）

Windows 10/11，官网显示v5.9.52/10月2日更新。厂商FAQ称屏幕/鼠标键盘、本地记录，必要数据发送云推理，未独立验证不留存。9月14报价68元/月2800条、238元/月12000条、488元/月不限量，年卡408/1428/2980元；页面免费/试用表述存在差异，实际订单需确认。无独立封号率或真实并发。[S07](https://dingdang.asia/microai/index.html)、[S08](https://dingdang.asia/microai/faq/)、[S09](https://dingdang.asia/microai/articles/weixin-ai-kefu-price/)。

## 正规客服对照

智齿和美洽提供第三方扫码管理流程；Desk有腾讯官方授权说明及按渠道配置智能体、人工技能组。Udesk API列出微信客服、企微、小程序等渠道，但未核具体授权；七鱼只取得合作伙伴页（公众号等），不能替代原厂当前微信客服号证明；微伴取得帮助转载；尘锋提供独立客服后升级好友关系的思路。[S38](https://help.zhichi.com/pages/423660/)、[S39](https://www.meiqia.com/help/article/access-channel/)、[S40](https://cloud.tencent.com/document/product/269/117050)、[S43](https://www-cdn-source.udesk.cn/doc/apiv2/customers/)、[S44](https://www.qiyukf.net.cn/product/wechatService.html)、[S45](https://hfbangfu.com/pages/help_wb/1140.php)、[S46](https://www.dustess.com/customer-service)。上述任何接入的企业范围、合同和服务资质需实际核验。

## 开源快照

| 仓库 | Stars | Forks | license | pushed_at（UTC日期，非release） | 取舍 |
|---|---:|---:|---|---|---|
| Chatwoot | 40905 | 9972 | API NOASSERTION；按文件审计 | 2026-12-02 | 成熟客服架构 |
| Wechaty | 23639 | 2944 | Apache-2.0 | 2026-12-01 | 历史架构参考 |
| Jev Chat 跨平台 | 8567 | 1357 | MIT | 2026-11-05 | 副驾参考 |
| dify-on-wechat | 2821 | 410 | MIT | 2026-04-03 | 历史反例 |
| Customer-Agent | 1080 | 266 | UNKNOWN | 2026-11-13 | 业务能力参考 |
| 微信ClawBot / Tencent openclaw-weixin | 1070 | 183 | MIT（LICENSE与package；API NOASSERTION） | 2026-11-20 | 独立Agent入口 |
| Jev Chat macOS | 547 | 158 | MIT | 2026-10-12 | 副驾参考 |
| WeChat-MCP | 310 | 91 | MIT | 2026-03-09 | 不作为生产适配器 |
| wechat-mac-rpa | 163 | 47 | MIT | 2026-12-01 | 实验架构参考 |
| partme openclaw-plugins | 1 | 1 | UNKNOWN | 2026-11-17 | 1 star，不进主排名 |

三个最值得审计复用：1. Tencent/openclaw-weixin（MIT，官方Bot桥及可靠性机制）；2. Jev mac（MIT，仅用户主动/合成样本的感知、审核与失败状态）；3. Chatwoot（成熟会话与交接设计；不同模块许可待核，暂不直接拷代码）。Customer-Agent商品/订单参考亦有价值但许可未确认。WeChat-MCP和wechat-mac-rpa只评估通用抽象/合成fixture，不将其个人微信运行路径作为生产通道。Dify-on-wechat README明示依赖失效、个人号不可接入，历史商业使用亦有限制。partme 1 star单列，不进主排名。不能以Stars/Forks或pushed_at推断客户数量、成功率或近期release。

## 其他候选索引

- 01 微响：个人微信桌面；官网+支持+隐私；未安装；[来源](https://thais.com/weixiang/)
- 02 有客 RPA：个人微信桌面；产品页+2026-09-22帮助；未安装；[来源](https://www.wymi.net/rpa/)
- 03 微客AI助手：个人微信桌面；官网v5.9.52/FAQ；未安装；[来源](https://dingdang.asia/microai/index.html)
- 04 Jev Chat macOS：开源副驾；维护者报告及release；本轮未启动；[来源](https://github.com/jev-chat/jev-chat-jarvis-mac)
- 05 Jev Chat 跨平台：开源副驾；仓库元数据；README直开失败；[来源](https://github.com/jev-chat/jev-chat-jarvis)
- 06 微信ClawBot / Tencent openclaw-weixin：官方Bot开源渠道；源码+维护者测试报告；未独立测试；[来源](https://github.com/Tencent/openclaw-weixin/tree/ffc7ae1686e84da944579af37f4fbef522183688)
- 07 WorkBuddy：腾讯远程Agent；腾讯文档；深度集成入口11-29升级中；[来源](https://cloud.tencent.com/document/product/1831/134438)
- 08 QClaw：腾讯本地Agent；3月报道；最新版本UNKNOWN；[来源](https://www.ithome.com/0/931/431.htm)
- 09 CodeBuddy Code：腾讯开发Agent；腾讯技术文档；[来源](https://cloud.tencent.com/document/product/1831/137051)
- 10 Lighthouse：腾讯云Agent部署；3月资料；最新版本UNKNOWN；[来源](https://developer.cloud.tencent.com/article/2644471)
- 11 ClawPro：腾讯企业云Agent；产品资讯，独立权限UNKNOWN；[来源](https://developer.cloud.tencent.com/article/2644471)
- 12 企业微信智能机器人：官方Bot；官方文档；[来源](https://cloud.tencent.com/document/product/1759/121473)
- 13 企业微信智能助理：官方办公助理候选；WorkBuddy集成旧索引；独立产品未核验；[来源](https://cloud.tencent.com/document/product/1831/139455)
- 14 微信客服：官方客服API；腾讯Desk及两厂商；开发原文直开失败；[来源](https://s.apifox.cn/apidoc/docs-site/406014/doc-417793)
- 15 企业微信客户联系/会话存档：官方CRM/存档；API镜像；[来源](https://qiyeweixin.apifox.cn/doc-417831)
- 16 腾讯云ADP：官方智能体平台；官方文档；[来源](https://cloud.tencent.com/document/product/1759/121473)
- 17 腾讯云IM Desk：官方客服平台；2026-09-17官方接入指南；[来源](https://cloud.tencent.com/document/product/269/117050)
- 18 腾讯企点：官方商业客服；官方概述；[来源](https://cloud.tencent.com/document/product/1177/40500)
- 19 微信公众号客服：官方渠道；腾讯Desk文档；[来源](https://cloud.tencent.com.cn/document/product/269/117048)
- 20 微信小程序客服：官方渠道；腾讯Desk文档；[来源](https://cloud.tencent.com/document/product/269/117049)
- 21 智齿客服：商业客服；2023-11-21帮助；[来源](https://help.zhichi.com/pages/423660/)
- 22 美洽：商业客服；厂商帮助；[来源](https://www.meiqia.com/help/article/access-channel/)
- 23 网易七鱼：商业客服；合作伙伴页面，非原厂近期接入证明；[来源](https://www.qiyukf.net.cn/product/wechatService.html)
- 24 Udesk：商业客服；厂商API字段；[来源](https://www-cdn-source.udesk.cn/doc/apiv2/customers/)
- 25 微伴助手：企微SCRM；帮助转载；[来源](https://hfbangfu.com/pages/help_wb/1140.php)
- 26 尘锋：企微SCRM；厂商产品页；[来源](https://www.dustess.com/customer-service)
- 27 WeChat-MCP：开源桌面实验；README；未实测；[来源](https://github.com/BiboyQG/WeChat-MCP)
- 28 wechat-mac-rpa：开源桌面实验；README+更新；未实测；[来源](https://github.com/wq19901103wq/wechat-mac-rpa)
- 29 dify-on-wechat：开源历史渠道；README明确停用；[来源](https://github.com/hanfangyuan4396/dify-on-wechat)
- 30 partme openclaw-plugins：开源候选；元数据；未核代码；[来源](https://github.com/partme-ai/openclaw-plugins)
- 31 Chatwoot：开源多渠道客服；元数据；本轮未复测Captain；[来源](https://github.com/chatwoot/chatwoot)
- 32 Customer-Agent：开源电商客服；元数据与已有ROADMAP；未跑；[来源](https://github.com/JC0v0/Customer-Agent)
- 33 Wechaty：开源历史Bot SDK；元数据；[来源](https://github.com/wechaty/wechaty)
- 34 微语 Bytedesk：客服平台候选；厂商文档；[来源](https://uniapp.weiyuai.cn/docs/zh-CN/docs/channel/wechat_work_robot/)
- 35 阿里云无影JVS Claw：第三方官方Bot集成；厂商技术文档；[来源](https://help.aliyun.com/zh/jvs/wechat-access)
- 36 ClawCreek：第三方Bot集成候选；厂商文档；[来源](https://clawcreek.ai/docs/wechat?lang=zh)
- 37 ThinkingAI：企业机器人集成；2026-10-07厂商文档；[来源](https://docs.thinkingai.cn/zh/manual/wecom)
- 38 叮当小宝CS：电商客服对照；厂商页面；[来源](https://www.dingdang.asia/index.html)

## 2026-12-02 增量证据审计（基线 57e4f588b3276c3eb2dba2d03deb235b38e62998）
新增五条候选（39–43）；原38条保留，合计43条，包含产品、渠道、SDK，不能表述为43款成熟个人微信软件。

### 39 wxAgent：重点补充商业竞品
厂商面向小店/小团队，Windows 10/11 Beta，声明视觉/RPA、新消息自动回复、多窗口、商品报价及订单输出。官网有工作台与登录界面截图（S86原页面引用）；未安装、未扫码、未验证自动收款或并发。S87公开999元/次部署（1电脑、1账号、1主要业务场景，30条问答以内、14天有限调优）；标准版月费字段未渲染，模型费用另付；定制按项目报价。这是服务型收入的真实报价证据而非成交。S88隐私声明承认账号/运行日志/主动提交等信息可能收集，在线模型可能获得上下文；不能把主页“本地化”当完全不外送。S89第3、8节承认账号受限/封禁、数据损失、经营中断及免责主张；无腾讯许可证据，免责效力未评估。参考其知识库上线服务、报价/订单业务串联、明确交付范围，不复用微信自动操作、收款及营销路径。作为重点候选，与微响/有客/微客同列；Beta和无独立实测不足以证明成熟度，暂不替换原五强。

### 四个新增技术组件
| 候选 | Stars / Forks | 许可 | 近况 | 可借鉴 |
|---|---:|---|---|---|
| WecomTeam/wecom-openclaw-plugin | 479 / 83 | package MIT；独立LICENSE待核 | 2026-10-19 package/推送 | 官方企业Bot/Agent接入；不是微信客服KF |
| WecomTeam/wecom-cli | 3394 / 231 | MIT LICENSE | 2026-11-18 pushed | 官方办公工具及内部Bot最近会话推送；不代替客服 |
| WecomTeam/aibot-node-sdk | 123 / 19 | package MIT；独立LICENSE待核 | 2026-04-07 pushed，package 1.0.6 | Node WebSocket官方企微机器人；不是个人微信 |
| binarywang/WxJava | 33225 / 9037 | Apache-2.0 API元数据 | 2026-12-02 pushed | KF接口、DTO、状态及收发契约参考 |

S90–S94；无独立运行或近期release证明。WxJava的 Java 技术栈不强行引入 Node/TS 宿主；优先审计 KF 实现、签名、错误、分页和测试；只复用必要实现并遵守许可证。调整生产主线的三个优先开源技术参考：WxJava（KF接口参考，优先）、Chatwoot（会话生命周期与接管，按模块许可）、Tencent/openclaw-weixin（独立Agent入口，非KF）。Jev仍是人工副驾/失效反馈的重要交互参考，不作生产微信发送适配器。 
### 原竞品字段更正
有客官网S04明确Windows安装程序，具体版本范围仍未知；2026-09-21帮助S98证实厂商配置转人工规则及通知，不能外推真实安全或并发。微客9月14日公开报价S09重新取得：68/238/488元每月、年费408/1428/2980元；交易/续费未知。ClawBot稳定标签2.4.10为11月20官方发布自述，当前registry仍未取得（S84）。无独立用户长测新增证据。
