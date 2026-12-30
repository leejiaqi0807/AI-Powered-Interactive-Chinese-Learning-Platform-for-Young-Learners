import { computed, shallowRef } from 'vue'
import { appLocale } from '@/plugins/i18n'
import { getAuthSessionVersion } from './http'
import { apiGet, apiPut } from './request'

export const POLICY_VERSION = 'P05-2026-12-30.1'
export const purposes = ['TEXT', 'IMAGE', 'SPEECH'] as const
type Purpose = (typeof purposes)[number]
export interface PrivacySettings {
  owner: number
  version: string
  choices: Partial<Record<Purpose, boolean>>
}

const messages = {
  en: {
    support:
      'For access, correction, deletion or a complaint, choose Account. For a suspected leak, choose Safety. Staff use your message and contact details to respond, including by email. Omit passwords and other people’s details.',
    title: 'Privacy and data',
    allow: 'Allow',
    deny: 'Keep off',
    revoke: 'Withdraw',
    off: 'Off',
    on: 'On',
    TEXT: 'AI text',
    IMAGE: 'Handwriting photos',
    SPEECH: 'Voice',
    detail: {
      TEXT: 'Send text, relevant chat history, learning goals and context to Claude (Anthropic) for replies, practice, quiz drafts, summaries and plan suggestions. Chats and memory have a proposed 90-day limit. Plans follow your account.',
      IMAGE:
        'Send a handwriting photo and target text to Claude (Anthropic) for feedback. Crop out names, faces and surroundings. Only the assessment goes into practice history.',
      SPEECH:
        'For assessment, Tencent Cloud receives the recording and target text. For dictation, your browser may send speech to its provider. Sending the transcript to Claude needs AI text permission too. Practice history holds results, not audio.',
    },
    hint: 'Optional. Processing may occur outside Malaysia. Avoid personal or sensitive details. Ordinary lessons still work. Withdraw in Account to stop future requests. This cannot recall data already sent.',
    disabled: 'This option is off. You can enable it in Account → Privacy and data.',
    failed: 'Could not verify your choice. Please reload. No new request was sent to the provider.',
    export: 'Download my data',
    pass: 'Current password',
    note: 'Your JSON contains personal information. Save it privately. Use Help for attachments, large files, corrections or a complaint.',
    retry: 'Unable to export. Check your password, wait a minute or contact Help.',
    done: 'Download requested.',
    saved: 'Choice saved.',
  },
  ms: {
    support:
      'Untuk akses, pembetulan, pemadaman atau aduan, pilih Akaun. Jika disyaki berlaku kebocoran, pilih Keselamatan. Kakitangan menggunakan mesej dan butiran hubungan untuk menjawab termasuk melalui e-mel. Elakkan kata laluan dan butiran orang lain.',
    title: 'Privasi dan data',
    allow: 'Benarkan',
    deny: 'Kekal dimatikan',
    revoke: 'Tarik balik',
    off: 'Mati',
    on: 'Aktif',
    TEXT: 'Teks AI',
    IMAGE: 'Foto tulisan tangan',
    SPEECH: 'Suara',
    detail: {
      TEXT: 'Hantar teks, sejarah sembang berkaitan, matlamat dan konteks pembelajaran kepada Claude (Anthropic) untuk jawapan, latihan, draf kuiz, ringkasan dan cadangan pelan. Had sembang dan ingatan yang dicadangkan ialah 90 hari. Pelan disimpan bersama akaun.',
      IMAGE:
        'Hantar foto tulisan tangan dan teks sasaran kepada Claude (Anthropic) untuk maklum balas. Potong nama, wajah dan latar. Hanya penilaian disimpan dalam sejarah latihan.',
      SPEECH:
        'Tencent Cloud menerima rakaman dan teks sasaran untuk penilaian. Pelayar mungkin menghantar suara kepada penyedianya untuk imlak. Penghantaran transkrip kepada Claude juga memerlukan izin teks AI. Hanya keputusan disimpan dalam sejarah latihan.',
    },
    hint: 'Pilihan sahaja. Pemprosesan mungkin berlaku di luar Malaysia. Elakkan butiran peribadi atau sensitif. Pelajaran biasa kekal tersedia. Tarik balik di Akaun untuk menghentikan permintaan baharu. Data yang telah dihantar tidak boleh ditarik semula.',
    disabled: 'Pilihan ini dimatikan. Aktifkan di Akaun → Privasi dan data.',
    failed: 'Pilihan tidak dapat disahkan. Muat semula. Tiada permintaan baharu dihantar kepada penyedia.',
    export: 'Muat turun data saya',
    pass: 'Kata laluan semasa',
    note: 'Fail JSON mengandungi maklumat peribadi. Simpan dengan selamat. Gunakan Bantuan untuk lampiran, fail besar, pembetulan atau aduan.',
    retry: 'Eksport gagal. Semak kata laluan, tunggu seminit atau hubungi Bantuan.',
    done: 'Muat turun diminta.',
    saved: 'Pilihan disimpan.',
  },
  'zh-CN': {
    support:
      '查阅、更正、删除或投诉请选择账号主题，疑似泄露请选择安全主题。工作人员会使用消息和联系方式处理请求，可能通过邮件回复。请勿提交密码或他人资料。',
    title: '隐私与数据',
    allow: '同意并启用',
    deny: '保持关闭',
    revoke: '撤回同意',
    off: '已关闭',
    on: '已启用',
    TEXT: 'AI 文本',
    IMAGE: '手写图片',
    SPEECH: '语音',
    detail: {
      TEXT: '将文字、相关对话、学习目标和上下文发给 Claude（Anthropic），用于答疑、练习、测验草稿、总结和学习计划建议。对话与记忆拟保存 90 天，学习计划随账号保留。',
      IMAGE: '将手写照片与目标文字发给 Claude（Anthropic）获取反馈。请先裁去姓名、人脸和背景。练习历史仅保存评估结果。',
      SPEECH:
        '腾讯云接收录音和目标文本以评测发音。听写时浏览器可能把语音发给其服务商。将转写结果发给 Claude 还需单独允许 AI 文本。练习历史保存评估结果，不含原音频。',
    },
    hint: '这些功能均为可选项，数据可能在马来西亚境外处理。请勿包含个人或敏感信息。拒绝不影响普通课程。在账号页撤回可停止后续请求，已发送的数据无法撤回。',
    disabled: '该功能已关闭，可在“账号 → 隐私与数据”中启用。',
    failed: '暂时无法核实授权，请刷新后重试。未向服务商发送新请求。',
    export: '下载我的数据',
    pass: '当前密码',
    note: 'JSON 文件含个人信息，请妥善保管。附件、大批量数据、更正或投诉可通过帮助页申请。',
    retry: '导出失败。请核对密码、稍等一分钟或通过帮助页联系我们。',
    done: '已请求下载。',
    saved: '已保存选择。',
  },
}
export const privacyText = computed(() => messages[appLocale.value])
export const prompt = shallowRef<{ purpose: Purpose; resolve: (answer: boolean | null) => void }>()
export const notice = shallowRef('')
export function finishChoice(value: boolean | null) {
  prompt.value?.resolve(value)
  prompt.value = undefined
}
export async function privacySettings() {
  const state = await apiGet<PrivacySettings>('/users/me/privacy')
  if (state.version !== POLICY_VERSION) throw new Error('Privacy version changed')
  return state
}
export function changeChoice(state: PrivacySettings, purpose: Purpose, allowed: boolean) {
  return apiPut<PrivacySettings>('/users/me/privacy/' + purpose, {
    owner: state.owner,
    version: state.version,
    language: appLocale.value,
    allowed,
  })
}

let checking = false
// Re-read from the server even after an earlier grant. A different tab may have withdrawn permission.
export async function permit(purpose: Purpose): Promise<boolean> {
  if (checking) return false
  checking = true
  const session = getAuthSessionVersion()
  const current = () => session === getAuthSessionVersion()
  notice.value = ''
  try {
    const state = await privacySettings()
    if (!current()) return false
    const choice = state.choices[purpose]
    if (choice === true) return true
    if (choice === false) {
      notice.value = privacyText.value.disabled
      return false
    }
    const answer = await new Promise<boolean | null>((resolve) => {
      prompt.value = { purpose, resolve }
    })
    if (answer === null || !current()) return false
    const saved = await changeChoice(state, purpose, answer)
    return current() && saved.owner === state.owner && saved.choices[purpose] === true
  } catch {
    if (current()) notice.value = privacyText.value.failed
    return false
  } finally {
    checking = false
  }
}
