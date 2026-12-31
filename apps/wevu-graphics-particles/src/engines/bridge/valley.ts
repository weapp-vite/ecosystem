export function drawValley(c: CanvasRenderingContext2D): void {
  function shape(color: string, ...points: number[]) {
    c.beginPath()
    c.moveTo(points[0]!, points[1]!)
    for (let i = 2; i < points.length; i += 2) {
      c.lineTo(points[i]!, points[i + 1]!)
    }
    c.closePath()
    c.fillStyle = color
    c.fill()
  }

  function disc(x: number, y: number, r: number, color: string) {
    c.beginPath()
    c.arc(x, y, r, 0, Math.PI * 2)
    c.fillStyle = color
    c.fill()
  }

  function pine(x: number, base: number, height: number, color: string) {
    c.save()
    c.translate(x, base)
    c.scale(height / 50, height / 50)
    c.fillStyle = color
    c.fillRect(-1, -12, 2, 12)
    shape(color, 0, -50, 6, -32, 3, -33, 9, -20, 5, -21, 12, -7, 0, -10, -11, -6, -5, -22, -9, -19, -3, -34, -6, -31)
    c.restore()
  }

  c.save()
  c.fillStyle = '#fff4d8'
  c.fillRect(0, 0, 340, 480)
  disc(259, 161, 46, '#ffeab9')
  disc(259, 161, 36, '#ffca61')
  shape('#fff9e6', 200, 173, 265, 170, 283, 164, 296, 165, 310, 159, 340, 160, 340, 174)
  shape('#fff9e6', 0, 152, 29, 149, 45, 139, 63, 140, 74, 148, 116, 152)
  shape('#467274', 68, 169, 76, 171, 83, 167, 76, 174)
  shape('#467274', 89, 159, 94, 160, 99, 157, 94, 162)

  // 远峰的亮面和积雪留在两侧，让中央的绳索轮廓清晰。
  shape('#d1dfc5', 0, 192, 40, 215, 101, 160, 121, 188, 130, 185, 176, 229, 205, 205, 215, 208, 253, 181, 286, 220, 340, 187, 340, 376, 0, 376)
  shape('#b2d4c3', 101, 160, 94, 198, 103, 193, 76, 238, 31, 223)
  shape('#b2d4c3', 253, 181, 238, 215, 240, 226, 192, 239, 215, 208)
  shape('#fffae5', 75, 184, 101, 160, 121, 188, 108, 179, 103, 184, 98, 175, 90, 183, 89, 178)
  shape('#fffae5', 233, 196, 253, 181, 271, 202, 255, 193, 249, 199, 247, 192)
  shape('#98caba', 0, 175, 26, 187, 55, 225, 71, 229, 87, 246, 124, 237, 163, 260, 187, 254, 224, 265, 261, 235, 277, 239, 315, 196, 340, 186, 340, 463, 0, 463)
  shape('#e1e7c9', 43, 251, 144, 244, 170, 239, 211, 241, 268, 249, 167, 248, 131, 252)
  shape('#78b8aa', 0, 211, 36, 238, 66, 242, 99, 272, 122, 275, 195, 346, 256, 463, 0, 463)
  shape('#62a89f', 340, 222, 292, 246, 264, 278, 245, 281, 208, 327, 187, 336, 108, 463, 340, 463)

  // 峡谷两岸共用局部坐标，错开树线与岩层。
  function bank(right: boolean) {
    c.save()
    if (right) {
      c.translate(340, 0)
      c.scale(-1, 1)
    }
    const offset = right ? 14 : 0
    for (let i = 0; i < 13; i++) {
      const x = 7 + i * 9
      pine(x, 260 + x * 0.94 + offset, 14 + (i * 13 + offset) % 27, '#448d84')
    }
    shape('#448d84', 0, 250 + offset, 53, 287 + offset, 115, 351 + offset, 123, 388, 165, 463, 0, 463)
    shape('#306e69', 0, 287, 64, 343 + offset, 81, 390, 112, 412, 133, 463, 0, 463)
    pine(4, 323, right ? 87 : 102, '#205958')
    pine(21, 321, right ? 47 : 61, '#296b60')
    pine(35, 323, 35, '#367968')

    shape('#153e40', 0, 320, 56, 320, 56, 342, 49, 353, 53, 372, 42, 397, 45, 412, 56, 435, 56, 463, 0, 463)
    shape('#39665b', 0, 332, 51, 332, 46, 349, 28, 354, 22, 376, 0, 390)
    shape('#699076', 0, 333, 39, 333, 28, 344, 15, 345, 0, 363)
    shape('#285453', 0, 395, 21, 382, 32, 358, 48, 355, 36, 389, 12, 416, 0, 422)
    shape('#39665b', 0, 434, 29, 400, 33, 421, 13, 448, 0, 451)
    shape('#285453', 13, 463, 43, 428, 52, 454, 51, 463)
    for (let i = 0; i < 21; i++) {
      const x = (i * 23 + offset) % 39
      const y = 341 + i * 5.6
      shape(i % 3 ? '#50786a' : '#84a384', x, y, x + 5, y - 2, x + 3, y + 1, x, y + 2)
    }
    shape('#77984d', 0, 320, 56, 320, 56, 329, 44, 328, 37, 333, 20, 330, 12, 335, 0, 334)
    c.fillStyle = '#e8c46d'
    c.fillRect(0, 320, 56, 5)
    c.fillStyle = '#fff0ad'
    c.fillRect(0, 320, 56, 2)
    shape('#a5b852', 0, 321, 0, 311, 6, 318, 9, 309, 11, 317, 17, 314, 14, 321)
    disc(7, 312, 2.5, '#ffb34e')
    disc(13, 315, 1.6, '#fff3c4')
    c.restore()
  }
  bank(false)
  bank(true)

  c.fillStyle = '#369c98'
  c.fillRect(0, 463, 340, 17)
  c.fillStyle = '#9ae0ca'
  c.fillRect(0, 463, 340, 3)
  for (let i = 0; i < 22; i++) {
    c.fillStyle = i % 3 ? '#76caba' : '#fff2c2'
    c.fillRect((i * 73) % 321, 466 + (i * 7) % 13, 4 + i % 6 * 3, 1.5)
  }
  c.restore()
}
