import * as THREE from 'three'

export interface ConfiguratorColor {
  id: string
  name: string
  ral: string
  value: string
  displayHex: string
  hex: string | null
  preserveOriginal?: boolean
}

export interface ConfiguratorGroup {
  id: string
  label: string
  parts: { name: string; materials: string[] }[]
}

export interface ConfiguratorConfig {
  version: string
  model: string
  defaultColor: string
  colors: ConfiguratorColor[]
  groups: ConfiguratorGroup[]
  links: { configurator: string }
}

export function parseConfiguratorConfig(value: unknown): ConfiguratorConfig {
  if (!value || typeof value !== 'object') throw new Error('configurator.json 不是有效对象')
  const config = value as ConfiguratorConfig
  if (!config.version || !config.model || !Array.isArray(config.colors) || config.colors.length !== 11) {
    throw new Error('configurator.json 需要官网 RAL 十色和其他')
  }
  if (!config.colors.some(color => color.id === config.defaultColor)) throw new Error('默认颜色不在色板中')
  const ids = new Set<string>()
  for (const color of config.colors) {
    const validHex = (hex: string | null) => hex === null || /^#[0-9a-f]{6}$/i.test(hex)
    if (!color.id || !color.name || !color.value || !validHex(color.displayHex || null) || !validHex(color.hex) || ids.has(color.id)) {
      throw new Error('色板 id、名称或颜色值无效')
    }
    if (color.id === 'other' ? color.hex !== null : !color.displayHex || !color.ral || !color.hex) throw new Error('RAL 色板与其他选项配置无效')
    ids.add(color.id)
  }
  if (!Array.isArray(config.groups) || config.groups.length !== 2) throw new Error('选配需要两个真实零件分组')
  for (const group of config.groups) {
    if (!group.id || !group.label || !Array.isArray(group.parts) || !group.parts.length) throw new Error('换色分组无效')
    for (const part of group.parts) {
      if (!part.name || !Array.isArray(part.materials) || !part.materials.length) throw new Error(`换色节点 ${part.name || '(未命名)'} 无效`)
    }
  }
  new URL(config.links.configurator, 'https://hboyjd.com')
  return config
}

export class PaintController {
  readonly materials = new Set<THREE.MeshPhysicalMaterial>()
  readonly config: ConfiguratorConfig
  private readonly selected = new Map<string, string>()
  private readonly materialGroups = new Map<THREE.MeshPhysicalMaterial, string>()
  private readonly originalColors = new Map<THREE.MeshPhysicalMaterial, THREE.Color>()

  private registerMaterial(material: THREE.MeshPhysicalMaterial, groupId: string) {
    this.materials.add(material)
    this.materialGroups.set(material, groupId)
    this.originalColors.set(material, material.color.clone())
  }

  constructor(model: THREE.Object3D, config: ConfiguratorConfig) {
    this.config = config
    config.groups.forEach(group => this.selected.set(group.id, config.defaultColor))
    for (const group of config.groups) {
      for (const part of group.parts) {
        const object = model.getObjectByName(part.name)
        if (!object) throw new Error(`r14 缺少换色节点 ${part.name}`)
        const replacements = new Map<THREE.Material, THREE.MeshPhysicalMaterial>()
        object.traverse(child => {
          if (!(child instanceof THREE.Mesh)) return
          const sourceMaterials = Array.isArray(child.material) ? child.material : [child.material]
          const prepared = sourceMaterials.map(source => {
            if (!part.materials.includes(source.name)) return source
            if (!(source instanceof THREE.MeshPhysicalMaterial)) throw new Error(`${part.name}/${source.name} 不是可换色车漆材质`)
            let material = replacements.get(source)
            if (!material) {
              material = source.clone()
              material.userData.configGroup = group.id
              material.userData.configPart = part.name
              replacements.set(source, material)
              this.registerMaterial(material, group.id)
            }
            return material
          })
          child.material = Array.isArray(child.material) ? prepared : prepared[0]
        })
        if (!replacements.size) throw new Error(`${part.name} 没有命中白名单车漆材质`)
      }
    }
  }

  adoptRevealClone(source: THREE.Material, clone: THREE.Material) {
    const group = this.materialGroups.get(source as THREE.MeshPhysicalMaterial)
    if (!group || !(clone instanceof THREE.MeshPhysicalMaterial)) return
    this.registerMaterial(clone, group)
    this.applyColor(clone, group)
  }

  private applyColor(material: THREE.MeshPhysicalMaterial, groupId: string) {
    const color = this.getColor(groupId)
    if (!color || color.id === 'other') return
    if (color.preserveOriginal) material.color.copy(this.originalColors.get(material)!)
    else if (color.hex) material.color.set(color.hex)
  }

  setGroupColor(groupId: string, colorId: string) {
    if (!this.selected.has(groupId)) throw new Error(`未知换色分组 ${groupId}`)
    const color = this.config.colors.find(item => item.id === colorId)
    if (!color) throw new Error(`未知颜色 ${colorId}`)
    this.selected.set(groupId, colorId)
    for (const material of this.materials) {
      if (this.materialGroups.get(material) === groupId) this.applyColor(material, groupId)
    }
  }

  setAllColors(colorId: string) {
    this.config.groups.forEach(group => this.setGroupColor(group.id, colorId))
  }

  getColor(groupId: string) {
    const id = this.selected.get(groupId)
    return this.config.colors.find(color => color.id === id)
  }

  getState() {
    return {
      version: this.config.version,
      colorCount: this.config.colors.length,
      palette: this.config.colors.map(color => ({ id: color.id, value: color.value, displayHex: color.displayHex })),
      groups: this.config.groups.map(group => {
        const color = this.getColor(group.id)!
        return {
          id: group.id,
          label: group.label,
          colorId: color.id,
          colorName: color.value,
          hex: color.hex?.toUpperCase() ?? null,
          displayHex: color.displayHex.toUpperCase(),
          customColor: color.id === 'other',
          parts: group.parts.map(part => part.name),
          materials: group.parts.flatMap(part => part.materials.map(name => `${part.name}/${name}`)),
          appliedColors: Array.from(new Set(Array.from(this.materials).filter(material => this.materialGroups.get(material) === group.id).map(material => `#${material.color.getHexString().toUpperCase()}`))),
        }
      }),
      materialCount: this.materials.size,
    }
  }
}
