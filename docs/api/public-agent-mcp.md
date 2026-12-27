# 公开 Agent MCP（候选实现）

标准远程 MCP 与站内 OAuth 授权。原有私有 Sites 连接、设备授权及 75 项工具独立运行，不迁移现有凭证。公开发现不意味着匿名工具调用或公开班级档案。

## 接入方式

候选生产地址（部署和配置后才能生效）：`https://history.qingran.vip/api/mcp/public`。公开安装与人工登记入口：`https://history.qingran.vip/mcp-connect`。

- Protected Resource Metadata：`/.well-known/oauth-protected-resource/api/mcp/public`。
- Authorization Server Metadata：`/.well-known/oauth-authorization-server`。
- 授权端点：`/api/mcp/public/authorize`；令牌端点：`/api/mcp/public/token`；撤销端点：`/api/mcp/public/revoke`。
- OAuth 2.1 authorization code + PKCE S256；registered public client（token_endpoint_auth_method=none）；RFC 8707 resource 必须等于完整 MCP URI；RFC 9207 iss 回调；最长 15 分钟不透明访问令牌，7 天绝对授权期限，轮换刷新并检测重放。MCP Streamable HTTP JSON 响应，协议支持 2025-11-25 / 2025-06-18；不宣称支持 2026-07-28 全部功能、SSE 或未经验证的客户端。页面不向模型提供 JWT、密码、人员资料、token 或 cookie。
- 站点管理员登记真实客户端的固定 ID、用户可识别名称和完整 HTTPS callback。客户端配置时使用管理员提供的登记 ID、自己的完全一致 callback、scope=`history:guide` 和资源 URI；客户端生成随机 state、独立 PKCE verifier，核验回调 state/iss，按标准从 token endpoint 交换。未登记客户端、任意回调、通配符、无 PKCE、静态 token、匿名执行不受支持；动态注册（DCR/CIMD）及 loopback callback 未实现：现有服务没有对外部回调归属或外部元数据安全抓取的自动确权能力，不能为自动安装放宽回调校验。支持可手工配置预登记 public client ID 的普通 Agent 及实际联测的官方 SDK；仅支持 DCR/CIMD 的客户端暂不兼容。浏览器用户在 `/authorize-agent` 登录并确认，`/account` 可撤销独立授权。备用域名账户管理引导前往官方主站单独登录，不跨域传递网站 JWT。
- 客户端 ID 仅为公开标识，不是秘密；重定向 URI 必须由真实客户端提供且管理员核实控制权。不要复用一个已分配 ID 给其他产品或变更所指组织；旧配置删除会停止对应调用。

### 配置

Pages canonical origin 显式配置以下变量；不得填写不属于实际注册客户端的回调，也不得用示例开启生产。`PUBLIC_MCP_CLIENTS` JSON 数组最多 100 个独立客户端（无客户端时元数据仍可公开发现、MCP 返回401标准认证挑战；新授权与换令牌关闭，账户可管理旧授权）。

```json
{
  "PUBLIC_MCP_ISSUER": "https://history.qingran.vip",
  "PUBLIC_MCP_CLIENTS": [
    {
      "id": "registered-example",
      "name": "Example Agent",
      "redirect_uri": "https://agent.example.invalid/oauth/callback"
    }
  ]
}
```

示例域名故意不可用。管理员核验实际回调、配置生效并提供 MCP URI 和对应客户端 ID 后，客户端在自己的 OAuth 客户端中添加服务器。无需 OpenAI 开放平台目录、实名或付款配置。不得将私有 Sites 绑定凭证用于公共端点。

#### 运营者登记工具

在独立管理目录维护当前注册清单 JSON（仅客户端公开标识与回调，不含 secret、token 或用户资料）。先由接入方提供实际 callback 并核验其归属，再运行下列命令生成下一版配置；客户端 ID 默认随机生成，也可在接入方确有固定 ID 要求时明确指定 `--client-id`。工具不会自行改动部署或注册外部账号。

```sh
node scripts/tools/public-mcp-client-registry.mjs register --name "Agent 名称" --callback "经核验的实际 HTTPS 回调 URI" --registry existing-clients.json > next-clients.json
node scripts/tools/public-mcp-client-registry.mjs validate --registry next-clients.json
# 停用客户端时保留其他登记，生成下一版；不覆盖历史或复用 ID
node scripts/tools/public-mcp-client-registry.mjs remove --registry next-clients.json --client-id "欲停用的已登记 ID" > disabled-clients.json
```

首次登记省略 `--registry`。审核生成的 JSON 后，管理员在 Cloudflare Pages 对应正式环境设置 `PUBLIC_MCP_CLIENTS` 为该 JSON 内容、`PUBLIC_MCP_ISSUER` 为确切站点源（不要设置 Worker 独立域），并完成同一提交的部署。将已登记 ID、精确回调、MCP URI 交给接入方；公开工具只有通过网站个人授权和 OAuth 交换才可调用。停用客户端会拒绝既有令牌，用户仍能在账户页彻底撤销。

## 工具范围及数据披露

| 公开工具                   | 正常返回/作用                                                                  |
| -------------------------- | ------------------------------------------------------------------------------ |
| get_connection_status      | 当前凭证有效及管理入口；无账户用户名、ID、角色、名册状态                       |
| get_history_site_guide     | 官方用途、编纂规范、投稿、账户及查阅入口                                       |
| get_editorial_guidelines   | 公开编纂原则、叙事/史评规范、真实史料与文学加工边界                            |
| get_archive_taxonomy       | 学期、正史外史戏史、审稿状态等公开规范枚举                                     |
| get_submission_workflow    | 投稿与审核业务流程说明，无个人稿件、联系方式或审核意见                         |
| get_event_format           | 编纂字段与类型的静态说明，无真实范例                                           |
| get_public_archive_summary | 零级且已审核的公开记录总量五条区间，无个体、逐条、时间、查询过滤或私有计数     |
| open_history_section       | 仅固定安全业务 URL；所有实际读写继续由班史网站的登录、角色、权限及资源校验执行 |

八项工具均要求有效 OAuth access token，不执行业务写入，不含模型输入的任意 URL。公开工具不会接收、读取、返回真实名册、考号、真实姓名、密码、健康资料、未成年人个人史料或未授权私有信息。保护原私有接口及其原有适用范围，扩展公开能力前分别审查数据及权限。

## 现有 75 项私有工具能力映射

逐项检查私有适配器 `qingranawa/15class-history-plugin@app/mcp/route.ts`（a786856c）。75 项现有工具；安全网页等效 66 项、暂不直接公开 3 项、受限等效 3 项、协议代替 2 项、协议等效 1 项。网页等效指向安全站内业务流程，不等于公开 MCP 能直接执行原工具。

| 现有工具                             | 公开候选处置 | 实际范围与理由                                                                                |
| ------------------------------------ | ------------ | --------------------------------------------------------------------------------------------- |
| `delete_committee_history`           | 安全网页等效 | /admin?tab=committee；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `delete_biography`                   | 安全网页等效 | /admin?tab=biography；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `delete_topic`                       | 安全网页等效 | /admin?tab=topics；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写         |
| `delete_commemoration`               | 安全网页等效 | /admin?tab=commemorations；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写 |
| `create_user`                        | 安全网页等效 | /admin?tab=users；密码、身份和角色必须在站内安全表单                                          |
| `change_password`                    | 安全网页等效 | /account；密码只进入站内安全表单                                                              |
| `get_account_action_status`          | 暂不直接公开 | 敏感账户操作状态不传给公开 Agent；在 /account 按权限查看                                      |
| `prepare_roster_import`              | 安全网页等效 | /admin?tab=roster；考号、真实姓名及批量文件不得传给公开 Agent                                 |
| `prepare_roster_revoke`              | 安全网页等效 | /admin?tab=roster；名册资料和绑定操作必须在站内                                               |
| `get_operation_status`               | 暂不直接公开 | 状态查询绑定的业务对象、操作结果和审计需独立脱敏与准入；原私有工具保留                        |
| `get_relationship_graph`             | 暂不直接公开 | 可能重建未成年人社会关系，公开 Agent 不返回；原私有工具保留                                   |
| `get_profile`                        | 受限等效     | get_connection_status（仅返回连接是否有效；无账户标识）                                       |
| `list_my_submissions`                | 安全网页等效 | /account 投稿记录，原始个人投稿留站内                                                         |
| `list_characters`                    | 安全网页等效 | /admin?tab=characters；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写     |
| `list_materials`                     | 安全网页等效 | /admin?tab=materials；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `list_users`                         | 安全网页等效 | /admin?tab=users；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写          |
| `get_review_history`                 | 安全网页等效 | /admin?tab=review 或 /admin?tab=records；审核人、意见、私有对象留站内                         |
| `get_audit_log`                      | 安全网页等效 | /admin?tab=logs；内部账号、操作记录不传给公开 Agent                                           |
| `get_system_config`                  | 安全网页等效 | /admin?tab=system；内部配置不传给公开 Agent                                                   |
| `list_committee_history`             | 安全网页等效 | /admin?tab=committee；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `list_biographies`                   | 安全网页等效 | /admin?tab=biography；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `get_my_biography`                   | 安全网页等效 | /editorial?own=1&tab=biography，原始人物资料留站内                                            |
| `get_biography_revisions`            | 安全网页等效 | /admin?tab=biography；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `list_record_versions`               | 安全网页等效 | /admin?tab=records；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写        |
| `list_record_relations`              | 安全网页等效 | /admin?tab=records；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写        |
| `list_topics`                        | 安全网页等效 | /admin?tab=topics；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写         |
| `get_timeline`                       | 安全网页等效 | /admin?tab=timeline；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写       |
| `list_commemorations`                | 安全网页等效 | /admin?tab=commemorations；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写 |
| `begin_account_link`                 | 协议代替     | 标准 OAuth authorize + 站内明确同意；原设备流保留                                             |
| `complete_account_link`              | 协议代替     | OAuth code/PKCE 交换；原设备流保留                                                            |
| `list_roster`                        | 安全网页等效 | /admin?tab=roster；名册资料留站内                                                             |
| `change_roster_binding`              | 安全网页等效 | /admin?tab=roster；真实身份不得传给 Agent                                                     |
| `open_private_workflow`              | 安全网页等效 | open_history_section（固定站内链接，不带凭据或私有对象标识）                                  |
| `manage_account_link`                | 安全网页等效 | /account 授权管理，站内撤销                                                                   |
| `get_class_history_api_capabilities` | 协议等效     | tools/list 与 initialize；仅枚举公开能力，不宣称私有功能                                      |
| `create_committee_history`           | 安全网页等效 | /admin?tab=committee；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `update_committee_history`           | 安全网页等效 | /admin?tab=committee；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `create_biography`                   | 安全网页等效 | /admin?tab=biography；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `update_biography`                   | 安全网页等效 | /admin?tab=biography；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `create_record_version`              | 安全网页等效 | /admin?tab=records；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写        |
| `update_record_version`              | 安全网页等效 | /admin?tab=records；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写        |
| `delete_record_version`              | 安全网页等效 | /admin?tab=records；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写        |
| `set_default_record_version`         | 安全网页等效 | /admin?tab=records；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写        |
| `link_records`                       | 安全网页等效 | /admin?tab=records；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写        |
| `unlink_records`                     | 安全网页等效 | /admin?tab=records；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写        |
| `create_topic`                       | 安全网页等效 | /admin?tab=topics；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写         |
| `update_topic`                       | 安全网页等效 | /admin?tab=topics；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写         |
| `upsert_timeline_entry`              | 安全网页等效 | /admin?tab=timeline；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写       |
| `delete_timeline_entry`              | 安全网页等效 | /admin?tab=timeline；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写       |
| `create_commemoration`               | 安全网页等效 | /admin?tab=commemorations；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写 |
| `update_commemoration`               | 安全网页等效 | /admin?tab=commemorations；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写 |
| `create_character`                   | 安全网页等效 | /admin?tab=characters；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写     |
| `update_character`                   | 安全网页等效 | /admin?tab=characters；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写     |
| `delete_character`                   | 安全网页等效 | /admin?tab=characters；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写     |
| `create_material`                    | 安全网页等效 | /admin?tab=materials；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `update_material`                    | 安全网页等效 | /admin?tab=materials；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `decide_material`                    | 安全网页等效 | /admin?tab=materials；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `delete_material`                    | 安全网页等效 | /admin?tab=materials；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写      |
| `set_user_access_level`              | 安全网页等效 | /admin?tab=users；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写          |
| `set_user_role`                      | 安全网页等效 | /admin?tab=users；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写          |
| `delete_user`                        | 安全网页等效 | /admin?tab=users；站内按现行权限查阅或执行操作，Agent 不接收对象内容、私有标识或代写          |
| `set_default_grade`                  | 安全网页等效 | /admin?tab=system；保留权限和审计，公开 Agent 不代写                                          |
| `get_event_format`                   | 受限等效     | get_event_format（静态字段/类型说明及官方链接；不返回原真实范例）                             |
| `list_events`                        | 安全网页等效 | /，具体史事和人物内容留站内                                                                   |
| `search_events`                      | 安全网页等效 | /，检索关键词及具体史事留站内                                                                 |
| `get_event`                          | 安全网页等效 | /，不传史事 ID 或正文；在站内查阅                                                             |
| `get_statistics`                     | 受限等效     | get_public_archive_summary（仅公开已审核总量五条区间；无人物、分类、时间、正文）              |
| `create_draft`                       | 安全网页等效 | /admin?tab=drafts；站内正文编辑                                                               |
| `submit_review`                      | 安全网页等效 | /admin?tab=drafts；站内审核流转                                                               |
| `review_event`                       | 安全网页等效 | /admin?tab=review；站内审核流转                                                               |
| `delete_event`                       | 安全网页等效 | /admin?tab=records；站内操作，访问和审计规则不变                                              |
| `submit_event`                       | 安全网页等效 | /submit；站内提交保持业务校验                                                                 |
| `list_record_access_levels`          | 安全网页等效 | /admin?tab=access；内部记录标识与访问等级留站内                                               |
| `set_record_access_level`            | 安全网页等效 | /admin?tab=access；任何变更在站内按现权限审计                                                 |
| `update_event`                       | 安全网页等效 | /admin?tab=records；站内编辑保持业务校验                                                      |

## 安全、验收与发布

1. 新增独立四张表及 fresh schema，先在隔离 D1 运行迁移两次并验证；不迁移旧插件或会话凭证，不读取生产历史数据。生产 schema-only 迁移必须由拥有授权的根管理者执行，先确认备份及版本。保留现有生产 Worker/Pages、私有 Sites 的配置和部署记录并可回滚。
2. 公共端点初次发布前配置真实客户端、启用内置原子分桶限速（授权全局120、每注册客户端30/分钟，令牌全局600、每客户端120/分钟；授权确认、撤销、有效MCP调用另有独立桶；无自报IP信任及全局站点规则变更）、避免记录 URL 查询和请求体（OAuth code/state/PKCE/refresh 不进入日志）。完整验证 Pages 域名及 well-known 路由；Cloudflare Worker 独立域不配置相同 issuer，不将 access token 转发其它域。保留 issuer 并将 PUBLIC_MCP_CLIENTS 设为空数组关闭公开工具和新授权，公开 discovery 及安装说明仍可访问，既有授权仍可在账户页撤销；禁止覆盖旧 D1 表或冻结数据。
3. 用隔离合成用户运行正负向测试：`node --test tests/api-public-oauth.test.mjs frontend/scripts/account-return-url.test.mjs`；UI：`npm --prefix frontend run test:e2e -- tests/public-oauth.spec.ts`；SDK：`tests/manual/public-mcp-sdk-smoke.mjs` 使用独立安装的官方 SDK 1.32.3、临时本机 HTTPS 证书与隔离 D1 验证真实 discovery、OAuth、工具调用及撤销；按原门禁运行 `npm run check` 及完整构建。正向覆盖 metadata、OAuth PKCE、initialize/list/call、独立注册回调及登录返回；负向覆盖未知客户端、错误回调、scope/resource 攻击、CSRF、跨账号及客户端边界、过期、拒绝、重放、撤销。模拟真实浏览器 callback 用合成域名和数据，禁止提交真实 PII。
4. 发布后以实际已登记的隔离客户端、合成账号、无敏感数据与授权记录实测；确认原私有 75 工具、设备链接及账户凭证未变化。未配置真实可信客户端或未完成远端验证前，不宣称公开 MCP 已上线可调用。

规范： [MCP Authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)、[Authorization Server Discovery](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery)、[RFC 7636](https://www.rfc-editor.org/rfc/rfc7636)、[RFC 9700](https://www.rfc-editor.org/rfc/rfc9700)、[RFC 9728](https://www.rfc-editor.org/rfc/rfc9728)、[RFC 9207](https://www.rfc-editor.org/rfc/rfc9207)、[RFC 8707](https://www.rfc-editor.org/rfc/rfc8707)。

独立 SDK 复验（仅临时本机环境）：

```sh
T=$(mktemp -d)
npm --prefix "$T" install --ignore-scripts --no-audit --no-fund @modelcontextprotocol/sdk@1.32.3
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=synthetic-local-mcp' -addext 'subjectAltName=IP:127.0.0.1' -keyout "$T/key.pem" -out "$T/cert.pem"
NODE_EXTRA_CA_CERTS="$T/cert.pem" MCP_SDK_DIR="$T/node_modules/@modelcontextprotocol/sdk" node tests/manual/public-mcp-sdk-smoke.mjs "$T/cert.pem" "$T/key.pem"
```

仅为隔离测试临时信任上述证书，不改变设备系统证书、不关闭 TLS 验证。SDK 依赖不进入业务项目及演示接入配置，生产不使用此证书或合成身份。
