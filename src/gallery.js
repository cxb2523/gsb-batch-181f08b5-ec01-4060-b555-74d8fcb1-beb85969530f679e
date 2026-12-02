import * as T from 'three'

const turn = Math.PI * 2

function roundedOutline(path, width, height, radius) {
  const x = width / 2, y = height / 2
  path.moveTo(-x + radius, -y)
  path.lineTo(x - radius, -y)
  path.quadraticCurveTo(x, -y, x, -y + radius)
  path.lineTo(x, y - radius)
  path.quadraticCurveTo(x, y, x - radius, y)
  path.lineTo(-x + radius, y)
  path.quadraticCurveTo(-x, y, -x, y - radius)
  path.lineTo(-x, -y + radius)
  path.quadraticCurveTo(-x, -y, -x + radius, -y)
  return path
}

function metalRing(width, height, opening, depth, bevel, z) {
  const shape = roundedOutline(new T.Shape(), width, height, .044)
  shape.holes.push(roundedOutline(new T.Path(), opening, opening, .024))
  const ring = new T.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelSegments: 2,
    bevelSize: bevel, bevelThickness: bevel, curveSegments: 4,
  })
  ring.translate(0, 0, z)
  return ring
}

// 专供相框使用的反射环境：暖主光 + 冷补光 + 细长灯条，金属边缘才会有锐利高光
function frameEnvironment(renderer) {
  const pmrem = new T.PMREMGenerator(renderer)
  const studio = new T.Scene()
  studio.background = new T.Color('#0a111c')
  const panel = (width, height, position, color, power) => {
    const mesh = new T.Mesh(
      new T.PlaneGeometry(width, height),
      new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(power), side: T.DoubleSide })
    )
    mesh.position.set(...position)
    mesh.lookAt(0, 0, 0)
    studio.add(mesh)
  }
  panel(7.2, 3.4, [-4.6, 2.7, 5.4], '#fff2d8', 5.4)
  panel(4.4, 5.6, [5.1, .9, 4.4], '#cfe2ff', 2.1)
  panel(.62, 7.4, [-1.1, 3.4, -4.9], '#ffffff', 9)
  panel(.34, 6.2, [3.6, -1.4, -3.8], '#ffe4b4', 6.5)
  panel(6.4, 1.1, [0, -3.9, 2.7], '#ffd6a1', 2.8)
  const envTarget = pmrem.fromScene(studio, .015)
  const texture = envTarget.texture
  studio.traverse(object => {
    object.geometry?.dispose()
    object.material?.dispose()
  })
  pmrem.dispose()
  // 同时保留 PMREM 渲染目标本身，销毁时才能释放帧缓冲，而不只是释放贴图
  return { texture, target: envTarget }
}

// 细密横向拉丝，让平面反射带一点真实金属的粗糙感
function brushedMetal() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const context = canvas.getContext('2d')
  context.fillStyle = '#8f8f8f'
  context.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 12000; i++) {
    const value = 95 + Math.floor(Math.random() * 110)
    context.fillStyle = `rgba(${value},${value},${value},.22)`
    context.fillRect(0, Math.random() * 512, 512, 1)
  }
  const texture = new T.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.repeat.set(2, 2)
  return texture
}

function metalFrame(envMap, brushed) {
  const rail = metalRing(1.34, 1.34, 1.182, .102, .025, -.052)
  const lip = metalRing(1.208, 1.208, 1.154, .020, .008, .054)
  const plate = new T.BoxGeometry(1.196, 1.196, .087)
  const artPlane = new T.PlaneGeometry(1.159, 1.159)
  const gold = new T.MeshPhysicalMaterial({
    color: '#e7bd82', metalness: 1, roughness: .33, roughnessMap: brushed,
    envMap, envMapIntensity: 3.1, clearcoat: .65, clearcoatRoughness: .07,
  })
  const polished = new T.MeshPhysicalMaterial({
    color: '#fff0c8', metalness: 1, roughness: .055, envMap, envMapIntensity: 4,
  })
  const backing = new T.MeshStandardMaterial({
    color: '#292e34', metalness: .92, roughness: .3, envMap, envMapIntensity: 1.7,
  })
  const sealPoints = []
  for(let arm = 0; arm < 6; arm++) {
    const angle = arm * turn / 6 + Math.PI / 2
    const x = Math.cos(angle), y = Math.sin(angle)
    sealPoints.push(0, 0, -.046, x * .135, y * .135, -.046)
    sealPoints.push(x * .086, y * .086, -.046, x * .114 - y * .036, y * .114 + x * .036, -.046)
    sealPoints.push(x * .086, y * .086, -.046, x * .114 + y * .036, y * .114 - x * .036, -.046)
  }
  const seal = new T.BufferGeometry()
  seal.setAttribute('position', new T.Float32BufferAttribute(sealPoints, 3))
  const engraving = new T.LineBasicMaterial({ color: '#ad9471', transparent: true, opacity: .75 })

  return {
    make() {
      const pivot = new T.Group()
      const box = new T.Mesh(plate, backing)
      const art = new T.Mesh(artPlane, new T.MeshBasicMaterial({ color: '#b5ac95', toneMapped: false, fog: false }))
      art.position.z = .053
      pivot.add(new T.Mesh(rail, gold), new T.Mesh(lip, polished), box, new T.LineSegments(seal, engraving), art)
      return { pivot, box, art }
    },
    dispose() {
      // envMap（相框反射环境）由 makeGallery 持有并随其 PMREM 目标一起释放
      for (const resource of [rail, lip, plate, artPlane, seal, gold, polished, backing, engraving, brushed]) resource.dispose()
    },
  }
}

export function makeGallery(reduce, renderer) {
  const root = new T.Group()
  const cards = new Map()
  const ray = new T.Raycaster()
  const pointer = new T.Vector2(), anchor = new T.Vector2()
  const releasePoint = new T.Vector2()
  const desired = new T.Vector3(), preview = new T.Vector3()
  const facing = new T.Quaternion(), desiredRotation = new T.Quaternion(), pitch = new T.Quaternion()
  const up = new T.Vector3(0, 1, 0)
  const env = frameEnvironment(renderer)
  const envMap = env.texture
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy()
  const frameModel = metalFrame(envMap, brushedMetal())
  const loader = new T.TextureLoader()
  const results = []
  let hitTargets = [], hovered = null, grabbed = null, tapped = null, selected = null
  let grabbedByHand = false, releasedPhoto = null, pinchLostAt = null
  let lastHitAt = 0
  let holdClock = 0
  let nextPosition = 0
  // 输入源中断（手丢失 / 摄像头关闭 / 指针取消后的手部回退）保护：
  // interruptedId 是被中断的那张照片，interruptAnchor 是中断瞬间回退指针的 NDC 位置
  let interruptedId = null
  const interruptAnchor = new T.Vector2()
  let interruptAt = 0
  const INTERRUPT_MOVE_SQ = .16 * .16
  const INTERRUPT_WINDOW = .8
  let galleryDisposed = false

  function update(items) {
    const current = new Set(items.map(item => item.id))
    for (const [id, card] of cards) {
      if (current.has(id)) continue
      // 先标记死亡：任何晚到的加载回调都不得再把贴图贴回这个相框
      card.dead = true
      root.remove(card.group)
      card.art.material.map?.dispose()
      card.art.material.map = null
      card.art.material.dispose()
      cards.delete(id)
    }
    for (const item of items) {
      if (cards.has(item.id)) continue
      const index = nextPosition++
      const angle = index * 2.399963 + .53
      const radius = 8 + Math.floor(index / 8) % 3 * .47
      const home = new T.Vector3(Math.sin(angle) * radius, -3.67 + (index * 7 % 9) * .60, Math.cos(angle) * radius)
      const group = new T.Group()
      group.position.copy(home)
      group.scale.setScalar(.87)
      const frame = frameModel.make()
      frame.box.userData.id = item.id
      group.add(frame.pivot)
      root.add(group)
      const card = {...frame, group, home, index, angle, id: item.id, flipTime: 1, dead: false}
      cards.set(item.id, card)
      loader.load(item.url, texture => {
        // 三重校验：相册已销毁、卡片已被移除/替换、map 中已不是这张卡片，
        // 都说明这个异步回调晚于移除到达 —— 丢弃并释放晚到的贴图
        if (galleryDisposed || card.dead || cards.get(item.id) !== card) {
          texture.dispose()
          return
        }
        texture.colorSpace = T.SRGBColorSpace
        texture.anisotropy = maxAnisotropy
        const ratio = texture.image.width / texture.image.height
        if (ratio > 1) {
          texture.repeat.x = 1 / ratio
          texture.offset.x = (1 - texture.repeat.x) / 2
        } else if (ratio > 0) {
          texture.repeat.y = ratio
          texture.offset.y = (1 - ratio) / 2
        }
        card.art.material.color.set('#ffffff')
        card.art.material.map = texture
        card.art.material.needsUpdate = true
      }, undefined, () => {})
    }
    hitTargets = [...cards.values()].map(card => card.box)
    if (!cards.has(tapped)) tapped = null
    if (!cards.has(hovered)) hovered = null
    if (!cards.has(grabbed)) grabbed = null
    if (!cards.has(releasedPhoto)) releasedPhoto = null
    if (!cards.has(selected)) selected = null
    if (interruptedId && !cards.has(interruptedId)) interruptedId = null
  }

  function hitTest(camera, x, y) {
    root.updateWorldMatrix(true, true)
    ray.setFromCamera(pointer.set(x, y), camera)
    results.length = 0
    ray.intersectObjects(hitTargets, false, results)
    return results[0]?.object.userData.id ?? null
  }

  function tap(camera, x, y) {
    const hit = hitTest(camera, x, y)
    tapped = hit && hit !== tapped ? hit : null
    return Boolean(hit)
  }

  function frame(camera, input, time, dt, orbitAngle) {
    // time 在“减少动效”模式下不推进，抓取宽限单独计时
    holdClock += dt
    const isHand = input.hand === true

    // 输入源中断优先处理：手部抓取中若控制源从手势描述符回退为指针
    // （手离开画面后追踪器回到 idle、摄像头关闭/报错、手势控制器卸载、
    // 或场景的手势新鲜度看门狗判定结果停更），立即结束抓取。这里不走
    // “正常松手”的 releasedPhoto 冷却，也不启动 pinchLostAt 宽限，
    // 避免中断后宽限逻辑把照片继续钉在抓取预览位。
    // 注意：握拳(fist)时 input.active 为 false 但 input.hand 仍在，
    // 那属于在线手势切换，仍走下面的正常松手/宽限语义。
    if (grabbed && grabbedByHand && !isHand) {
      const interrupted = grabbed
      grabbed = null
      grabbedByHand = false
      pinchLostAt = null
      releasedPhoto = null
      hovered = null
      if (interrupted) {
        interruptedId = interrupted
        interruptAnchor.set(input.x ?? 0, input.y ?? 0)
        interruptAt = holdClock
      }
    } else if (grabbed && grabbedByHand) {
      if (input.pinch) pinchLostAt = null
      else if (pinchLostAt === null) pinchLostAt = holdClock
    }
    // 手势识别偶尔会漏掉一帧捏合，短暂宽限内仍视为抓着照片；
    // 该宽限只在手部输入源仍在线时有效（中断分支已先行清理）
    const pinchGrace = grabbed && grabbedByHand && pinchLostAt !== null && holdClock - pinchLostAt < .1
    const holding = grabbed
      ? (grabbedByHand
        ? isHand && (input.pinch || pinchGrace)
        : !isHand && input.pinch)
      : false
    if (grabbed && !holding) {
      if (grabbedByHand) {
        // 正常松手（捏合张开超过宽限）：记录冷却锚点，防止光标抖动立刻重新抓回
        releasedPhoto = grabbed
        releasePoint.set(input.x, input.y)
        hovered = null
      }
      grabbed = null
      grabbedByHand = false
      pinchLostAt = null
    }
    const target = !grabbed && input.active ? hitTest(camera, input.x, input.y) : null
    if (isHand && releasedPhoto && (input.pinch || (input.active && target !== releasedPhoto && releasePoint.distanceToSquared(pointer) > .14**2))) {
      releasedPhoto = null
    }
    // 中断回落保护：被中断的照片在回退指针明显移动、再次捏合或保护窗结束前，
    // 不允许被旧坐标立刻重新命中——此时照片还停在抓取预览位，重新悬停会把它
    // 永久钉在那里。指针真正移动后即恢复正常悬停语义。
    if (interruptedId) {
      const moved = input.active && interruptAnchor.distanceToSquared(pointer) > INTERRUPT_MOVE_SQ
      if (input.pinch || moved || holdClock - interruptAt > INTERRUPT_WINDOW) interruptedId = null
    }
    const canHover = input.active && !grabbed && !(isHand && releasedPhoto)
    let hit = canHover ? target : null
    if (hit && hit === interruptedId) hit = null
    if (!canHover) {
      hovered = null
    } else if (hit) {
      if (hit !== hovered) {
        hovered = hit
        anchor.copy(pointer)
      }
      lastHitAt = holdClock
    } else if (hovered) {
      // 手部光标有细微抖动，短暂丢失命中时保持悬停，避免照片刚碰到就回缩
      const nearAnchor = anchor.distanceTo(pointer) < .2
      if (!nearAnchor || holdClock - lastHitAt > .18) hovered = null
    }
    if (input.pinch && hovered && !grabbed) {
      grabbed = hovered
      grabbedByHand = Boolean(isHand)
      pinchLostAt = null
      interruptedId = null
    }
    const selection = tapped || grabbed || hovered
    if (selection && selection !== selected && !reduce) cards.get(selection).flipTime = 0
    selected = selection

    root.getWorldQuaternion(facing).invert().multiply(camera.quaternion)
    if (selected) {
      preview.set(.10, -.14, -5.4).applyQuaternion(camera.quaternion).add(camera.position)
      root.worldToLocal(preview)
    }

    const movement = 1 - Math.exp(-dt * 5.6)
    const alignment = 1 - Math.exp(-dt * 9)
    for (const card of cards.values()) {
      const active = card.id === selected
      desired.copy(card.home)
      if (!reduce) desired.y += Math.sin(time * .92 + card.index * 1.3) * .16
      if (active) desired.copy(preview)
      const tilt = active ? 0 : Math.sin(orbitAngle + card.angle) * .36
      desiredRotation.copy(facing).multiply(pitch.setFromAxisAngle(up, tilt))
      card.group.position.lerp(desired, movement)
      card.group.quaternion.slerp(desiredRotation, alignment)
      card.group.scale.setScalar(T.MathUtils.damp(card.group.scale.x, active ? 1.3 : .87, 5.6, dt))

      if (card.flipTime < 1) {
        card.flipTime = Math.min(1, card.flipTime + dt / .76)
        const eased = T.MathUtils.smoothstep(card.flipTime, 0, 1)
        card.pivot.rotation.y = eased < 1 ? eased * turn : 0
      }
    }
    return Boolean(selected)
  }

  return {
    root, update, frame, tap,
    dispose() {
      if (galleryDisposed) return
      galleryDisposed = true
      interruptedId = null
      releasedPhoto = null
      grabbed = null
      hovered = null
      tapped = null
      selected = null
      update([])
      frameModel.dispose()
      env.target.dispose()
      envMap.dispose()
    },
  }
}
