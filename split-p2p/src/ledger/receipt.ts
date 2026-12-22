const prefix = 'data:image/jpeg;base64,'
const maxLength = 192 * 1024
const maxSide = 1600

// Only accept the bounded, re-encoded raster format emitted below, never a
// remote URL, SVG or a caller-provided MIME type.
export function checkReceipt(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.length > maxLength || !value.startsWith(prefix))
    throw new Error('Receipt must be a JPEG data URL up to 192 KiB.')
  const data = value.slice(prefix.length)
  if (data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data))
    throw new Error('Receipt contains invalid base64.')
  const bytes = atob(data)
  if (!bytes.startsWith('\xff\xd8') || !bytes.endsWith('\xff\xd9'))
    throw new Error('Receipt is not a JPEG.')
  const word = (i: number) => bytes.charCodeAt(i) * 256 + bytes.charCodeAt(i + 1)
  let frame = false
  for (let i = 2; bytes.charCodeAt(i) === 255; ) {
    const marker = bytes.charCodeAt(i + 1)
    const size = word(i + 2)
    if (!Number.isInteger(size) || size < 2 || i + 2 + size > bytes.length - 2) break
    if (marker === 0xc0 || marker === 0xc2) {
      const height = word(i + 5), width = word(i + 7)
      if (frame || size < 11 || !height || !width || Math.max(height, width) > maxSide) break
      frame = true
    }
    if (marker === 0xda && frame && size >= 8 && i + 2 + size < bytes.length - 2) return
    i += size + 2
  }
  throw new Error('Receipt has invalid JPEG headers or dimensions.')
}

export async function compressReceipt(file: File): Promise<string> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024)
    throw new Error('Choose a JPEG, PNG or WebP image up to 12 MiB.')
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('This image could not be read. Choose another receipt.')
  })
  try {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('Image compression is unavailable.')
    const longest = Math.max(image.width, image.height)
    for (let side = maxSide; side >= 320; side *= 0.75) {
      const scale = Math.min(1, side / longest)
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      for (const quality of [0.82, 0.64]) {
        const url = canvas.toDataURL('image/jpeg', quality)
        if (url.length > maxLength) continue
        checkReceipt(url)
        return url
      }
    }
    throw new Error('Receipt is too large. Crop it and try again.')
  } finally {
    image.close()
  }
}
