import { aiDisclosureMessages } from './aiDisclosureMessages'

/** The Responsible AI guidance (the public page and the learner's drawer: useResponsibleAiGuidance). Namespace `responsibleAi`. */
export const responsibleAiMessages = {
  en: {
    title: 'Responsible AI guidance',
    roleTitle: 'Optional support for beginners',
    roleCopy:
      'The AI Helper is optional. You can finish every lesson, practice set and class without it, and you can turn AI hints off on your Account page.',
    limitsTitle: 'AI can be wrong',
    // The first mention of Xiaomei on the public site: it says who she is.
    limitsCopy:
      'SparkBot and Xiaomei (the speaking partner in AI Helper) write their replies with an AI model. A reply can sound sure and still be wrong, most often with tones, names and cultural details. Check important answers against your lessons, and if an answer looks wrong, use Report so an admin can review it.',
    boundsTitle: 'How answers are bounded',
    boundsCopy:
      'Answers aim to cover beginner Mandarin. Topic and safety filters can miss problems. Ask in English, Malay or Simplified Chinese. Daily limits apply.',
    voiceTitle: 'Voice, speaking and handwriting',
    voiceCopy:
      'AI text, photos and voice are optional and enabled separately. Turn them off in Account → Privacy and data. Practice scores are estimates, not certification. Refusal does not prevent ordinary lessons.',
    dataTitle: 'What is sent to the AI provider',
    // The providers the server reports decide which of these are shown: see aiDisclosureParagraphs.
    dataWhat:
      'The request uses the text or handwriting photo you submit, plus relevant context such as earlier messages in the same chat.',
    dataWhatText:
      'The request uses the text you submit, plus relevant context such as earlier messages in the same chat.',
    dataTarget: 'Requests go from our server to {target}.',
    dataTargetByFeature: 'Depending on the feature, requests go from our server to {target}.',
    dataPhotoTarget: 'Handwriting photos go to {target} only.',
    dataMinimise: aiDisclosureMessages.en.piiFilter + ' Avoid including personal information in what you send.',
    dataUnknown:
      'When the AI Helper is connected to an AI provider, our server sends your text or handwriting photo to that provider.',
    safetyTitle: 'Safety checks',
    safetyCopy:
      'The safety checks are on unless an admin turns them off. Your AI requests and the AI answers are screened against a list of unsafe words: a request that fails is not sent and an answer that fails is not shown.',
    safetyLiveCalls:
      'Live calls with Xiaomei run directly between your browser and Tavus, so this list does not screen them. You can end a call at any time.',
    reportTitle: 'Report an answer',
    reportCopy:
      'Report an answer or score to request human review. A report may contain a separate copy of the question, answer and your note. Clearing a chat does not clear its report. Check My reports for the outcome.',
    disclaimerLabel: 'Shown in the AI Helper:',
  },
  ms: {
    title: 'Panduan AI Bertanggungjawab',
    roleTitle: 'Sokongan pilihan untuk pemula',
    roleCopy:
      'Pembantu AI adalah pilihan. Anda boleh menyelesaikan setiap pelajaran, set latihan dan kelas tanpanya, dan anda boleh mematikan petunjuk AI di halaman Akaun anda.',
    limitsTitle: 'AI boleh tersilap',
    limitsCopy:
      'SparkBot dan Xiaomei (rakan bertutur dalam Pembantu AI) menulis balasan mereka dengan model AI. Balasan boleh kedengaran yakin tetapi masih salah, paling kerap tentang nada, nama dan butiran budaya. Semak jawapan penting dengan pelajaran anda, dan jika jawapan kelihatan salah, gunakan Laporkan supaya pentadbir dapat menyemaknya.',
    boundsTitle: 'Bagaimana jawapan dihadkan',
    boundsCopy:
      'Jawapan menyasarkan bahasa Mandarin peringkat asas. Penapis topik dan keselamatan boleh terlepas masalah. Tanya dalam bahasa Inggeris, Melayu atau Cina Ringkas. Had harian dikenakan.',
    voiceTitle: 'Suara, pertuturan dan tulisan tangan',
    voiceCopy:
      'Teks AI, foto dan suara ialah pilihan berasingan. Matikan di Akaun → Privasi dan data. Skor latihan ialah anggaran dan bukan pensijilan. Penolakan tidak menghalang pelajaran biasa.',
    dataTitle: 'Apa yang dihantar kepada penyedia AI',
    dataWhat:
      'Permintaan menggunakan teks atau foto tulisan tangan yang anda hantar, serta maklumat berkaitan seperti mesej terdahulu dalam sembang yang sama.',
    dataWhatText:
      'Permintaan menggunakan teks yang anda hantar, serta maklumat berkaitan seperti mesej terdahulu dalam sembang yang sama.',
    dataTarget: 'Permintaan dihantar daripada pelayan kami kepada {target}.',
    dataTargetByFeature: 'Bergantung pada ciri, permintaan dihantar daripada pelayan kami kepada {target}.',
    dataPhotoTarget: 'Foto tulisan tangan dihantar kepada {target} sahaja.',
    dataMinimise:
      aiDisclosureMessages.ms.piiFilter + ' Elakkan memasukkan maklumat peribadi dalam apa yang anda hantar.',
    dataUnknown:
      'Apabila Pembantu AI disambungkan kepada penyedia AI, pelayan kami menghantar teks atau foto tulisan tangan anda kepada penyedia itu.',
    safetyTitle: 'Semakan keselamatan',
    safetyCopy:
      'Semakan keselamatan dihidupkan melainkan pentadbir mematikannya. Permintaan AI anda dan jawapan AI disemak berdasarkan senarai perkataan tidak selamat: permintaan yang gagal tidak dihantar dan jawapan yang gagal tidak dipaparkan.',
    safetyLiveCalls:
      'Panggilan langsung dengan Xiaomei berlangsung terus antara pelayar anda dengan Tavus, jadi senarai ini tidak menyaringnya. Anda boleh menamatkan panggilan pada bila-bila masa.',
    reportTitle: 'Laporkan jawapan',
    reportCopy:
      'Laporkan jawapan atau skor untuk meminta semakan manusia. Laporan mungkin menyimpan salinan soalan, jawapan dan nota secara berasingan. Mengosongkan sembang tidak memadam laporan. Semak hasil di Laporan saya.',
    disclaimerLabel: 'Dipaparkan dalam Pembantu AI:',
  },
  'zh-CN': {
    title: '负责任 AI 指南',
    roleTitle: '为初学者提供的可选支持',
    roleCopy: 'AI 助手是可选的。不用它，你也能完成每个课时、每组练习和每个课堂；你还可以在“账号”页面关闭 AI 提示。',
    limitsTitle: 'AI 可能出错',
    limitsCopy:
      'SparkBot 和小美（AI 助手里的口语伙伴）都用 AI 模型撰写回复。回复听起来很肯定，也可能是错的，最常见于声调、名字和文化细节。重要的答案请对照课时内容；如果回答看起来不对，请使用“举报”，让管理员审核。',
    boundsTitle: '回答受到哪些限制',
    boundsCopy: '回答以初级中文学习为主。主题及安全过滤可能有遗漏。可用英语、马来语或简体中文提问。每天有使用限额。',
    voiceTitle: '语音、口语和书写',
    voiceCopy:
      'AI 文本、图片和语音均为可选项，分别开启。可在“账号 → 隐私与数据”中撤回。练习评分仅供参考，不能作为认证。拒绝不影响普通学习。',
    dataTitle: '哪些内容会发送给 AI 服务提供方',
    dataWhat: '请求会使用你提交的文字或手写照片，以及相关信息，例如同一对话中较早的消息。',
    dataWhatText: '请求会使用你提交的文字及相关信息，例如同一对话中较早的消息。',
    dataTarget: '请求由我们的服务器发送到 {target}。',
    dataTargetByFeature: '请求由我们的服务器发送到 {target}，具体取决于所用的功能。',
    dataPhotoTarget: '手写照片只会发送到 {target}。',
    dataMinimise: aiDisclosureMessages['zh-CN'].piiFilter + '请避免在你发送的内容中提供个人信息。',
    dataUnknown: '当 AI 助手连接到 AI 服务提供方时，服务器会将你提交的文字或手写照片发送给该服务提供方。',
    safetyTitle: '安全检查',
    safetyCopy:
      '安全检查默认开启，除非管理员将其关闭。你的 AI 请求和 AI 回答都会对照不安全词语列表进行筛查：未通过的请求不会发送，未通过的回答不会显示。',
    safetyLiveCalls: '与小美的实时通话由你的浏览器直接连接 Tavus，不经过这份词语列表的筛查。你可以随时结束通话。',
    reportTitle: '举报回答',
    reportCopy:
      '可举报回答或评分以申请人工复核。举报可能单独保留提问、回答和备注的副本，清空对话不会清除举报。可在“我的举报”中查看处理结果。',
    disclaimerLabel: 'AI 助手中会显示：',
  },
} as const
