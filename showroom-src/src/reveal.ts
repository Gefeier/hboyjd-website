import * as THREE from 'three'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { getPartAssemblyProgress, type PartsSpec } from './assembly'
import type { PaintController } from './paint'

interface EdgeBundle {
  display: ArrayBuffer
  full: ArrayBuffer
}

interface RevealPart {
  name: string
  object: THREE.Object3D
  solidPlane: THREE.Plane
  wirePlane: THREE.Plane
  wireGroup: THREE.Group
  paperFaces: { mesh: THREE.Mesh; basePosition: THREE.Vector3 }[]
  lineMaterial: LineMaterial
  detailMaterial: LineMaterial
  sweepLine: THREE.Line
  edgeGeometry: LineSegmentsGeometry
  edgeLines: LineSegments2
  detailGeometry: LineSegmentsGeometry
  worldMin: THREE.Vector3
  worldMax: THREE.Vector3
  localMin: THREE.Vector3
  localMax: THREE.Vector3
  assembledX: number
  progress: number
  phase: string
  edgeCount: number
  fullEdgeCount: number
  solidMeshes: { mesh: THREE.Mesh; castShadow: boolean }[]
}

function segmentKey(values: Float32Array, offset: number) {
  const start = Array.from(values.subarray(offset, offset + 3), value => value.toFixed(5)).join(',')
  const end = Array.from(values.subarray(offset + 3, offset + 6), value => value.toFixed(5)).join(',')
  return start < end ? `${start}|${end}` : `${end}|${start}`
}

function withoutDisplaySegments(full: ArrayBuffer, display: ArrayBuffer) {
  const fullValues = new Float32Array(full)
  const displayValues = new Float32Array(display)
  const displayKeys = new Set<string>()
  for (let offset = 0; offset < displayValues.length; offset += 6) displayKeys.add(segmentKey(displayValues, offset))
  const remaining: number[] = []
  for (let offset = 0; offset < fullValues.length; offset += 6) {
    if (displayKeys.has(segmentKey(fullValues, offset))) continue
    for (let index = 0; index < 6; index++) remaining.push(fullValues[offset + index])
  }
  return new Float32Array(remaining).buffer
}

export async function loadDisplayEdges(spec: PartsSpec, manifestUrl: string, includeFull = false) {
  const response = await fetch(manifestUrl)
  if (!response.ok) throw new Error(`边线 manifest 加载失败：HTTP ${response.status}`)
  const manifest = await response.json()
  if (!includeFull && typeof DecompressionStream !== 'undefined') {
    try {
      const packed = await fetch(new URL('display-v1.bin.gz', manifestUrl))
      if (!packed.ok || !packed.body) throw new Error('Display bundle unavailable')
      const bytes = await new Response(packed.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      const result = new Map<string, EdgeBundle>()
      let offset = 0
      for (const part of manifest.parts) {
        const file = part.files.display
        if (file.bytes !== file.segments * 24) throw new Error('Invalid edge manifest')
        result.set(part.name, { display: bytes.slice(offset, offset + file.bytes), full: new ArrayBuffer(0) })
        offset += file.bytes
      }
      if (bytes.byteLength !== offset || Object.keys(spec.explode.parts).some(name => !result.has(name))) throw new Error('Incomplete display bundle')
      return result
    } catch {
      // Old or incomplete cache entries can use the individual manifest files.
    }
  }
  const entries = await Promise.all(Object.keys(spec.explode.parts).map(async name => {
    const part = manifest.parts.find((item: { name: string }) => item.name === name)
    const displayFile = part?.files?.display
    const fullFile = part?.files?.full
    if (!displayFile || !fullFile) throw new Error(`边线 manifest 缺少 ${name} 的 display/full`)
    const displayResponse = await fetch(new URL(displayFile.file, manifestUrl))
    if (!displayResponse.ok) throw new Error(`边线 ${name} display 加载失败`)
    const display = await displayResponse.arrayBuffer()
    if (display.byteLength !== displayFile.bytes || display.byteLength !== displayFile.segments * 24) throw new Error(`边线 ${name} display 长度不匹配`)
    let full = new ArrayBuffer(0)
    if (includeFull) {
      const fullResponse = await fetch(new URL(fullFile.file, manifestUrl))
      if (!fullResponse.ok) throw new Error(`边线 ${name} full 加载失败`)
      const sourceFull = await fullResponse.arrayBuffer()
      if (sourceFull.byteLength !== fullFile.bytes || sourceFull.byteLength !== fullFile.segments * 24) throw new Error(`边线 ${name} full 长度不匹配`)
      full = withoutDisplaySegments(sourceFull, display)
    }
    return [name, { display, full }] as const
  }))
  return new Map(entries)
}

export async function loadAdditionalFullEdges(manifestUrl: string, names: string[], existing: Map<string, EdgeBundle>) {
  const response = await fetch(manifestUrl)
  if (!response.ok) throw new Error(`边线 manifest 加载失败：HTTP ${response.status}`)
  const manifest = await response.json()
  const entries = await Promise.all(names.map(async name => {
    const current = existing.get(name)
    const part = manifest.parts.find((item: { name: string }) => item.name === name)
    const fullFile = part?.files?.full
    if (!current || !fullFile) throw new Error(`边线 manifest 缺少 ${name} 的 full`)
    const fullResponse = await fetch(new URL(fullFile.file, manifestUrl))
    if (!fullResponse.ok) throw new Error(`边线 ${name} full 加载失败`)
    const sourceFull = await fullResponse.arrayBuffer()
    if (sourceFull.byteLength !== fullFile.bytes || sourceFull.byteLength !== fullFile.segments * 24) throw new Error(`边线 ${name} full 长度不匹配`)
    return [name, { display: current.display, full: withoutDisplaySegments(sourceFull, current.display) }] as const
  }))
  return new Map(entries)
}
export class PartRevealManager {
  private readonly parts = new Map<string, RevealPart>()
  private readonly spec: PartsSpec
  private introProgress = 1
  private screenPosition = 0
  private shadowDirty = true

  constructor(root: THREE.Object3D, spec: PartsSpec, paint: PaintController, groundPlane: THREE.Plane, displayEdges: Map<string, EdgeBundle>) {
    this.spec = spec
    for (const [name] of Object.entries(spec.explode.parts)) {
      const object = root.getObjectByName(name)
      if (!object) continue
      const edgeData = displayEdges.get(name)
      if (!edgeData) throw new Error(`缺少 ${name} 的交付边线`)
      object.updateWorldMatrix(true, true)
      const bounds = new THREE.Box3().setFromObject(object)
      const worldPosition = object.getWorldPosition(new THREE.Vector3())
      const solidPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), bounds.min.x)
      const wirePlane = new THREE.Plane(new THREE.Vector3(1, 0, 0), -bounds.min.x)
      const lineMaterial = new LineMaterial({ color: '#3A3F45', linewidth: 1.2, clippingPlanes: [groundPlane, wirePlane], depthTest: true, depthWrite: false, toneMapped: false })
      const detailMaterial = new LineMaterial({ color: '#737B83', linewidth: 0.65, clippingPlanes: [groundPlane, wirePlane], depthTest: true, depthWrite: false, toneMapped: false, opacity: 0.72, transparent: true })
      const faceMaterial = new THREE.MeshBasicMaterial({
        color: '#F3F4F5',
        side: THREE.DoubleSide,
        depthWrite: true,
        clippingPlanes: [groundPlane, wirePlane],
      })
      const wireGroup = new THREE.Group()
      wireGroup.name = `${name}_WIRE`
      const paperFaces: RevealPart['paperFaces'] = []
      const originalMeshes: THREE.Mesh[] = []
      object.traverse(child => {
        if (child instanceof THREE.Mesh) originalMeshes.push(child)
      })
      object.add(wireGroup)

      for (const child of originalMeshes) {
        const sourceMaterials = Array.isArray(child.material) ? child.material : [child.material]
        const solidMaterials = sourceMaterials.map(source => {
          const material = source.clone()
          material.clippingPlanes = [groundPlane, solidPlane]
          material.clipShadows = true
          paint.adoptRevealClone(source, material)
          return material
        })
        child.material = Array.isArray(child.material) ? solidMaterials : solidMaterials[0]
        const wireFace = new THREE.Mesh(child.geometry, faceMaterial)
        wireFace.position.copy(child.position)
        wireFace.quaternion.copy(child.quaternion)
        wireFace.scale.copy(child.scale)
        wireFace.renderOrder = 2
        wireGroup.add(wireFace)
        paperFaces.push({ mesh: wireFace, basePosition: wireFace.position.clone() })
      }

      const fullPositions = new Float32Array(edgeData.full)
      const edgeGeometry = new LineSegmentsGeometry()
      edgeGeometry.setPositions(fullPositions.length ? fullPositions : [0, 0, 0, 0, 0, 0])
      const edgeLines = new LineSegments2(edgeGeometry, detailMaterial)
      edgeLines.name = `${name}__details`
      edgeLines.renderOrder = 3
      const detailGeometry = new LineSegmentsGeometry()
      const displayPositions = new Float32Array(edgeData.display)
      detailGeometry.setPositions(displayPositions.length ? displayPositions : [0, 0, 0, 0, 0, 0])
      const detailLines = new LineSegments2(detailGeometry, lineMaterial)
      detailLines.name = `${name}__outline`
      detailLines.renderOrder = 4
      wireGroup.add(edgeLines, detailLines)
      const edgeCount = edgeData.display.byteLength / 24
      const fullEdgeCount = edgeData.full.byteLength / 24

      const localMin = bounds.min.clone().sub(worldPosition)
      const localMax = bounds.max.clone().sub(worldPosition)
      const sweepGeometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, localMin.y, localMin.z),
        new THREE.Vector3(0, localMin.y, localMax.z),
        new THREE.Vector3(0, localMax.y, localMax.z),
        new THREE.Vector3(0, localMax.y, localMin.z),
        new THREE.Vector3(0, localMin.y, localMin.z),
      ])
      const sweepLine = new THREE.Line(sweepGeometry, new THREE.LineBasicMaterial({ color: '#C5161D', transparent: true, opacity: 0.9, clippingPlanes: [groundPlane] }))
      sweepLine.renderOrder = 5
      sweepLine.visible = false
      object.add(sweepLine)

      this.parts.set(name, {
        name,
        object,
        solidPlane,
        wirePlane,
        wireGroup,
        paperFaces,
        lineMaterial,
        detailMaterial,
        sweepLine,
        edgeGeometry,
        edgeLines,
        detailGeometry,
        worldMin: bounds.min.clone(),
        worldMax: bounds.max.clone(),
        localMin,
        localMax,
        assembledX: object.position.x,
        progress: 0,
        phase: 'normal',
        edgeCount,
        fullEdgeCount,
        solidMeshes: originalMeshes.map(mesh => ({ mesh, castShadow: mesh.castShadow })),
      })
    }
  }

  setEdges(edges: Map<string, EdgeBundle>) {
    for (const [name, edgeData] of edges) {
      const part = this.parts.get(name)
      if (!part) continue
      const fullPositions = new Float32Array(edgeData.full)
      const geometry = new LineSegmentsGeometry()
      geometry.setPositions(fullPositions.length ? fullPositions : [0, 0, 0, 0, 0, 0])
      part.edgeLines.geometry = geometry
      part.edgeGeometry.dispose()
      part.edgeGeometry = geometry
      part.fullEdgeCount = edgeData.full.byteLength / 24
      part.edgeCount = edgeData.display.byteLength / 24
    }
    this.setScreenPosition(this.screenPosition)
  }

  setIntroProgress(progress: number) {
    this.introProgress = THREE.MathUtils.clamp(progress, 0, 1)
    this.setScreenPosition(this.screenPosition)
  }

  setViewport(width: number, height: number) {
    for (const part of this.parts.values()) {
      part.lineMaterial.resolution.set(width, height)
      part.detailMaterial.resolution.set(width, height)
      part.lineMaterial.linewidth = width < 700 ? 1.35 : 1.05
      part.detailMaterial.linewidth = width < 700 ? 0.7 : 0.55
    }
  }

  updateCamera(camera: THREE.PerspectiveCamera) {
    for (const part of this.parts.values()) {
      part.wireGroup.updateWorldMatrix(true, false)
      const cameraLocal = part.wireGroup.worldToLocal(camera.position.clone())
      for (const face of part.paperFaces) {
        const direction = cameraLocal.clone().sub(face.basePosition).normalize()
        face.mesh.position.copy(face.basePosition).addScaledVector(direction, -0.01)
      }
    }
  }

  setScreenPosition(screenPosition: number) {
    this.screenPosition = screenPosition
    for (const part of this.parts.values()) {
      const timing = getPartAssemblyProgress(this.spec, part.name, screenPosition)
      const progress = timing.progress
      part.progress = progress
      part.phase = timing.phase
      const introScale = this.introProgress
      part.edgeGeometry.instanceCount = Math.floor(part.fullEdgeCount * introScale)
      part.detailGeometry.instanceCount = Math.floor(part.edgeCount * introScale)
      const range = part.worldMax.x - part.worldMin.x
      const threshold = part.worldMin.x + part.object.position.x - part.assembledX + range * progress
      part.solidPlane.constant = threshold
      part.wirePlane.constant = -threshold
      part.wireGroup.visible = progress < 0.9999
      for (const item of part.solidMeshes) {
        const castShadow = part.wireGroup.visible ? false : item.castShadow
        if (item.mesh.castShadow !== castShadow) {
          item.mesh.castShadow = castShadow
          this.shadowDirty = true
        }
      }
      part.lineMaterial.color.set(progress > 0.001 && progress < 0.999 ? '#C5161D' : '#3A3F45')
      part.sweepLine.visible = progress > 0.001 && progress < 0.999
      part.sweepLine.position.x = THREE.MathUtils.lerp(part.localMin.x, part.localMax.x, progress)
    }
  }

  consumeShadowDirty() {
    const dirty = this.shadowDirty
    this.shadowDirty = false
    return dirty
  }

  getDebugState() {
    return Array.from(this.parts, ([name, part]) => ({
      name,
      progress: part.progress,
      phase: part.phase,
      wireVisible: part.wireGroup.visible,
      sweeping: part.sweepLine.visible,
      clipX: part.solidPlane.constant,
      edgeCount: part.edgeCount,
      fullEdgeCount: part.fullEdgeCount,
      drawnEdgeCount: Math.floor(part.edgeCount * this.introProgress),
      drawnFullEdgeCount: Math.floor(part.fullEdgeCount * this.introProgress),
      edgeSource: `${name}.display.f32`,
      lineColor: `#${part.lineMaterial.color.getHexString()}`,
      detailColor: `#${part.detailMaterial.color.getHexString()}`,
      paperCameraGap: 0.01,
      solidShadow: part.solidMeshes.some(item => item.mesh.castShadow),
      paperFill: 'opaque',
    }))
  }

  get hasWireWork() {
    return Array.from(this.parts.values()).some(part => part.wireGroup.visible)
  }

  get edgeCount() {
    let count = 0
    this.parts.forEach(part => { count += part.edgeCount })
    return count
  }
}
