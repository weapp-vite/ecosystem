import type { Scene } from './scene'
import { describe, expect, it } from 'vitest'
import { createEntityWorld } from './ecs'
import { createSceneManager } from './scene'

function loggedScene(name: string, events: string[]): Scene {
  return {
    enter: () => events.push(`${name} enter`),
    pause: () => events.push(`${name} pause`),
    resume: () => events.push(`${name} resume`),
    update: seconds => events.push(`${name} ${seconds}`),
    exit: () => events.push(`${name} exit`),
    dispose: () => events.push(`${name} dispose`),
  }
}

describe('Scene manager', () => {
  it('updates only the top, replaces overlays without waking the game, and resumes after cleanup', () => {
    const manager = createSceneManager()
    const events: string[] = []
    const game = loggedScene('game', events)
    const settings = loggedScene('settings', events)
    manager.replace(game)
    manager.push(loggedScene('menu', events))
    manager.update(0.25)
    manager.replace(settings)
    expect(manager.current).toBe(settings)
    expect(manager.pop()).toBe(settings)
    manager.update(1)
    expect(manager.current).toBe(game)
    expect(events).toEqual([
      'game enter',
      'game pause',
      'menu enter',
      'menu 0.25',
      'menu exit',
      'menu dispose',
      'settings enter',
      'settings exit',
      'settings dispose',
      'game resume',
      'game 1',
    ])
    manager.pop()
    expect(manager.pop()).toBeUndefined()
    expect(manager.current).toBeUndefined()
  })

  it('lets a system change scenes, stops the old world, and waits until the next frame to update the new scene', () => {
    const manager = createSceneManager()
    const world = createEntityWorld<{ lives: number }>()
    const events: string[] = []
    world.addSystem(() => manager.replace(loggedScene('end', events)))
    world.addSystem(() => events.push('stale'))
    manager.push({ update: world.update, dispose: world.dispose })
    manager.update(0)
    expect(events).toEqual(['end enter'])
    manager.update(0.5)
    expect(events).toEqual(['end enter', 'end 0.5'])
  })

  it('disposes a partially entered scene and restores the paused one even if rollback also fails', () => {
    const manager = createSceneManager()
    const events: string[] = []
    const game = loggedScene('game', events)
    manager.push(game)
    const broken: Scene = {
      enter() {
        expect(manager.current).toBe(broken)
        throw new Error('load failed')
      },
      exit: () => events.push('unexpected exit'),
      dispose() {
        events.push('release')
        throw new Error('release failed')
      },
    }
    expect(() => manager.push(broken)).toThrow('load failed')
    expect(manager.current).toBe(game)
    manager.update(1)
    expect(events).toEqual(['game enter', 'game pause', 'release', 'game resume', 'game 1'])
    expect(() => manager.push(broken)).toThrow(/already/)
  })

  it('aborts replacement on failed exit, discards a broken lower layer, and preserves the first error', () => {
    const manager = createSceneManager()
    const events: string[] = []
    const game = loggedScene('game', events)
    manager.push(game)
    manager.push({
      ...loggedScene('menu', events),
      resume() {
        throw new Error('resume failed')
      },
    })
    manager.push({
      exit() {
        throw new Error('exit failed')
      },
      dispose: () => events.push('release'),
    })
    const next = loggedScene('next', events)
    expect(() => manager.replace(next)).toThrow('exit failed')
    expect(manager.current).toBe(game)
    expect(events).toEqual([
      'game enter',
      'game pause',
      'menu enter',
      'menu pause',
      'release',
      'menu exit',
      'menu dispose',
      'game resume',
    ])
    manager.replace(next)
    expect(manager.current).toBe(next)
  })

  it('rejects lifecycle re-entry and invalid updates without corrupting subsequent frames', () => {
    const manager = createSceneManager()
    const events: string[] = []
    const game = loggedScene('game', events)
    manager.push(game)
    expect(() => manager.push(game)).toThrow(/already/)
    expect(() => manager.push({ enter: () => manager.pop() })).toThrow(/re-enter/)
    expect(() => manager.update(Number.NaN)).toThrow(RangeError)
    expect(() => manager.update(-1)).toThrow(RangeError)
    manager.push({ update: manager.update })
    expect(() => manager.update(0)).toThrow(/re-enter/)
    manager.pop()
    manager.update(1)
    expect(events).toEqual(['game enter', 'game pause', 'game resume', 'game pause', 'game resume', 'game 1'])
  })

  it('drains every layer exactly once on disposal even if cleanup throws', () => {
    const manager = createSceneManager()
    const events: string[] = []
    manager.push(loggedScene('game', events))
    manager.push({
      ...loggedScene('menu', events),
      dispose() {
        events.push('menu dispose')
        throw new Error('teardown failed')
      },
    })
    expect(() => manager.dispose()).toThrow('teardown failed')
    manager.dispose()
    expect(events).toEqual(['game enter', 'game pause', 'menu enter', 'menu exit', 'menu dispose', 'game exit', 'game dispose'])
    expect(manager.current).toBeUndefined()
    expect(() => manager.push({})).toThrow(/disposed/)
    expect(() => manager.update(0)).toThrow(/disposed/)
  })
})
