import type { AdvancedWorldOptions3D } from './advanced'
import type { FollowCamera3D, FollowCameraOptions3D } from './followCamera'
import type { Walker3D, WalkerOptions3D } from './walk'
import { advancedSpace } from './advanced'
import { createFollowCamera } from './followCamera'
import { sweepSpace, walker } from './walk'

/** 角色用世界的固定步时钟，在刚体解算结束后沿地面支点移动，最后更新第三人称镜头。 */
export function createCharacterWorld3D(options: AdvancedWorldOptions3D = {}) {
  const actors = new Map<Walker3D, ReturnType<typeof walker>>()
  const cameras = new Map<FollowCamera3D, Walker3D>()
  const step = options.step ?? 1 / 120
  const gravity = Math.max(0, -(options.gravity?.[1] ?? -9.81))
  const { world, live, ensure } = advancedSpace(options, {
    finish() {
      for (const r of actors.values()) {
        r.advance(step)
      }
      for (const camera of cameras.keys()) {
        camera.update(step)
      }
    },
    detach(b) {
      for (const r of actors.values()) {
        r.detach(b)
      }
    },
    reset() {
      for (const r of actors.values()) {
        r.reset()
      }
      for (const camera of cameras.keys()) {
        camera.reset()
      }
    },
    clear() {
      for (const r of actors.values()) {
        r.remove()
      }
      actors.clear()
      cameras.clear()
    },
  })
  return Object.assign(world, {
    addCharacter(spec: WalkerOptions3D) {
      ensure()
      const r = walker(live, spec, gravity)
      actors.set(r.actor, r)
      return r.actor
    },
    removeCharacter(actor: Walker3D) {
      const r = actors.get(actor)
      if (!r) {
        return false
      }
      r.remove()
      actors.delete(actor)
      for (const [cam, target] of cameras) {
        if (target === actor) {
          cameras.delete(cam)
        }
      }
      return true
    },
    createCamera(actor: Walker3D, spec?: FollowCameraOptions3D) {
      ensure()
      if (!actors.has(actor)) {
        throw new Error('Unknown camera target')
      }
      const camera = createFollowCamera(actor.position, (body, v) => sweepSpace(live, body, v), spec)
      cameras.set(camera, actor)
      return camera
    },
    removeCamera(camera: FollowCamera3D) {
      return cameras.delete(camera)
    },
  })
}
