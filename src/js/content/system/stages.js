content.system.stages = (() => {
  const stages = new Map()

  let ceiling = null,
    floor = null,
    mix = 0

  function acquire(t) {
    let stage = stages.get(t)

    if (!stage || stage.destroyed) {
      stage = content.system.stages.stage.create(t)
      stages.set(t, stage)
    }

    return stage
  }

  function release(stage) {
    if (!stage) {
      return
    }

    stages.delete(stage.t)
    stage.destroy()
  }

  return {
    ceiling: () => ceiling,
    floor: () => floor,
    mix: () => mix,
    reset: function () {
      for (const stage of [...stages.values()]) {
        stage.destroy()
      }

      stages.clear()

      ceiling = null
      floor = null
      mix = 0

      return this
    },
    update: function () {
      const t = content.system.time.get(),
        time = Number.isFinite(t) ? t : 0

      const floorT = Math.floor(time),
        ceilingT = floorT + 1

      // Acquire stages for the current boundaries before releasing anything so
      // a stage promoted from one role to the other is never destroyed.
      floor = acquire(floorT)
      ceiling = acquire(ceilingT)

      for (const [key, stage] of [...stages]) {
        if (key !== floorT && key !== ceilingT) {
          release(stage)
        }
      }

      mix = engine.utility.clamp(time - floorT, 0, 1)

      ceiling.setMix(mix)
      floor.setMix(1 - mix)

      return this
    },
  }
})()

engine.loop.on('frame', ({paused}) => {
  if (paused) {
    return
  }

  content.system.stages.update()
})

engine.state.on('reset', () => content.system.stages.reset())
