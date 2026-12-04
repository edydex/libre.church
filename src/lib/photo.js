// Profile photos: the picture someone chooses is cropped to a square and shrunk on the phone, so a
// big camera photo uploads quickly and any picture the phone can show (even HEIC on an iPhone)
// reaches the church server as an ordinary JPEG.
export async function squarePhoto(file, size = 640) {
  const url = URL.createObjectURL(file)
  try {
    const image = await new Promise((resolve, reject) => {
      const picture = new Image()
      picture.onload = () => resolve(picture)
      picture.onerror = () => reject(new Error('This picture could not be opened. Try a JPEG or PNG photo.'))
      picture.src = url
    })
    const side = Math.min(image.naturalWidth, image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = Math.min(size, side)
    canvas.getContext('2d').drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88))
    if (!blob) throw new Error('This picture could not be prepared. Try another one.')
    return blob
  } finally { URL.revokeObjectURL(url) }
}
