# 受控素材文本附件（初始候选，默认关闭）

素材正文和外部链接登记保持原有工作流。文本附件独立 D1 表，不共享权利保障、公告附件。仅支持 UTF-8 .txt，每个素材最多一份；未开放 PDF、图像、压缩包或其他文件，不宣称病毒扫描。实际上传验证格式、限额、权限、修订和幂等键；独立 AES-GCM 密钥加密名称及字节，授权用户下载并按原权限移除。内容不进入外部服务或 MCP。

## 开放前必要条件

- 经批准的个人信息处理、告知/同意（包括适用监护人保护）、保留和删除政策及正式参考编号；保留与上传须分别获批。
- 独立迁移 worker/migration-material-attachments.sql；现有素材无需改写。配置独立秘密 MATERIAL_ATTACHMENT_DATA_KEY（64 hex 字符，绝不提交或回显），建立恢复与轮换手续。
- 经审批后配置 MATERIAL_ATTACHMENT_POLICY_APPROVED=true、MATERIAL_ATTACHMENT_POLICY_REFERENCE、MATERIAL_ATTACHMENT_RETENTION_APPROVED=true、MATERIAL_ATTACHMENT_RETENTION_DAYS（1–3650）、MATERIAL_ATTACHMENT_MAX_BYTES（最大131072）、MATERIAL_ATTACHMENT_MAX_TOTAL_BYTES（每位素材所有者最大1048576）、MATERIAL_ATTACHMENT_MAX_GLOBAL_BYTES（全站最大16777216）。硬上界非实际获批额度；密文 base64 开销及 D1/审计/备份成本尚需核实，不新增收费资源。
- 到期访问自动拒绝。真实物理清理由经批准、经网站认证的主任，在 MATERIAL_ATTACHMENT_MANUAL_RETENTION_ENABLED=true 时调用 POST /api/materials/attachments/purge-expired，按每批最多50项、原保留政策参考与期限匹配、到期双重检查及审计删除，返回 removed 与 needs_followup。策略变更不得扩大历史删除范围；旧策略须独立治理。现有 Worker 日触发器尚未接入此模块：当前审计表需要真实用户ID，不能伪造系统操作人为主任。生产应确认责任人及可验证清理排程或专门系统审计；到期拒绝读不等于物理删除，也不代表备份已擦除。完成后方可设置 MATERIAL_ATTACHMENT_UPLOAD_ENABLED=true。
- 不公开密钥、附件正文或名称。仅站内真实授权下载，不提供公开附件直链。上线启用前核实用户保护、数据生命周期、附件安全与故障恢复。
