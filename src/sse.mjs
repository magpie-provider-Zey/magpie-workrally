// Line-preserving SSE byte transform. Untouched events pass through byte-for-byte.
// Bytes are decoded only for inspection; invalid UTF-8 lines are never re-encoded.

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function isDataLine(text) {
  return text === "data" || text.startsWith("data:")
}

function lineBody(lineBytes) {
  let end = lineBytes.length
  if (end > 0 && lineBytes[end - 1] === 0x0a) end -= 1
  if (end > 0 && lineBytes[end - 1] === 0x0d) end -= 1
  return lineBytes.subarray(0, end)
}

function lineEndingBytes(lineBytes) {
  if (lineBytes.length >= 2 && lineBytes[lineBytes.length - 2] === 0x0d && lineBytes[lineBytes.length - 1] === 0x0a) {
    return new Uint8Array([0x0d, 0x0a])
  }
  if (lineBytes.length >= 1 && lineBytes[lineBytes.length - 1] === 0x0a) return new Uint8Array([0x0a])
  return new Uint8Array(0)
}

function joinBytes(parts) {
  let total = 0
  for (const part of parts) total += part.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

export function transformSseStream(body, transformPayload, { ensureDone = false } = {}) {
  let buffer = new Uint8Array(0)
  let pending = []
  let newline = new Uint8Array([0x0a])
  let sawData = false
  let sawDone = false
  let stopped = false

  const emit = (controller, bytes) => {
    if (bytes.length > 0) controller.enqueue(bytes)
  }

  function flushEvent(controller) {
    if (pending.length === 0) return
    const lines = pending
    pending = []

    const texts = lines.map((bytes) => decoder.decode(lineBody(bytes)))
    const dataIndexes = []
    for (let index = 0; index < texts.length; index += 1) {
      if (isDataLine(texts[index])) dataIndexes.push(index)
    }
    if (dataIndexes.length === 0) {
      for (const bytes of lines) emit(controller, bytes)
      return
    }

    const values = dataIndexes.map((index) => {
      const text = texts[index]
      return text.startsWith("data:") ? text.slice(5).replace(/^ /, "") : ""
    })
    const joined = values.join("\n")
    if (joined.trim() === "[DONE]") {
      sawDone = true
      stopped = true
      for (const bytes of lines) emit(controller, bytes)
      return
    }

    sawData = true
    let next = joined
    try {
      const transformed = transformPayload(joined)
      if (typeof transformed === "string") next = transformed
    } catch {
      next = joined
    }
    if (next === joined) {
      for (const bytes of lines) emit(controller, bytes)
      return
    }

    for (let index = 0; index < lines.length; index += 1) {
      if (!isDataLine(texts[index])) emit(controller, lines[index])
    }
    const dataLineBytes = lines[dataIndexes[0]]
    const ending = lineEndingBytes(dataLineBytes)
    const payloadBytes = encoder.encode(`data: ${next}`)
    emit(controller, joinBytes([payloadBytes, ending.length > 0 ? ending : newline]))
  }

  function handleLine(controller, lineBytes) {
    if (stopped) return
    const bodyBytes = lineBody(lineBytes)
    const text = decoder.decode(bodyBytes)
    if (bodyBytes.length === 0) {
      if (pending.length > 0) flushEvent(controller)
      emit(controller, lineBytes)
      return
    }
    const ending = lineEndingBytes(lineBytes)
    if (ending.length === 2) newline = new Uint8Array(ending)
    pending.push(lineBytes)
  }

  return body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        const bytes = typeof chunk === "string" ? encoder.encode(chunk) : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
        buffer = joinBytes([buffer, bytes])
        let cut = buffer.indexOf(0x0a)
        while (cut >= 0) {
          const lineBytes = buffer.slice(0, cut + 1)
          buffer = buffer.slice(cut + 1)
          handleLine(controller, lineBytes)
          cut = buffer.indexOf(0x0a)
        }
      },
      flush(controller) {
        if (buffer.length > 0) {
          if (!stopped) pending.push(buffer)
          buffer = new Uint8Array(0)
        }
        if (pending.length > 0) flushEvent(controller)
        if (stopped) return
        if (ensureDone && sawData && !sawDone) {
          const end = newline
          emit(controller, joinBytes([encoder.encode("data: [DONE]"), end, end]))
        }
      },
    }),
  )
}
