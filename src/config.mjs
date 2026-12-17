const IMAGE_CAPABILITIES = Object.freeze([1, 2])
const VIDEO_CAPABILITIES = Object.freeze([4, 5, 6, 16, 19, 101])
const SPEECH_CAPABILITIES = Object.freeze([12, 106])
const TRANSCRIPTION_CAPABILITIES = Object.freeze([])
const AUDIO_CATALOG_CAPABILITIES = Object.freeze([...SPEECH_CAPABILITIES, 14, 15])

export const CAPABILITIES = Object.freeze({
  image: IMAGE_CAPABILITIES,
  video: VIDEO_CAPABILITIES,
  speech: SPEECH_CAPABILITIES,
  transcription: TRANSCRIPTION_CAPABILITIES,
  audioCatalog: AUDIO_CATALOG_CAPABILITIES,
  taskCatalog: Object.freeze([...IMAGE_CAPABILITIES, ...VIDEO_CAPABILITIES, ...SPEECH_CAPABILITIES]),
})

export const PATHS = Object.freeze({
  chatModels: "/api/wuji/desktopModels",
  chatCompletions: "/api/llmproxy/chat/completions",
  user: "/zenstudio/api/user",
  trpcPrefix: "/zenstudio/api/trpc",
  embeddingsUpstream: "/api/embeddingproxy/embeddings",
  rerankUpstream: "/api/embeddingproxy/rerank",
  embeddingsHost: "/v1/embeddings",
  imageGenerations: "/v1/images/generations",
  imageEdits: "/v1/images/edits",
  videos: "/v1/videos",
  audioSpeech: "/v1/audio/speech",
  forwardable: Object.freeze(["/api/llmproxy/", "/zenstudio/api/", "/zenvfx/api/"]),
})
