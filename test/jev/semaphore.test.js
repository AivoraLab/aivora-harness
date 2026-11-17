/** Test cho semaphore.js: giới hạn đồng thời, hàng đợi FIFO, nhả khi throw. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSemaphore } from '../../src/jev/semaphore.js'

const tick = () => new Promise((resolve) => setImmediate(resolve))

test('chạy ngay khi dưới giới hạn', async () => {
  const s = createSemaphore(2)
  let ran = false
  await s.run(async () => { ran = true })
  assert.equal(ran, true)
})

test('không vượt quá max dù chạy song song', async () => {
  const s = createSemaphore(2)
  let current = 0
  let peak = 0
  await Promise.all(
    Array.from({ length: 8 }, () =>
      s.run(async () => {
        current += 1
        peak = Math.max(peak, current)
        await tick()
        current -= 1
      }),
    ),
  )
  assert.equal(peak, 2, `đỉnh phải là 2, đo được ${peak}`)
  assert.equal(current, 0)
})

test('trả đúng kết quả của task', async () => {
  const s = createSemaphore(1)
  assert.equal(await s.run(async () => 42), 42)
})

test('task throw thì vẫn nhả slot cho task sau', async () => {
  const s = createSemaphore(1)
  await assert.rejects(s.run(async () => { throw new Error('boom') }), /boom/)
  // Nếu slot không được nhả, lời gọi này sẽ treo.
  const result = await s.run(async () => 'ok')
  assert.equal(result, 'ok')
})

test('hàng đợi FIFO: thứ tự vào là thứ tự chạy', async () => {
  const s = createSemaphore(1)
  const order = []
  const release = []

  const first = s.run(async () => {
    await new Promise((resolve) => release.push(resolve))
    order.push('first')
  })
  const second = s.run(async () => { order.push('second') })
  const third = s.run(async () => { order.push('third') })

  await tick()
  assert.equal(s.pending, 2, 'hai task phải đang chờ')
  release.pop()() // nhả task đầu
  await Promise.all([first, second, third])
  assert.deepEqual(order, ['first', 'second', 'third'])
})

test('đếm inFlight và pending đúng', async () => {
  const s = createSemaphore(1)
  let finish
  const running = s.run(() => new Promise((resolve) => { finish = resolve }))
  await tick()
  assert.equal(s.inFlight, 1)
  const queued = s.run(async () => {})
  await tick()
  assert.equal(s.pending, 1, 'task thứ hai phải đang chờ')
  finish()
  await Promise.all([running, queued])
  assert.equal(s.inFlight, 0)
  assert.equal(s.pending, 0)
})
