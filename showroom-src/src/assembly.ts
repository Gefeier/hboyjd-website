import * as THREE from 'three'

export interface PartMotionSpec {
  offset: [number, number, number]
  assemble_screen: number
  assemble_phase?: string
}

export interface ScreenSpec {
  index: number
  content: string
  caption: string
}

export interface PartsSpec {
  version: string
  model: string
  explode: { parts: Record<string, PartMotionSpec>; lift?: number }
  screens: ScreenSpec[]
}

interface BoundPart {
  object: THREE.Object3D
  assembledPosition: THREE.Vector3
  explodedOffset: THREE.Vector3
  assembleScreen: number
  assembledMinY: number
  minY: number
  liftApplied: number
  progress: number
  phase: string
  staggerMs: number
}

export function getPartAssemblyProgress(spec: PartsSpec, name: string, screenPosition: number) {
  const motion = spec.explode.parts[name]
  const originalStart = Math.max(0, motion.assemble_screen - 1)
  const duration = Math.max(0.001, motion.assemble_screen - originalStart)
  const hasBeforeWheels = Object.values(spec.explode.parts).some(part => part.assemble_screen === motion.assemble_screen && part.assemble_phase === 'before_wheels')
  let start = originalStart
  let end = motion.assemble_screen
  let phase = 'normal'
  if (motion.assemble_phase === 'before_wheels') {
    end = originalStart + duration * 0.58
    phase = 'before_wheels'
  } else if (hasBeforeWheels && /^axle_[123]_[LR]$/.test(name)) {
    start = originalStart + duration * 0.78
    phase = 'wheels_after_hold'
  }
  const staggerMs = phase === 'before_wheels' ? 0 : (Object.keys(spec.explode.parts).indexOf(name) % 3) * 60
  const delay = duration * staggerMs / 1000
  start += delay
  const linear = THREE.MathUtils.clamp((screenPosition - start) / Math.max(0.001, end - start), 0, 1)
  return { linear, progress: linear * linear * (3 - 2 * linear), phase, staggerMs }
}

export function parsePartsSpec(value: unknown): PartsSpec {
  if (!value || typeof value !== 'object') throw new Error('parts-spec.json 不是有效对象')
  const spec = value as PartsSpec
  if (!spec.version || !spec.explode?.parts || !Array.isArray(spec.screens)) {
    throw new Error('parts-spec.json 缺少 version、explode.parts 或 screens')
  }
  if (spec.screens.length !== 8) throw new Error(`时间轴需要 8 屏，当前为 ${spec.screens.length} 屏`)
  for (const [name, part] of Object.entries(spec.explode.parts)) {
    if (part.offset.length !== 3 || !part.offset.every(Number.isFinite) || !Number.isFinite(part.assemble_screen)) {
      throw new Error(`零件 ${name} 的 offset 或 assemble_screen 无效`)
    }
  }
  return spec
}

export class AssemblyTimeline {
  readonly spec: PartsSpec
  private readonly parts = new Map<string, BoundPart>()
  private readonly smallParts = new Set<string>()

  constructor(spec: PartsSpec) {
    this.spec = spec
  }

  bindParts(root: THREE.Object3D) {
    for (const [name, motion] of Object.entries(this.spec.explode.parts)) {
      const object = root.getObjectByName(name)
      if (!object) continue
      object.updateWorldMatrix(true, true)
      this.parts.set(name, {
        object,
        assembledPosition: object.position.clone(),
        explodedOffset: new THREE.Vector3(...motion.offset),
        assembleScreen: motion.assemble_screen,
        assembledMinY: new THREE.Box3().setFromObject(object).min.y,
        minY: 0,
        liftApplied: 0,
        progress: 0,
        phase: motion.assemble_phase ?? 'normal',
        staggerMs: 0,
      })
    }
    return this.parts.size
  }

  hideSmallPartsWhenExploded(names: string[]) {
    names.forEach(name => this.smallParts.add(name))
  }

  setScreenPosition(screenPosition: number) {
    for (const [name, part] of this.parts) {
      const timing = getPartAssemblyProgress(this.spec, name, screenPosition)
      const eased = timing.progress
      part.progress = eased
      part.phase = timing.phase
      part.staggerMs = timing.staggerMs
      const lift = part.explodedOffset.y < 0 ? (this.spec.explode.lift ?? 0) * (1 - eased) : 0
      part.liftApplied = lift
      part.object.position.copy(part.assembledPosition).addScaledVector(part.explodedOffset, 1 - eased)
      const arc = Math.sin(eased * Math.PI) * 0.12
      if (Math.abs(part.explodedOffset.z) > 0.1) part.object.position.z += Math.sign(part.explodedOffset.z) * arc
      else part.object.position.y += arc * 0.5
      if (eased > 0.82 && eased < 1) {
        const reboundTime = (eased - 0.82) / 0.18
        const rebound = Math.sin(reboundTime * Math.PI * 2) * (1 - reboundTime) * 0.018
        part.object.position.addScaledVector(part.explodedOffset, -rebound)
      }
      part.object.position.y += lift
      if (name.startsWith('axle_') && 1 - eased > 0.0001) {
        const minimumPositionY = part.assembledPosition.y + 0.025 - part.assembledMinY
        part.object.position.y = Math.max(part.object.position.y, minimumPositionY)
        part.minY = part.assembledMinY + part.object.position.y - part.assembledPosition.y
      } else {
        part.minY = part.assembledMinY + part.object.position.y - part.assembledPosition.y
      }
      part.object.visible = !this.smallParts.has(name) || timing.linear > 0.025
      part.object.updateWorldMatrix(false, true)
    }
  }

  getDebugState() {
    return Array.from(this.parts, ([name, part]) => ({
      name,
      position: part.object.position.toArray(),
      assembledPosition: part.assembledPosition.toArray(),
      explodedOffset: part.explodedOffset.toArray(),
      visible: part.object.visible,
      minY: part.minY,
      liftApplied: part.liftApplied,
      progress: part.progress,
      phase: part.phase,
      staggerMs: part.staggerMs,
      motionCurve: 'arc-rebound-stagger',
    }))
  }

  get registeredCount() {
    return this.parts.size
  }
}
