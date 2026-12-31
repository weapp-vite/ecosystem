import assert from 'node:assert/strict'

/** 同一凹形裁剪与旋转图页在两个实际后端的采样结果。 */
export async function verifyRigs(page) {
  const samples = await page.evaluate(async () => {
    const { createSpine2D, createDragonBones2D } = await import('/graphics.mjs')
    const { createRigRenderer2D } = await import('/rig.mjs')
    const { createRenderer2D } = await import('/2d.mjs')
    const canvas = () => Object.assign(document.createElement('canvas'), { width: 64, height: 64 })
    const atlas = canvas()
    const paint = atlas.getContext('2d')
    paint.fillStyle = 'magenta'
    paint.fillRect(0, 0, 64, 64)
    paint.fillStyle = 'red'
    paint.fillRect(8, 8, 24, 48)
    paint.fillStyle = 'blue'
    paint.fillRect(32, 8, 24, 48)
    const source = () => ({ image: atlas, frame: { x: 8, y: 8, width: 48, height: 48, rotated: true } })
    const rig = createSpine2D({
      bones: [{ name: 'world' }],
      slots: [{ name: 'boundary', bone: 'world', attachment: 'mask' }, { name: 'cloth', bone: 'world', attachment: 'fabric' }],
      skins: { default: {
        boundary: { mask: { type: 'clipping', end: 'cloth', vertexCount: 6, vertices: [0, 0, 48, 0, 48, -16, 16, -16, 16, -48, 0, -48] } },
        cloth: { fabric: { type: 'mesh', vertices: [0, 0, 48, 0, 48, -48, 0, -48], uvs: [0, 0, 1, 0, 1, 1, 0, 1], triangles: [0, 1, 2, 0, 2, 3] } },
      } },
    }, source)
    rig.root.x = rig.root.y = 8
    const flat = canvas()
    const scene = createRenderer2D(flat)
    scene.resize(64, 64)
    scene.stage.addChild(rig.root)
    scene.render()
    const output = canvas()
    const gl = output.getContext('webgl', { antialias: false })
    const batch = createRigRenderer2D(gl, { capacity: 1, nearest: true })
    const calls = batch.render([rig])
    const sample = (x, y) => {
      const rgba = new Uint8Array(4)
      gl.readPixels(x, 63 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
      return [...rgba]
    }
    const proof = [[40, 15], [16, 44], [42, 45]].map(([x, y]) => [sample(x, y), [...flat.getContext('2d').getImageData(x, y, 1, 1).data]])
    const dragon = createDragonBones2D({ armature: [{ name: 'a', bone: [{ name: 'bone' }], slot: [{ name: 's', parent: 'bone', color: { rM: 0, gO: 255, aM: 0, aO: 128 } }], skin: [{ slot: [{ name: 's', display: [{ name: 'circle' }] }] }] }] }, source)
    dragon.root.x = dragon.root.y = 32
    batch.render([dragon])
    const tinted = sample(34, 46)
    batch.release(atlas)
    paint.fillStyle = '#fff'
    paint.fillRect(0, 0, 64, 64)
    batch.render([rig])
    const fresh = sample(40, 15)
    batch.dispose()
    const stream = createRigRenderer2D(gl)
    const expanded = stream.render(Array.from({ length: 70 }).fill(dragon))
    const large = sample(34, 46)
    const shrunk = stream.render([dragon])
    const single = sample(34, 46)
    stream.dispose()
    return { calls, proof, fresh, tinted, expanded, large, shrunk, single, error: gl.getError() }
  })
  const expected = [[0, 0, 255, 255], [255, 0, 0, 255], [0, 0, 0, 0]]
  assert.ok(samples.calls > 1)
  for (const [index, pair] of samples.proof.entries()) {
    assert.deepEqual(pair, [expected[index], expected[index]])
  }
  assert.deepEqual(samples.fresh, [255, 255, 255, 255])
  assert.deepEqual(samples.tinted, [0, 128, 0, 128])
  assert.equal(samples.expanded, 1)
  assert.equal(samples.shrunk, 1)
  assert.ok(samples.large[3] >= 254)
  assert.equal(samples.single[3], 128)
  assert.equal(samples.error, 0)
  return samples
}
