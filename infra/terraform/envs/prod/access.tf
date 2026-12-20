# 管理画面（https://kokohima.app/admin）を Cloudflare Access で守る（docs/specs/T-118-admin-dashboard.md 決めたこと2・3）
# 見てよいのはオーナーのメールアドレスだけ。アドレスはコミットしない（TF_VAR_admin_emails で渡す。CI は秘密 CLOUDFLARE_ADMIN_EMAILS）
# Worker でも Access の JWT とアドレスを確かめる（ACCESS_TEAM_DOMAIN・ACCESS_AUD・ADMIN_EMAILS の wrangler secret）。
# ここを消しても Worker の確かめで 404 のままになるが、消すと Access の前段の守りがなくなるので、消すときは仕様書を直してから

variable "admin_emails" {
  type        = list(string)
  sensitive   = true
  description = "管理画面を見てよいメールアドレス（JSON の配列。例：[\"owner@example.com\"]）"

  validation {
    condition     = length(var.admin_emails) > 0 && alltrue([for e in var.admin_emails : can(regex("^[^@[:space:]]+@[^@[:space:]]+$", e))])
    error_message = "admin_emails にメールアドレスを1つ以上渡す（CI は秘密 CLOUDFLARE_ADMIN_EMAILS）。"
  }
}

# 使い回しのポリシー（アカウントに1つ）。オーナーのアドレスだけを通す
resource "cloudflare_zero_trust_access_policy" "admin_owner" {
  account_id = var.account_id
  name       = "kokohima-prod-admin-owner"
  decision   = "allow"
  include    = [for e in var.admin_emails : { email = { email = e } }]
}

# kokohima.app/admin（その下のパスも含む）を守るアプリ
resource "cloudflare_zero_trust_access_application" "admin" {
  account_id       = var.account_id
  name             = "kokohima-prod-admin"
  domain           = "kokohima.app/admin"
  type             = "self_hosted"
  session_duration = "24h"
  policies = [{
    id         = cloudflare_zero_trust_access_policy.admin_owner.id
    precedence = 1
  }]
}

# Worker の ACCESS_AUD（wrangler secret）に入れる値
output "admin_access_aud" {
  value = cloudflare_zero_trust_access_application.admin.aud
}
