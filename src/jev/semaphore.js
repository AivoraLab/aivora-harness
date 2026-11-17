/** Giới hạn số request đồng thời tới System One; hàng đợi FIFO, không cắt ngang. */

export function createSemaphore(max = 4) {
  let inFlight = 0
  const waiting = []

  function release() {
    inFlight -= 1
    const next = waiting.shift()
    if (next) next()
  }

  function acquire() {
    if (inFlight < max) {
      inFlight += 1
      return Promise.resolve(release)
    }
    return new Promise((resolve) => {
      waiting.push(() => {
        inFlight += 1
        resolve(release)
      })
    })
  }

  async function run(task) {
    const releaseOnce = await acquire()
    try {
      return await task()
    } finally {
      releaseOnce()
    }
  }

  return {
    run,
    acquire,
    get inFlight() {
      return inFlight
    },
    get pending() {
      return waiting.length
    },
    max,
  }
}
