import type { MessageRow } from './types'

/** Canonical backend refusal when resending an email change after no pending change remains. */
export const NO_PENDING_EMAIL_CHANGE_MESSAGE =
  'No email change is waiting for confirmation. Use Change email to start again.'

/** Canonical backend refusal when acting on an admin invite that was already accepted. */
export const INVITE_ALREADY_ACCEPTED_MESSAGE = 'This invite was already accepted.'
export const INVALID_INVITE_MESSAGE = 'This invite link is invalid or has expired. Ask an admin to send a new one.'
export const ACCOUNT_CHANGED_MESSAGE = 'This account changed. Review the latest details before changing access.'
export const QUESTION_CHANGED_MESSAGE = 'This question changed. Reopen it before saving your edits.'
export const REPLY_NOT_FOUND_MESSAGE = 'Reply was not found.'

/** Backend messages of the ops module, translated like the rows in utils/serverMessages.ts. */
export const OPS_MESSAGES: readonly MessageRow[] = [
  // Accounts, profiles, e-mail change and deletion
  ['User was not found.', 'Pengguna tidak ditemui.', '找不到该用户。'],
  [
    ACCOUNT_CHANGED_MESSAGE,
    'Akaun ini telah berubah. Semak butiran terkini sebelum mengubah akses.',
    '账号信息已变更。请核对最新详情后再更改登录权限。',
  ],
  [
    'Provide a display name or preferred language.',
    'Berikan nama paparan atau bahasa pilihan.',
    '请提供显示名称或首选语言。',
  ],
  ['Student profile could not be found.', 'Profil pelajar tidak ditemui.', '找不到学生资料。'],
  ['This is already your email address.', 'Ini sudah alamat e-mel anda.', '这已经是你的邮箱地址。'],
  [
    'The pending email change was replaced. Check the latest request.',
    'Permintaan pertukaran e-mel telah diganti. Semak permintaan terkini.',
    '待确认的邮箱变更已被替换，请核对最新申请。',
  ],
  [
    NO_PENDING_EMAIL_CHANGE_MESSAGE,
    'Tiada pertukaran e-mel yang menunggu pengesahan. Gunakan Tukar e-mel untuk bermula semula.',
    '没有等待确认的邮箱更改。请使用“更改邮箱”重新开始。',
  ],
  [
    'This confirmation link is invalid or has already been used.',
    'Pautan pengesahan ini tidak sah atau sudah digunakan.',
    '此确认链接无效或已被使用。',
  ],
  [
    'This confirmation link has expired. Ask for a new one in Account.',
    'Pautan pengesahan ini telah tamat tempoh. Minta pautan baharu di Akaun.',
    '此确认链接已过期，请在“账号”中重新申请。',
  ],
  [
    "The email address you typed doesn't match your account.",
    'Alamat e-mel yang anda taip tidak sepadan dengan akaun anda.',
    '你输入的邮箱地址与账号不符。',
  ],
  [
    "Admin accounts can't be deleted. Another admin can deactivate this account.",
    'Akaun pentadbir tidak boleh dipadam. Pentadbir lain boleh menyahaktifkan akaun ini.',
    '管理员账号不能删除，可由其他管理员停用此账号。',
  ],
  // Admin invites and users
  [
    'You cannot deactivate your own admin account.',
    'Anda tidak boleh menyahaktifkan akaun pentadbir anda sendiri.',
    '你不能停用自己的管理员账号。',
  ],
  ['Invalid user role filter.', 'Penapis peranan pengguna tidak sah.', '用户角色筛选条件无效。'],
  [
    INVALID_INVITE_MESSAGE,
    'Pautan jemputan ini tidak sah atau telah tamat tempoh. Minta pentadbir menghantar pautan baharu.',
    '此邀请链接无效或已过期，请让管理员重新发送。',
  ],
  // "Cancel invite"
  ['This invite was not found.', 'Jemputan ini tidak ditemui.', '找不到该邀请。'],
  [INVITE_ALREADY_ACCEPTED_MESSAGE, 'Jemputan ini sudah diterima.', '该邀请已被接受。'],
  [
    'This invite has changed. Check the latest invitation before trying again.',
    'Jemputan ini telah berubah. Semak jemputan terkini sebelum mencuba lagi.',
    '该邀请已变更，请核对最新邀请后重试。',
  ],
  [
    'This invite has expired. Send a new invite.',
    'Jemputan ini telah tamat tempoh. Hantar jemputan baharu.',
    '该邀请已过期，请重新发送邀请。',
  ],
  [
    "A deleted account can't be deactivated.",
    'Akaun yang telah dipadam tidak boleh dinyahaktifkan.',
    '已删除的账号无法停用。',
  ],
  [
    "A deleted account can't be reactivated.",
    'Akaun yang telah dipadam tidak boleh diaktifkan semula.',
    '已删除的账号无法重新启用。',
  ],
  ['Audit entry was not found.', 'Entri audit tidak ditemui.', '找不到该审计记录。'],
  [
    'This submission no longer matches the original request.',
    'Penyerahan ini tidak lagi sepadan dengan permintaan asal.',
    '本次提交的内容与原请求不一致。',
  ],
  [
    'This content has changed. Review it before trying again.',
    'Kandungan ini telah berubah. Semak kandungan ini sebelum mencuba semula.',
    '内容已更新，请核对后再试。',
  ],
  [
    'This activity has changed. Review it before trying again.',
    'Aktiviti ini telah berubah. Semak aktiviti ini sebelum mencuba semula.',
    '这项活动已更新，请核对后再试。',
  ],
  [
    'This activity changed while you were editing it.',
    'Aktiviti ini telah berubah semasa anda menyuntingnya.',
    '编辑期间，这项活动已被更新。',
  ],
  [
    'These settings changed. Review the saved values before editing again.',
    'Tetapan ini telah berubah. Semak nilai yang disimpan sebelum menyunting semula.',
    '设置已变更。再次编辑前，请先查看已保存的内容。',
  ],
  [
    QUESTION_CHANGED_MESSAGE,
    'Soalan ini telah berubah. Buka semula soalan sebelum menyimpan suntingan anda.',
    '这道题已被更新。请重新打开题目，再保存你的修改。',
  ],
  // Help & support
  [
    'There are new messages. Read them before continuing.',
    'Ada mesej baharu. Baca sebelum meneruskan.',
    '有新消息，请先阅读后再操作。',
  ],
  [
    'This request has changed. Refresh it before replying.',
    'Permintaan ini telah berubah. Muat semula sebelum membalas.',
    '该请求已有更新，请刷新后再回复。',
  ],
  ['Support request was not found.', 'Permintaan sokongan tidak ditemui.', '找不到该支持请求。'],
  ['Invalid support status filter.', 'Penapis status sokongan tidak sah.', '支持请求状态筛选无效。'],
  [
    'This request is solved. Reopen it first if you need to reply.',
    'Permintaan ini telah selesai. Buka semula dahulu jika anda perlu membalas.',
    '此请求已解决。如需回复，请先重新打开。',
  ],
  [
    'Email delivery is turned off. Your reply is still in the editor.',
    'Penghantaran e-mel dimatikan. Balasan anda masih dalam editor.',
    '邮件发送已关闭。回复仍保存在编辑框中。',
  ],
  [REPLY_NOT_FOUND_MESSAGE, 'Balasan tidak ditemui.', '找不到该回复。'],
  [
    "This requester can't open Support. Send the reply by email.",
    'Pemohon ini tidak boleh membuka Sokongan. Hantar balasan melalui e-mel.',
    '该请求者无法打开“支持”页面，请通过邮件发送回复。',
  ],
  // The Undo of "Mark as solved".
  [
    'This request changed. Review its latest status before continuing.',
    'Permintaan ini telah berubah. Semak status terkini sebelum meneruskan.',
    '这条支持请求已更新，请先核对最新状态。',
  ],
  [
    'Only a solved request can be reopened.',
    'Hanya permintaan yang telah selesai boleh dibuka semula.',
    '只有已解决的请求才能重新打开。',
  ],

  // Notifications and date filters
  ['Notification was not found.', 'Pemberitahuan tidak ditemui.', '找不到该通知。'],
  // An Undo request with more ids than the endpoint accepts in one batch.
  [
    'Too many notifications to mark as unread at once.',
    'Terlalu banyak pemberitahuan untuk ditanda belum dibaca sekali gus.',
    '一次要标为未读的通知太多。',
  ],
  [
    'Status must be UNREAD, READ or ALL.',
    'Status tidak sah. Pilih belum dibaca, sudah dibaca atau semua.',
    '状态无效。请选择未读、已读或全部。',
  ],
  [
    'The from date must be on or before the to date.',
    'Tarikh mula mestilah sama dengan atau sebelum tarikh akhir.',
    '开始日期不能晚于结束日期。',
  ],
  [
    'Date filter is out of the supported range.',
    'Penapis tarikh berada di luar julat yang disokong.',
    '日期筛选超出支持的范围。',
  ],
]
