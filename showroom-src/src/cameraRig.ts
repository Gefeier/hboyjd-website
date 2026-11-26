import * as THREE from 'three'
import { PROTOTYPE_CONFIG } from './config'

export type CameraMode = 'auto' | 'mouse' | 'touch' | 'waiting' | 'configurator'

export interface CameraShot {
  screen: number
  name: string
  pos: [number, number, number]
  target: [number, number, number]
  fov: number
  shift?: [number, number]
  free_orbit?: boolean
}

export interface CameraShotsFile {
  version: string
  shots: CameraShot[]
}

interface CameraRigOptions {
  surface: HTMLElement
  camera: THREE.PerspectiveCamera
  shotsFile: CameraShotsFile
  onModeChange: (mode: CameraMode) => void
}

interface TouchState {
  id: number
  startX: number
  startY: number
  dragging: boolean
}

interface ConfiguratorDrag extends TouchState {
  pointerType: string
  theta: number
  height: number
}

interface CameraTransition {
  entering: boolean
  startedAt: number
  fromPosition: THREE.Vector3
  fromTarget: THREE.Vector3
  fromFov: number
}

const config = PROTOTYPE_CONFIG.camera
const smoothstep = (value: number) => value * value * (3 - 2 * value)
const radians = THREE.MathUtils.degToRad

export function parseCameraShots(value: unknown): CameraShotsFile {
  if (!value || typeof value !== 'object') throw new Error('camera-shots.json 不是有效对象')
  const file = value as CameraShotsFile
  if (!file.version || !Array.isArray(file.shots) || file.shots.length !== 8) throw new Error('camera-shots.json 需要 8 个镜头')
  file.shots.forEach((shot, index) => {
    if (shot.screen !== index || shot.pos.length !== 3 || shot.target.length !== 3 || !Number.isFinite(shot.fov)) {
      throw new Error(`第 ${index + 1} 屏镜头参数无效`)
    }
    if (![...shot.pos, ...shot.target, shot.fov].every(Number.isFinite)) throw new Error(`第 ${index + 1} 屏镜头含非数值`)
    if (shot.pos[1] < 1.3 || shot.target[1] > shot.pos[1]) throw new Error(`第 ${index + 1} 屏镜头突破安全高度`)
  })
  return file
}

export class CameraRig {
  private readonly surface: HTMLElement
  private readonly camera: THREE.PerspectiveCamera
  private readonly shotsFile: CameraShotsFile
  private readonly onModeChange: (mode: CameraMode) => void
  private readonly events = new AbortController()
  private readonly curve: THREE.CatmullRomCurve3
  private scrollPosition = 0
  private referenceShot: CameraShot | null = null
  private mode: CameraMode = 'auto'
  private resumeAt = Number.POSITIVE_INFINITY
  private touch: TouchState | null = null
  private pointerX = 0
  private pointerY = 0
  private parallaxTheta = 0
  private parallaxHeight = 0
  private waitingParallaxTheta = 0
  private waitingParallaxHeight = 0
  private driftWeight = 0
  private driftTheta = 0
  private currentTheta = 0
  private currentHeight = 2
  private currentShotIndex = 0
  private currentTarget = new THREE.Vector3()
  private freeOrbit = false
  private freeInitialized = false
  private freeTheta = 0
  private freeHeight = 2
  private freeDesiredTheta = 0
  private freeDesiredHeight = 2
  private freeAnchorTheta = 0
  private freeAnchorHeight = 2
  private configuratorActive = false
  private configuratorTransition: CameraTransition | null = null
  private configuratorDrag: ConfiguratorDrag | null = null
  private configuratorTheta = 0
  private configuratorHeight = 1.8
  private configuratorDesiredTheta = 0
  private configuratorDesiredHeight = 1.8

  constructor({ surface, camera, shotsFile, onModeChange }: CameraRigOptions) {
    this.surface = surface
    this.camera = camera
    this.shotsFile = shotsFile
    this.onModeChange = onModeChange
    this.curve = new THREE.CatmullRomCurve3(shotsFile.shots.map(shot => new THREE.Vector3(...shot.pos)), false, 'catmullrom', 0.5)
    this.attachEvents()
    this.update(0, performance.now())
  }

  setScreenPosition(position: number) {
    this.scrollPosition = THREE.MathUtils.clamp(position, 0, 7)
    this.referenceShot = null
    this.camera.clearViewOffset()
    const active = this.scrollPosition >= 6.995
    if (active !== this.configuratorActive) this.setConfiguratorActive(active)
  }

  private setConfiguratorActive(active: boolean) {
    this.configuratorActive = active
    this.configuratorTransition = {
      entering: active,
      startedAt: performance.now(),
      fromPosition: this.camera.position.clone(),
      fromTarget: this.currentTarget.clone(),
      fromFov: this.camera.fov,
    }
    this.configuratorDrag = null
    this.touch = null
    this.resumeAt = Number.POSITIVE_INFINITY
    this.parallaxTheta = this.parallaxHeight = 0
    this.driftWeight = 0
    const shot = this.shotsFile.shots[7]
    const theta = Math.atan2(shot.pos[0] - shot.target[0], shot.pos[2] - shot.target[2])
    this.configuratorTheta = this.configuratorDesiredTheta = theta
    this.configuratorHeight = this.configuratorDesiredHeight = shot.pos[1]
    this.freeOrbit = active
    this.freeInitialized = false
    this.setMode(active ? 'configurator' : 'auto')
    if (!active) this.camera.clearViewOffset()
  }

  setReferenceShot(shot: CameraShot) {
    this.configuratorActive = false
    this.configuratorTransition = null
    this.configuratorDrag = null
    this.referenceShot = shot
    this.parallaxTheta = 0
    this.parallaxHeight = 0
    this.driftWeight = 0
    if (shot.shift) this.camera.setViewOffset(this.surface.clientWidth, this.surface.clientHeight, -shot.shift[0] * this.surface.clientWidth, shot.shift[1] * this.surface.clientHeight, this.surface.clientWidth, this.surface.clientHeight)
    else this.camera.clearViewOffset()
  }

  private setMode(mode: CameraMode) {
    if (this.mode === mode) return
    this.mode = mode
    if (mode === 'mouse' || mode === 'touch') {
      this.freeAnchorTheta = this.freeTheta
      this.freeAnchorHeight = this.freeHeight
    }
    this.surface.dataset.cameraMode = mode
    this.onModeChange(mode)
  }

  private scheduleResume() {
    this.waitingParallaxTheta = this.parallaxTheta
    this.waitingParallaxHeight = this.parallaxHeight
    this.freeDesiredTheta = this.freeTheta
    this.freeDesiredHeight = this.freeHeight
    this.resumeAt = performance.now() + config.resumeDelayMs
    this.setMode('waiting')
  }

  private updateMousePosition(event: PointerEvent) {
    const rect = this.surface.getBoundingClientRect()
    this.pointerX = THREE.MathUtils.clamp((event.clientX - rect.left) / Math.max(1, rect.width) * 2 - 1, -1, 1)
    this.pointerY = THREE.MathUtils.clamp((event.clientY - rect.top) / Math.max(1, rect.height) * 2 - 1, -1, 1)
  }

  private readonly onPointerEnter = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || this.configuratorActive) return
    this.updateMousePosition(event)
    this.resumeAt = Number.POSITIVE_INFINITY
    this.setMode('mouse')
  }

  private readonly onPointerMove = (event: PointerEvent) => {
    if (this.configuratorActive) {
      const drag = this.configuratorDrag
      if (!drag || event.pointerId !== drag.id) return
      const dx = event.clientX - drag.startX
      const dy = event.clientY - drag.startY
      if (!drag.dragging) {
        if (Math.hypot(dx, dy) < 7) return
        if (Math.abs(dx) <= Math.abs(dy) * 1.08) return
        drag.dragging = true
      }
      event.preventDefault()
      const rect = this.surface.getBoundingClientRect()
      this.configuratorDesiredTheta = drag.theta - dx / Math.max(1, rect.width) * Math.PI * 2 * config.configuratorTurnsPerWidth
      this.configuratorDesiredHeight = THREE.MathUtils.clamp(drag.height + dy / Math.max(1, rect.height) * 0.8, config.minHeight, config.maxHeight)
      this.setMode(event.pointerType === 'touch' ? 'touch' : 'mouse')
      return
    }
    if (event.pointerType === 'mouse') {
      this.updateMousePosition(event)
      return
    }
    if (event.pointerType !== 'touch' || !this.touch || event.pointerId !== this.touch.id) return
    const dx = event.clientX - this.touch.startX
    const dy = event.clientY - this.touch.startY
    if (!this.touch.dragging) {
      if (Math.hypot(dx, dy) < 7) return
      if (Math.abs(dx) <= Math.abs(dy) * 1.08) return
      this.touch.dragging = true
      this.resumeAt = Number.POSITIVE_INFINITY
      this.setMode('touch')
    }
    event.preventDefault()
    const rect = this.surface.getBoundingClientRect()
    this.pointerX = THREE.MathUtils.clamp(dx / Math.max(1, rect.width * 0.45), -1, 1)
    this.pointerY = 0
  }

  private readonly onPointerLeave = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || this.configuratorActive) return
    this.scheduleResume()
  }

  private readonly onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === 'touch' && !event.isPrimary) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (this.configuratorActive) {
      this.configuratorTransition = null
      this.configuratorDrag = {
        id: event.pointerId,
        pointerType: event.pointerType,
        startX: event.clientX,
        startY: event.clientY,
        dragging: event.pointerType === 'mouse',
        theta: this.configuratorDesiredTheta,
        height: this.configuratorDesiredHeight,
      }
      this.surface.setPointerCapture(event.pointerId)
      if (event.pointerType === 'mouse') this.setMode('mouse')
      return
    }
    if (event.pointerType !== 'touch') return
    this.touch = { id: event.pointerId, startX: event.clientX, startY: event.clientY, dragging: false }
    this.surface.setPointerCapture(event.pointerId)
  }

  private readonly onPointerEnd = (event: PointerEvent) => {
    if (this.configuratorDrag && event.pointerId === this.configuratorDrag.id) {
      this.configuratorDrag = null
      if (this.surface.hasPointerCapture(event.pointerId)) this.surface.releasePointerCapture(event.pointerId)
      this.setMode('configurator')
      return
    }
    if (event.pointerType !== 'touch' || !this.touch || event.pointerId !== this.touch.id) return
    const wasDragging = this.touch.dragging
    this.touch = null
    if (this.surface.hasPointerCapture(event.pointerId)) this.surface.releasePointerCapture(event.pointerId)
    if (wasDragging) this.scheduleResume()
  }

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    if (this.configuratorActive) {
      if (event.key === 'ArrowLeft') this.configuratorDesiredTheta -= 0.15
      if (event.key === 'ArrowRight') this.configuratorDesiredTheta += 0.15
      if (event.key === 'ArrowUp') this.configuratorDesiredHeight = Math.min(config.maxHeight, this.configuratorDesiredHeight + 0.08)
      if (event.key === 'ArrowDown') this.configuratorDesiredHeight = Math.max(config.minHeight, this.configuratorDesiredHeight - 0.08)
      this.setMode('configurator')
      return
    }
    if (event.key === 'ArrowLeft') this.pointerX = Math.max(-1, this.pointerX - 0.15)
    if (event.key === 'ArrowRight') this.pointerX = Math.min(1, this.pointerX + 0.15)
    if (event.key === 'ArrowUp') this.pointerY = Math.max(-1, this.pointerY - 0.15)
    if (event.key === 'ArrowDown') this.pointerY = Math.min(1, this.pointerY + 0.15)
    this.setMode('mouse')
    this.scheduleResume()
  }

  private attachEvents() {
    const signal = this.events.signal
    this.surface.addEventListener('pointerenter', this.onPointerEnter, { signal })
    this.surface.addEventListener('pointermove', this.onPointerMove, { signal })
    this.surface.addEventListener('pointerleave', this.onPointerLeave, { signal })
    this.surface.addEventListener('pointerdown', this.onPointerDown, { signal })
    this.surface.addEventListener('pointerup', this.onPointerEnd, { signal })
    this.surface.addEventListener('pointercancel', this.onPointerEnd, { signal })
    this.surface.addEventListener('keydown', this.onKeyDown, { signal })
  }

  private sampleScroll() {
    if (this.referenceShot) {
      return {
        index: this.referenceShot.screen,
        position: new THREE.Vector3(...this.referenceShot.pos),
        target: new THREE.Vector3(...this.referenceShot.target),
        fov: this.referenceShot.fov,
        transitioning: false,
      }
    }
    const index = Math.min(7, Math.floor(this.scrollPosition))
    const next = Math.min(7, index + 1)
    const local = this.scrollPosition - index
    const linear = THREE.MathUtils.clamp(local / 0.55, 0, 1)
    const eased = smoothstep(linear)
    const from = this.shotsFile.shots[index]
    const to = this.shotsFile.shots[next]
    const position = this.curve.getPoint((index + eased) / 7)
    const target = new THREE.Vector3(...from.target).lerp(new THREE.Vector3(...to.target), eased)
    const fov = THREE.MathUtils.lerp(from.fov, to.fov, eased)
    const arrived = linear >= 0.999999
    return { index: arrived ? next : index, position, target, fov, transitioning: index !== next && local > 0 && !arrived }
  }

  private updateFreeOrbit(baseTheta: number, baseHeight: number, horizontalRadius: number, delta: number, maxYaw: number, maxHeight: number) {
    if (!this.freeInitialized) {
      this.freeInitialized = true
      this.freeTheta = this.freeDesiredTheta = this.freeAnchorTheta = baseTheta
      this.freeHeight = this.freeDesiredHeight = this.freeAnchorHeight = baseHeight
    }
    if (this.mode === 'auto') {
      this.freeTheta += radians(config.autoOrbitDegreesPerSecond) * delta
      this.freeDesiredTheta = this.freeTheta
      this.freeDesiredHeight = baseHeight
    } else if (this.mode !== 'waiting') {
      this.freeDesiredTheta = this.freeAnchorTheta + this.pointerX * maxYaw
      this.freeDesiredHeight = this.freeAnchorHeight - this.pointerY * maxHeight
      this.freeTheta = THREE.MathUtils.damp(this.freeTheta, this.freeDesiredTheta, config.dampingPerSecond, delta)
      this.freeHeight = THREE.MathUtils.damp(this.freeHeight, this.freeDesiredHeight, config.dampingPerSecond, delta)
    }
    this.currentTheta = this.freeTheta
    this.currentHeight = this.freeHeight
    this.parallaxTheta = 0
    this.parallaxHeight = 0
    this.camera.position.set(
      this.currentTarget.x + Math.sin(this.currentTheta) * horizontalRadius,
      this.currentHeight,
      this.currentTarget.z + Math.cos(this.currentTheta) * horizontalRadius,
    )
  }

  private updateConfigurator(delta: number, now: number) {
    const shot = this.shotsFile.shots[7]
    const sample = this.sampleScroll()
    const portrait = this.surface.clientWidth < 700 && this.surface.clientHeight > this.surface.clientWidth
    const shotTarget = new THREE.Vector3(...shot.target)
    const transition = this.configuratorTransition
    let nextFov = (this.configuratorActive ? shot.fov : sample.fov) + (portrait ? 10 : 0)
    let compositionWeight = this.configuratorActive ? 1 : 0
    this.driftTheta = 0
    this.parallaxTheta = this.parallaxHeight = 0

    if (this.configuratorActive) {
      this.currentShotIndex = 7
      this.freeOrbit = true
      this.configuratorTheta = THREE.MathUtils.damp(this.configuratorTheta, this.configuratorDesiredTheta, config.dampingPerSecond, delta)
      this.configuratorHeight = THREE.MathUtils.damp(this.configuratorHeight, this.configuratorDesiredHeight, config.dampingPerSecond, delta)
      const radius = Math.hypot(shot.pos[0] - shot.target[0], shot.pos[2] - shot.target[2])
      const orbitPosition = new THREE.Vector3(
        shotTarget.x + Math.sin(this.configuratorTheta) * radius,
        this.configuratorHeight,
        shotTarget.z + Math.cos(this.configuratorTheta) * radius,
      )
      if (transition?.entering) {
        const linear = THREE.MathUtils.clamp((now - transition.startedAt) / config.configuratorTransitionMs, 0, 1)
        const eased = smoothstep(linear)
        compositionWeight = eased
        this.camera.position.copy(transition.fromPosition).lerp(orbitPosition, eased)
        this.currentTarget.copy(transition.fromTarget).lerp(shotTarget, eased)
        nextFov = THREE.MathUtils.lerp(transition.fromFov, shot.fov + (portrait ? 10 : 0), eased)
        this.currentHeight = this.camera.position.y
        this.currentTheta = Math.atan2(this.camera.position.x - this.currentTarget.x, this.camera.position.z - this.currentTarget.z)
        if (linear >= 1) this.configuratorTransition = null
      } else {
        this.camera.position.copy(orbitPosition)
        this.currentTarget.copy(shotTarget)
        this.currentHeight = this.configuratorHeight
        this.currentTheta = this.configuratorTheta
      }
    } else if (transition) {
      const linear = THREE.MathUtils.clamp((now - transition.startedAt) / config.configuratorTransitionMs, 0, 1)
      const eased = smoothstep(linear)
      compositionWeight = 1 - eased
      this.currentShotIndex = sample.index
      this.freeOrbit = false
      this.camera.position.copy(transition.fromPosition).lerp(sample.position, eased)
      this.currentTarget.copy(transition.fromTarget).lerp(sample.target, eased)
      nextFov = THREE.MathUtils.lerp(transition.fromFov, sample.fov + (portrait ? 10 : 0), eased)
      this.currentHeight = this.camera.position.y
      this.currentTheta = Math.atan2(this.camera.position.x - this.currentTarget.x, this.camera.position.z - this.currentTarget.z)
      if (linear >= 1) {
        this.configuratorTransition = null
        this.camera.clearViewOffset()
      }
    }

    const minimumHeight = this.configuratorActive ? config.minHeight : 1.3
    this.currentHeight = Math.max(minimumHeight, this.currentTarget.y, this.currentHeight)
    this.camera.position.y = this.currentHeight
    this.camera.lookAt(this.currentTarget)
    const shiftX = this.configuratorActive || transition?.entering ? (portrait ? 0 : (shot.shift?.[0] ?? 0)) : (shot.shift?.[0] ?? 0)
    const shiftY = shot.shift?.[1] ?? 0
    if (Math.abs(shiftX * compositionWeight) > 0.00001 || Math.abs(shiftY * compositionWeight) > 0.00001) {
      this.camera.setViewOffset(this.surface.clientWidth, this.surface.clientHeight, -shiftX * compositionWeight * this.surface.clientWidth, shiftY * compositionWeight * this.surface.clientHeight, this.surface.clientWidth, this.surface.clientHeight)
    } else {
      this.camera.clearViewOffset()
    }
    if (Math.abs(this.camera.fov - nextFov) > 0.001) {
      this.camera.fov = nextFov
      this.camera.updateProjectionMatrix()
    }
  }

  update(delta: number, now: number) {
    if (this.configuratorActive || this.configuratorTransition) {
      this.updateConfigurator(delta, now)
      return
    }
    if (this.mode === 'waiting' && now >= this.resumeAt && !this.touch) this.setMode('auto')
    const sample = this.sampleScroll()
    this.currentShotIndex = sample.index
    this.currentTarget.copy(sample.target)
    this.freeOrbit = !this.referenceShot && this.scrollPosition >= 6.999 && this.shotsFile.shots[7].free_orbit === true
    if (!this.freeOrbit) this.freeInitialized = false

    const closeup = this.currentShotIndex >= 2 && this.currentShotIndex <= 5
    const maxYaw = this.freeOrbit ? radians(150) : radians(closeup ? 8 : 20)
    const maxHeight = this.freeOrbit ? 0.65 : closeup ? 0.15 : 0.3
    const horizontalRadius = Math.hypot(sample.position.x - sample.target.x, sample.position.z - sample.target.z)
    const baseTheta = Math.atan2(sample.position.x - sample.target.x, sample.position.z - sample.target.z)

    if (this.freeOrbit) {
      this.driftWeight = 0
      this.updateFreeOrbit(baseTheta, sample.position.y, horizontalRadius, delta, maxYaw, maxHeight)
    } else {
      const pointerActive = !this.referenceShot && (this.mode === 'mouse' || this.mode === 'touch')
      const targetParallaxTheta = pointerActive ? this.pointerX * maxYaw : this.mode === 'waiting' ? this.waitingParallaxTheta : 0
      const targetParallaxHeight = pointerActive ? -this.pointerY * maxHeight : this.mode === 'waiting' ? this.waitingParallaxHeight : 0
      this.parallaxTheta = THREE.MathUtils.damp(this.parallaxTheta, targetParallaxTheta, config.dampingPerSecond, delta)
      this.parallaxHeight = THREE.MathUtils.damp(this.parallaxHeight, targetParallaxHeight, config.dampingPerSecond, delta)
      this.driftWeight = THREE.MathUtils.damp(this.driftWeight, !this.referenceShot && !sample.transitioning && this.mode === 'auto' ? 1 : 0, config.dampingPerSecond, delta)
      this.driftTheta = Math.sin(now / 12000 * Math.PI * 2) * radians(5) * this.driftWeight
      const driftHeight = Math.cos(now / 12000 * Math.PI * 2) * 0.1 * this.driftWeight
      this.currentTheta = baseTheta + this.driftTheta + this.parallaxTheta
      this.currentHeight = sample.position.y + driftHeight + this.parallaxHeight
      this.camera.position.set(
        sample.target.x + Math.sin(this.currentTheta) * horizontalRadius,
        this.currentHeight,
        sample.target.z + Math.cos(this.currentTheta) * horizontalRadius,
      )
    }

    this.currentHeight = Math.max(1.3, this.currentTarget.y, this.currentHeight)
    this.camera.position.y = this.currentHeight
    this.camera.lookAt(this.currentTarget)
    const portrait = this.surface.clientWidth < 700 && this.surface.clientHeight > this.surface.clientWidth
    const nextFov = sample.fov + (portrait ? 10 : 0)
    if (Math.abs(this.camera.fov - nextFov) > 0.001) {
      this.camera.fov = nextFov
      this.camera.updateProjectionMatrix()
    }
  }

  getState() {
    const verticalOffset = this.currentHeight - this.currentTarget.y
    const horizontalRadius = Math.hypot(this.camera.position.x - this.currentTarget.x, this.camera.position.z - this.currentTarget.z)
    const sample = this.sampleScroll()
    return {
      mode: this.mode,
      theta: this.currentTheta,
      phi: Math.atan2(horizontalRadius, verticalOffset),
      elevationDegrees: THREE.MathUtils.radToDeg(Math.atan2(verticalOffset, horizontalRadius)),
      cameraY: this.currentHeight,
      targetY: this.currentTarget.y,
      fov: this.camera.fov,
      cameraPosition: this.camera.position.toArray(),
      shotPosition: sample.position.toArray(),
      targetPosition: this.currentTarget.toArray(),
      shotIndex: this.currentShotIndex,
      shotName: this.shotsFile.shots[this.currentShotIndex].name,
      shotsVersion: this.shotsFile.version,
      scrollPosition: this.scrollPosition,
      driftDegrees: THREE.MathUtils.radToDeg(this.driftTheta),
      parallaxDegrees: THREE.MathUtils.radToDeg(this.parallaxTheta),
      freeOrbit: this.freeOrbit,
      configuratorActive: this.configuratorActive,
      configuratorTransitioning: Boolean(this.configuratorTransition),
      configuratorTransitionMs: config.configuratorTransitionMs,
      configuratorDragging: Boolean(this.configuratorDrag?.dragging),
      resumeDelayMs: config.resumeDelayMs,
    }
  }

  dispose() {
    this.events.abort()
  }
}
