import type { Shape } from '@/i18n/format';

/** An administrator's recovery link (`/admin/recover`) and the console's notice about recoveries. */
export const zh = {
  title: '恢复管理员账号',
  lede: '设置新密码，并绑定新的验证器。',
  opening: '正在打开链接…',
  missing: '请打开完整的恢复链接。如果刷新过页面，请重新打开链接。',
  resetNote: '完成后，旧密码和旧验证器会失效，所有设备上的会话都会结束。',
  enableNote: '完成后，账号会重新启用，旧密码和旧验证器会失效，所有设备上的会话都会结束。',
  name: '管理员名称',
  email: '管理员邮箱',
  password: '新密码',
  confirm: '再次输入新密码',
  submit: '完成恢复',
  retry: '重试',
  done: '账号已恢复。请用新密码和验证器中的下一个验证码登录。',
  signIn: '前往登录',
  caption: '恢复链接 15 分钟内有效，只能使用一次。恢复操作会写入审计日志。',
  errors: {
    recovery_invalid: '恢复链接无效、已过期或已使用。如果刚才已提交，请先尝试用新密码登录；否则请向提供链接的人索取新链接。',
    password: '密码长度需为 12–256 个字符。',
    confirm: '两次输入的密码不一致。',
    totp: '验证码不正确。请确认扫描的是本页的二维码，然后重试。',
    network: '网络连接中断，结果尚不确定。如果刚才已提交，请先尝试用新密码登录；如果不行，再重试。',
    unavailable: '暂时无法处理，请稍后重试。',
  },
  notice: {
    title: '最近 7 天有管理员恢复操作',
    body: '如果你不知道这些操作，请立即联系其他管理员核实。',
    link: '查看审计日志',
  },
};

export const en: Shape<typeof zh> = {
  title: 'Recover an administrator account',
  lede: 'Set a new password and a new authenticator.',
  opening: 'Opening the link…',
  missing: 'Open the full recovery link. If you reloaded this page, open the link again.',
  resetNote: 'When you finish, the old password and authenticator stop working and every session ends.',
  enableNote: 'When you finish, the account is enabled again, the old password and authenticator stop working, and every session ends.',
  name: 'Administrator name',
  email: 'Administrator email',
  password: 'New password',
  confirm: 'New password again',
  submit: 'Finish recovery',
  retry: 'Try again',
  done: 'The account is recovered. Sign in with the new password and the next code from your authenticator.',
  signIn: 'Go to sign-in',
  caption: 'A recovery link works once, for 15 minutes. Recoveries are recorded in the audit log.',
  errors: {
    recovery_invalid: 'This recovery link is invalid, expired or already used. If you just submitted the form, try signing in with the new password first. Otherwise, ask whoever gave you the link for a new one.',
    password: 'Use 12 to 256 characters.',
    confirm: 'The two passwords do not match.',
    totp: 'The code is incorrect. Check that you scanned the QR code on this page, then try again.',
    network: 'The connection dropped, so the result is unknown. If you just submitted the form, try signing in with the new password first. If that does not work, try again.',
    unavailable: 'This is not available right now. Try again shortly.',
  },
  notice: {
    title: 'Administrator recovery activity in the past 7 days',
    body: 'If you were not expecting this, check with the other administrators now.',
    link: 'View the audit log',
  },
};
