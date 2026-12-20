/**
 * Image file → base64 (no data: prefix), longest side ≤ maxSide px. Browser only.
 * PNG stays PNG (chart screenshots are flat colours, so PNG is sharp and usually small) unless it's over ~1.5 MB,
 * then it becomes JPEG. Everything else becomes JPEG (~150–700 KB).
 */
export async function shrinkImage(file: Blob, maxSide = 1600): Promise<{ base64: string; contentType: 'image/jpeg' | 'image/png' }> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale)
  const ctx = canvas.getContext('2d')!
  if (file.type === 'image/png') {
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const png = canvas.toDataURL('image/png')
    if (png.length <= 2_000_000) { bmp.close?.(); return { base64: png.replace(/^data:[^,]*,/, ''), contentType: 'image/png' } }
    ctx.clearRect(0, 0, canvas.width, canvas.height)
  }
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  bmp.close?.()
  let q = 0.82, url = canvas.toDataURL('image/jpeg', q)
  while (url.length > 700_000 && q > 0.5) { q -= 0.1; url = canvas.toDataURL('image/jpeg', q) }
  return { base64: url.replace(/^data:[^,]*,/, ''), contentType: 'image/jpeg' }
}
