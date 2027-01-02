import assert from 'node:assert/strict'
import { buildPlantMesh, createIslandEditor, islandCamera, pickIslandTerrain, readIslandProject, sampleIslandSky, terrainHeight } from '@wevu/pixijs/landscape'

const editor = createIslandEditor()
const before = editor.project.terrain
const hit = pickIslandTerrain(before, islandCamera(editor.project), 900, 600, 450, 300)
assert.ok(hit)
editor.sculpt([hit], { mode: 'raise', strength: 0.5, radius: 1.25 })
editor.climate({ weather: 'snow', hour: 22, daySeconds: 60 })
const edited = readIslandProject(editor.exportScene())
assert.ok(terrainHeight(edited.terrain, hit.x, hit.z) > hit.y + 0.1)
const next = sampleIslandSky(edited.climate, edited.water, 10)
assert.equal(next.hour, 2)
assert.equal(next.snow, 1)
assert.equal(buildPlantMesh(edited.terrain, edited.plants, 7).count, 0)
assert.ok(buildPlantMesh(edited.terrain, edited.plants, 0).count > 0)
console.log(`Island: ${edited.terrain.size}², ${edited.plants.length} plants; pick, sculpt, submerge and replay OK`)
