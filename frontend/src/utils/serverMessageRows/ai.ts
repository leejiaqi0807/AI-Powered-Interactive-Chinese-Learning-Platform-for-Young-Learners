import { SERVER_MESSAGE } from './matched'
import type { MessageRow } from './types'

export const INVALID_SECRET_ID = 'Enter a SecretId of up to 200 characters without spaces.'
export const BASE_URL_TOO_LONG = 'Enter an API base URL of up to 500 characters.'

/** Backend messages of the ai module, translated like the rows in utils/serverMessages.ts. */
export const AI_MESSAGES: readonly MessageRow[] = [
  // Pronunciation and handwriting check failures (TencentPronunciationClient, AiPracticeCheckService)
  [
    SERVER_MESSAGE.CHECK_IN_PROGRESS,
    'Semakan latihan ini masih berjalan. Cuba lagi sebentar nanti.',
    '这次练习仍在评分，请稍后重试。',
  ],
  [
    'The previous check was interrupted. Check the recording or photo again for a new score.',
    'Semakan sebelum ini terhenti. Hantar semula rakaman atau foto untuk mendapatkan markah baharu.',
    '上次评分已中断。请重新提交录音或照片。',
  ],
  [
    "SparkBot couldn't hear any speech in this recording. Record it again a little closer to the microphone.",
    'SparkBot tidak dapat mendengar sebarang pertuturan dalam rakaman ini. Rakam sekali lagi lebih dekat dengan mikrofon.',
    'SparkBot 没有在这段录音里听到说话声。请靠近麦克风再录一次。',
  ],
  [
    'Enter the Mandarin target in Chinese characters.',
    'Masukkan teks sasaran Mandarin dalam aksara Cina.',
    '请用汉字填写要朗读的普通话词句。',
  ],
  [
    'This audio file could not be read. Choose another file or record again.',
    'Fail audio ini tidak dapat dibaca. Pilih fail lain atau rakam semula.',
    '无法读取这段音频。请选择其他文件，或重新录音。',
  ],
  [
    'Choose a recording of five minutes or less.',
    'Pilih rakaman yang berdurasi lima minit atau kurang.',
    '请选择五分钟以内的录音。',
  ],
  [
    'We could not match this recording to the target. Read the target aloud and try again.',
    'Rakaman ini tidak dapat dipadankan dengan teks sasaran. Baca teks itu dengan kuat dan cuba lagi.',
    '这段录音无法与目标文字匹配。请朗读目标文字后再试一次。',
  ],
  [
    'We could not read the handwriting clearly. Retake the photo in good light with the whole character in frame.',
    'Tulisan tangan tidak cukup jelas. Ambil semula foto dalam cahaya yang baik dan pastikan seluruh aksara kelihatan.',
    '照片里的手写字看不清。请在光线充足的地方重拍，让整个字完整入镜。',
  ],

  // Pronunciation and handwriting checks (AiPracticeCheckService)
  [
    'Check type must be RECORDING or HANDWRITING.',
    'Jenis semakan tidak sah. Pilih rakaman atau tulisan tangan.',
    '评分类型无效。请选择录音或手写。',
  ],
  ['Practice check was not found.', 'Semakan latihan tidak ditemui.', '找不到这次练习的评分记录。'],

  // What Xiaomei remembers: "Forget" and its Undo (XiaomeiMemoryService), and conversation summary (XiaomeiService)
  [SERVER_MESSAGE.MEMORY_NOTE_GONE, 'Xiaomei tidak lagi mengingat perkara ini.', '小美已经不记得这一条了。'],
  ['The conversation has no turns yet.', 'Perbualan ini belum mempunyai giliran lagi.', '对话还没有任何内容。'],

  // AI answer reports, chat sessions and admin usage log (AiResponseReportService, AiLogService, AiService, AiPracticeCheckService)
  ['Message is required.', 'Mesej diperlukan.', '请填写消息内容。'],
  ['Topic is required.', 'Topik diperlukan.', '请填写话题。'],
  ['Target text is required.', 'Teks sasaran diperlukan.', '请填写目标文字。'],
  [SERVER_MESSAGE.CHAT_GONE, 'Sesi sembang AI tidak ditemui.', '找不到该 AI 聊天会话。'],
  [
    'Chat history changed. Reopen it before clearing.',
    'Sejarah sembang berubah. Buka semula sebelum memadamkannya.',
    '对话记录已更新，请重新打开后再清空。',
  ],
  ['AI chat message was not found.', 'Mesej sembang AI tidak ditemui.', '找不到该 AI 聊天消息。'],
  [
    'AI response snapshot is required when no server-side AI chat message can be resolved.',
    'Salinan jawapan AI diperlukan apabila mesej sembang AI tidak dapat dikenal pasti.',
    '无法找到对应的 AI 聊天消息时，需要提供 AI 回答内容。',
  ],
  ['AI response report was not found.', 'Laporan jawapan AI tidak ditemui.', '找不到该 AI 回答举报。'],
  ['This AI report is already closed.', 'Laporan AI ini sudah ditutup.', '该 AI 举报已关闭。'],
  [
    'This AI report changed. Check the latest details before deciding.',
    'Laporan AI ini telah berubah. Semak butiran terkini sebelum membuat keputusan.',
    '该 AI 举报已更新，请核对最新内容后再作决定。',
  ],
  [
    "You already reported this, and an admin has decided. Read the admin's note in AI Helper › Ask SparkBot › My reports.",
    'Anda sudah melaporkan perkara ini dan pentadbir telah membuat keputusan. Baca nota pentadbir dalam Pembantu AI › Tanya SparkBot › Laporan saya.',
    '你已经举报过这项内容，管理员也已作出决定。请在“AI 助手 › 问 SparkBot › 我的举报”中查看管理员的备注。',
  ],
  ['Reviewer note is required.', 'Nota penyemak diperlukan.', '请填写审核备注。'],
  ['Invalid AI feature key.', 'Kunci ciri AI tidak sah.', 'AI 功能标识无效。'],
  ['Invalid AI feature filter.', 'Penapis ciri AI tidak sah.', 'AI 功能筛选条件无效。'],
  ['Invalid AI result filter.', 'Penapis keputusan AI tidak sah.', 'AI 结果筛选条件无效。'],
  ['Invalid AI report review status.', 'Status semakan laporan AI tidak sah.', 'AI 举报的审核状态无效。'],
  ['Invalid AI report reason category.', 'Kategori sebab laporan AI tidak sah.', 'AI 举报的原因类别无效。'],

  // Admin › AI › Providers: saving, copying and testing a feature's settings (AiProviderSettingsService)
  ['Unknown AI feature.', 'Ciri AI tidak dikenali.', '未知的 AI 功能。'],
  [
    'These AI provider settings changed while you were editing. Reload the page to see the saved values.',
    'Tetapan penyedia AI ini berubah semasa anda menyunting. Muat semula halaman untuk melihat nilai yang disimpan.',
    '在你编辑期间，这些 AI 服务提供方设置已被更改。请重新加载页面查看已保存的值。',
  ],
  [
    'Only the settings of a text or handwriting feature can be used for all text features.',
    'Hanya tetapan ciri teks atau tulisan tangan boleh digunakan untuk semua ciri teks.',
    '只有文字功能或书写评测的设置可以用于所有文字功能。',
  ],
  [
    'Save this feature with its own (Custom) settings first.',
    'Simpan ciri ini dengan tetapannya sendiri (Tersuai) dahulu.',
    '请先用此功能自己的（自定义）设置保存。',
  ],
  [
    'The saved key of this feature can no longer be read. Enter it again and save first.',
    'Kunci yang disimpan untuk ciri ini tidak dapat dibaca lagi. Masukkannya semula dan simpan dahulu.',
    '此功能已保存的密钥无法再读取。请先重新输入并保存。',
  ],
  [
    'Only text and handwriting features can be tested.',
    'Hanya ciri teks dan tulisan tangan boleh diuji.',
    '只能测试文字功能和书写评测。',
  ],
  [
    'This setting does not apply to this feature.',
    'Tetapan ini tidak berkaitan dengan ciri ini.',
    '此设置不适用于该功能。',
  ],
  ["Choose where this feature's settings come from.", 'Pilih sumber tetapan ciri ini.', '请选择此功能设置的来源。'],
  ['Choose an AI provider.', 'Pilih penyedia AI.', '请选择 AI 服务提供方。'],
  [
    'Choose OpenAI, Anthropic, DeepSeek or an OpenAI-compatible provider.',
    'Pilih OpenAI, Anthropic, DeepSeek atau penyedia yang serasi dengan OpenAI.',
    '请选择 OpenAI、Anthropic、DeepSeek 或兼容 OpenAI 的服务提供方。',
  ],
  [
    'Handwriting checks need OpenAI or Anthropic, which can read images.',
    'Semakan tulisan tangan memerlukan OpenAI atau Anthropic, yang boleh membaca imej.',
    '书写评测需要能读取图片的 OpenAI 或 Anthropic。',
  ],
  [BASE_URL_TOO_LONG, 'Masukkan URL asas API sehingga 500 aksara.', '请输入不超过 500 个字符的 API 基础地址。'],
  [
    'Enter an HTTPS address without a user name, password, query or fragment. Plain HTTP is allowed for this computer (localhost) only.',
    'Masukkan alamat HTTPS tanpa nama pengguna, kata laluan, pertanyaan atau serpihan. HTTP biasa hanya dibenarkan untuk komputer ini (localhost).',
    '请输入不含用户名、密码、查询参数或片段的 HTTPS 地址。仅本机（localhost）可使用普通 HTTP。',
  ],
  ['Enter an HTTPS address of a public host.', 'Masukkan alamat HTTPS bagi hos awam.', '请输入公共主机的 HTTPS 地址。'],
  [
    'Enter the API base URL of the OpenAI-compatible provider.',
    'Masukkan URL asas API penyedia yang serasi dengan OpenAI.',
    '请输入兼容 OpenAI 的服务提供方的 API 基础地址。',
  ],
  [
    'Enter a model name of up to 120 characters without spaces.',
    'Masukkan nama model sehingga 120 aksara tanpa ruang.',
    '请输入不超过 120 个字符且不含空格的模型名称。',
  ],
  [
    'Enter the model name for this provider.',
    'Masukkan nama model untuk penyedia ini.',
    '请输入该服务提供方的模型名称。',
  ],
  [
    'Effort applies to Anthropic models only. Leave it empty.',
    'Usaha hanya untuk model Anthropic. Biarkan kosong.',
    '思考强度仅适用于 Anthropic 模型，请留空。',
  ],
  [
    'Choose low, medium, high, xhigh or max, or leave effort empty.',
    'Pilih low, medium, high, xhigh atau max, atau biarkan usaha kosong.',
    '请选择 low、medium、high、xhigh 或 max，或将思考强度留空。',
  ],
  [
    'Enter an API key of up to 400 printable characters without spaces.',
    'Masukkan kunci API sehingga 400 aksara boleh cetak tanpa ruang.',
    '请输入不超过 400 个可打印字符且不含空格的 API 密钥。',
  ],
  ['Enter the API key.', 'Masukkan kunci API.', '请输入 API 密钥。'],
  [
    'The saved key can no longer be read. Enter the API key again.',
    'Kunci yang disimpan tidak dapat dibaca lagi. Masukkan kunci API sekali lagi.',
    '已保存的密钥无法再读取。请重新输入 API 密钥。',
  ],
  [
    'Enter the API key again: the provider or its address changed.',
    'Masukkan kunci API sekali lagi: penyedia atau alamatnya telah berubah.',
    '请重新输入 API 密钥：服务提供方或其地址已更改。',
  ],
  ['Enter the Tencent SecretId.', 'Masukkan SecretId Tencent.', '请输入腾讯云 SecretId。'],
  [
    INVALID_SECRET_ID,
    'Masukkan SecretId sehingga 200 aksara tanpa ruang.',
    '请输入不超过 200 个字符且不含空格的 SecretId。',
  ],
  ['Enter the Tencent AppID.', 'Masukkan AppID Tencent.', '请输入腾讯云 AppID。'],
  [
    'Enter the AppID as 1 to 20 digits.',
    'Masukkan AppID sebagai 1 hingga 20 digit.',
    '请输入 1 到 20 位数字的 AppID。',
  ],
  [
    'Enter a SecretKey of up to 400 printable characters without spaces.',
    'Masukkan SecretKey sehingga 400 aksara boleh cetak tanpa ruang.',
    '请输入不超过 400 个可打印字符且不含空格的 SecretKey。',
  ],
  ['Enter the Tencent SecretKey.', 'Masukkan SecretKey Tencent.', '请输入腾讯云 SecretKey。'],
  [
    'The saved SecretKey can no longer be read. Enter it again.',
    'SecretKey yang disimpan tidak dapat dibaca lagi. Masukkannya semula.',
    '已保存的 SecretKey 无法再读取。请重新输入。',
  ],
  ['Enter the Tavus deployment ID.', 'Masukkan ID penempatan Tavus.', '请输入 Tavus 部署 ID。'],
  [
    'Enter a deployment ID of up to 100 letters, digits, hyphens or underscores.',
    'Masukkan ID penempatan sehingga 100 huruf, digit, sempang atau garis bawah.',
    '请输入最多 100 个字母、数字、连字符或下划线组成的部署 ID。',
  ],
  // "Test connection" (AiProviderSettingsService.test): the result; a failed one adds the provider's technical detail,
  // which stays in English
  [
    'The provider answered. The connection works.',
    'Penyedia menjawab. Sambungan berfungsi.',
    '服务提供方已回复，连接正常。',
  ],
  [
    'The provider gave no usable answer. Check the API key, model and address.',
    'Penyedia tidak memberikan jawapan yang boleh digunakan. Semak kunci API, model dan alamat.',
    '服务提供方没有给出可用的回复。请检查 API 密钥、模型和地址。',
  ],
  [
    'AI is switched off on the server (AI_ENABLE_REAL_PROVIDER is false).',
    'AI dimatikan pada pelayan (AI_ENABLE_REAL_PROVIDER ialah false).',
    '服务器已关闭 AI（AI_ENABLE_REAL_PROVIDER 为 false）。',
  ],
  ['This feature is switched off.', 'Ciri ini dimatikan.', '此功能已关闭。'],
  [
    'The server default has no AI provider for this feature.',
    'Tetapan lalai pelayan tiada penyedia AI untuk ciri ini.',
    '服务器默认设置没有为此功能指定 AI 服务提供方。',
  ],
  ['Enter the API key and save first.', 'Masukkan kunci API dan simpan dahulu.', '请先输入 API 密钥并保存。'],
  ['Enter the model name and save first.', 'Masukkan nama model dan simpan dahulu.', '请先输入模型名称并保存。'],
  ['The API base URL is not allowed.', 'URL asas API tidak dibenarkan.', '该 API 基础地址不被允许。'],
  [
    'The saved key can no longer be read. Enter it again and save.',
    'Kunci yang disimpan tidak dapat dibaca lagi. Masukkannya semula dan simpan.',
    '已保存的密钥无法再读取。请重新输入并保存。',
  ],
  ['This provider cannot read images.', 'Penyedia ini tidak dapat membaca imej.', '该服务提供方无法读取图片。'],
  ['The saved settings are incomplete.', 'Tetapan yang disimpan tidak lengkap.', '已保存的设置不完整。'],
  // Why a request in the admin usage log has no answer (AiGateway and the provider clients). Configuration details stay
  // in English.
  [
    'Blocked by the AI safety check before the provider call.',
    'Disekat oleh semakan keselamatan AI sebelum dihantar kepada penyedia.',
    '在发送给服务提供方之前被 AI 安全检查拦截。',
  ],
  [
    'AI reply withheld by the AI safety check.',
    'Balasan AI ditahan oleh semakan keselamatan AI.',
    'AI 回复未通过 AI 安全检查，已被隐藏。',
  ],
  [
    'The user reached their own AI request limit.',
    'Pengguna telah mencapai had permintaan AI mereka sendiri.',
    '该用户已达到自己的 AI 请求上限。',
  ],
  [
    'Provider request failed or timed out.',
    'Permintaan kepada penyedia gagal atau tamat masa.',
    '向服务提供方发送的请求失败或超时。',
  ],
  ['Stopped before the answer arrived.', 'Dihentikan sebelum jawapan diterima.', '在收到回答之前已停止。'],
  ['Provider response text was empty.', 'Balasan penyedia tidak mengandungi teks.', '服务提供方返回的内容为空。'],
  ['Provider returned an empty response body.', 'Penyedia mengembalikan balasan kosong.', '服务提供方返回了空的响应。'],
  [
    'Provider response did not contain any choices.',
    'Balasan penyedia tidak mengandungi sebarang pilihan jawapan.',
    '服务提供方返回的内容中没有任何候选回答。',
  ],
  [
    'Provider response choice format was invalid.',
    'Format pilihan jawapan dalam balasan penyedia tidak sah.',
    '服务提供方返回的候选回答格式无效。',
  ],
  [
    'Provider response message format was invalid.',
    'Format mesej dalam balasan penyedia tidak sah.',
    '服务提供方返回的消息格式无效。',
  ],
  [
    'Provider response status was not completed.',
    'Penyedia tidak menyelesaikan balasan.',
    '服务提供方没有完成这次回复。',
  ],
  ['Provider response was filtered.', 'Balasan penyedia telah ditapis.', '服务提供方过滤了这次回复。'],
  ['Provider response was incomplete.', 'Balasan penyedia tidak lengkap.', '服务提供方返回的内容不完整。'],
  [
    'Provider response was not valid JSON.',
    'Balasan penyedia bukan JSON yang sah.',
    '服务提供方返回的不是有效的 JSON。',
  ],
  [
    'Provider response was missing the fields the feature needs.',
    'Balasan penyedia tidak mempunyai medan yang diperlukan oleh ciri ini.',
    '服务提供方返回的内容缺少该功能需要的字段。',
  ],
  ['Invalid pronunciation target.', 'Teks sasaran sebutan tidak sah.', '发音目标文字无效。'],
  ['The audio upload could not be decoded.', 'Audio yang dimuat naik tidak dapat dinyahkod.', '无法解码上传的音频。'],
  ['The recording was longer than 300 seconds.', 'Rakaman melebihi 300 saat.', '录音超过 300 秒。'],
  [
    'The pronunciation service detected no speech.',
    'Perkhidmatan sebutan tidak mengesan sebarang pertuturan.',
    '发音服务没有检测到语音。',
  ],
  [
    'The pronunciation service could not match the audio to the reference.',
    'Perkhidmatan sebutan tidak dapat memadankan audio dengan rujukan.',
    '发音服务无法将音频与参考文本匹配。',
  ],
  ['Tencent pronunciation assessment failed.', 'Penilaian sebutan Tencent gagal.', '腾讯发音评测失败。'],
]
