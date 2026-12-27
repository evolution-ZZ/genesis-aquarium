import assert from 'node:assert/strict'
import test from 'node:test'
import { Camera } from '../src/render/tank.ts'
import { WIDTH, HEIGHT } from '../src/sim/index.ts'

for (const [width, height] of [[1920, 1080], [390, 844]]) {
  test(`${width} × ${height} 下的点击、缩放和拖动可反算到同一世界坐标`, () => {
    const c = new Camera()
    c.width = width
    c.height = height
    const creature = { x: WIDTH * .22, y: HEIGHT * .84 }
    const p = c.project(creature)
    assert.ok(p.x >= 0 && p.x < width && p.y >= 0 && p.y < height)
    c.magnify(2, p.x, p.y)
    const q = c.project(creature)
    assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-8)
    c.setOffset(50, 77)
    const restored = c.unproject(c.project(creature))
    assert.ok(Math.hypot(restored.x - creature.x, restored.y - creature.y) < 1e-8)
    c.magnify(20)
    assert.equal(c.zoom, 4)
    c.magnify(0)
    assert.equal(c.zoom, 1)
    assert.deepEqual(c.project(creature), p)
  })
}
