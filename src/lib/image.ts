// Xử lý ảnh ngay trên máy (không cần Firebase Storage): cắt vuông ở giữa rồi thu nhỏ, trả về data URL JPEG
// để lưu thẳng vào Firestore. 256px chất lượng 0.82 thường chỉ khoảng 20–40KB, vừa đủ nét cho avatar.
// Trình duyệt tự xoay ảnh theo hướng chụp (EXIF) khi vẽ, nên ảnh chụp dọc trên iPhone không bị nằm ngang.

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Không đọc được ảnh'))
    }
    img.src = url
  })
}

export async function fileToSquareDataUrl(file: File, size = 256, quality = 0.82): Promise<string> {
  const img = await loadImage(file)
  const side = Math.min(img.naturalWidth, img.naturalHeight)
  const sx = (img.naturalWidth - side) / 2
  const sy = (img.naturalHeight - side) / 2
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý ảnh')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size)
  return canvas.toDataURL('image/jpeg', quality)
}

// Thu nhỏ ảnh (giữ tỉ lệ, cạnh dài ≤ maxSide) rồi trả về data URL JPEG. Nhận File (ảnh chọn / chụp) hoặc data URL có sẵn.
// Dùng cho ảnh món ăn ở Nhật ký công thức: 900px chất lượng 0.7 thường ~70–120KB.
export async function shrinkImage(src: File | string, maxSide = 900, quality = 0.7): Promise<string> {
  const img = typeof src === 'string' ? await loadUrl(src) : await loadImage(src)
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(1, Math.round(img.naturalWidth * scale))
  const h = Math.max(1, Math.round(img.naturalHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý ảnh')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, w, h)
  return canvas.toDataURL('image/jpeg', quality)
}

function loadUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Không đọc được ảnh'))
    img.src = url
  })
}
