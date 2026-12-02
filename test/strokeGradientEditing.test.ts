import type { ShapeWithColor } from '../src/types/three-types'
import { flushPromises, mount } from '@vue/test-utils'
import JSZip from 'jszip'
import { ExtrudeGeometry, Group, Mesh, MeshPhongMaterial } from 'three'
import { exportTo3MF } from 'three-3mf-exporter'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SvgTo3D from '../src/components/SvgTo3D.vue'

vi.mock('../src/components/ModelRenderer.vue', () => ({
  default: { name: 'ModelRenderer', props: ['shapes'], template: '<div />' },
}))

afterEach(() => vi.unstubAllGlobals())

/**
 * Two stroke-only parts reference different gradients (g red->blue, other lime->yellow),
 * followed by a solid black stroke. Every stroke is expanded into an extrudable part.
 */
async function mountEditor() {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ text: async () => '<svg/>' }))
  const wrapper = mount(SvgTo3D, {
    global: { stubs: { FileDropZone: true, ModelExporter: true } },
  })
  await flushPromises()
  await wrapper.get('textarea').setValue(`<svg width="30" height="20" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
    <defs>
      <linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>
      <linearGradient id="other"><stop stop-color="lime"/><stop offset="1" stop-color="yellow"/></linearGradient>
    </defs>
    <path d="M0 2L10 2" fill="none" stroke="url(#g)" stroke-width="2"/>
    <path d="M0 8L10 8" fill="none" stroke="url(#other)" stroke-width="2"/>
    <path d="M0 14L10 14" fill="none" stroke="black" stroke-width="2"/>
  </svg>`)
  await wrapper.get('button').trigger('click')
  await flushPromises()
  const shapes = () => wrapper.getComponent({ name: 'ModelRenderer' }).props('shapes') as ShapeWithColor[]
  return { wrapper, shapes }
}

describe('stroke gradient print-color editing', () => {
  it('shows the gradient source disclosure for expanded stroke parts and samples a ramp position', async () => {
    const { wrapper, shapes } = await mountEditor()
    try {
      expect(shapes()).toHaveLength(3)
      const stroke = shapes()[0]
      expect(stroke.sourceGradient?.id).toBe('g')
      expect(stroke.gradientPosition).toBeUndefined()
      expect(wrapper.findAll('summary')).toHaveLength(2)
      expect(wrapper.find('summary[aria-label="Print color for shape 1"]').exists()).toBe(true)
      const swatch = wrapper.get('.shape-row:nth-child(2) .shape-swatch')
      expect(swatch.attributes('style')).toContain('linear-gradient(')

      await wrapper.get('input[aria-label="Gradient color for shape 1"]').setValue('0.25')
      expect(shapes()[0].color.getHexString()).toBe('bf0040')
      expect(shapes()[0].gradientPosition).toBe(0.25)
      expect(shapes()[0].colorOverridden).toBe(true)
      // Provenance stays available so the user can keep sampling or reset.
      expect(shapes()[0].sourceGradient?.id).toBe('g')
      expect(wrapper.find('summary[aria-label="Print color for shape 1"]').exists()).toBe(true)
    }
    finally {
      wrapper.unmount()
    }
  })

  it('lets fill and stroke sharing one gradient be sampled independently', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ text: async () => '<svg/>' }))
    const wrapper = mount(SvgTo3D, {
      global: { stubs: { FileDropZone: true, ModelExporter: true } },
    })
    await flushPromises()
    await wrapper.get('textarea').setValue(`<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
      <defs><linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs>
      <rect width="10" height="10" fill="url(#g)" stroke="url(#g)" stroke-width="2"/>
    </svg>`)
    await wrapper.get('button').trigger('click')
    await flushPromises()
    const shapes = () => wrapper.getComponent({ name: 'ModelRenderer' }).props('shapes') as ShapeWithColor[]
    try {
      const [fill, stroke] = shapes()
      expect(fill.sourceGradient?.id).toBe('g')
      expect(stroke.sourceGradient?.id).toBe('g')
      await wrapper.get('input[aria-label="Gradient color for shape 1"]').setValue('0.25')
      expect(shapes()[0].color.getHexString()).toBe('bf0040')
      expect(shapes()[0].gradientPosition).toBe(0.25)
      // The sibling part keeps its own automatic average and has no sampled position.
      expect(shapes()[1].color.getHexString()).toBe('800080')
      expect(shapes()[1].gradientPosition).toBeUndefined()
      expect(shapes()[1].sourceGradient?.id).toBe('g')
    }
    finally {
      wrapper.unmount()
    }
  })

  it('keeps the sampled position only on same-source parts during a batch cross-source edit', async () => {
    const { wrapper, shapes } = await mountEditor()
    try {
      const colorInputs = wrapper.findAll('input[type="color"]')
      // Select the g-gradient stroke, then ctrl-select the other-gradient stroke.
      await colorInputs[0].trigger('click')
      await colorInputs[1].trigger('click', { ctrlKey: true })
      await wrapper.get('input[aria-label="Gradient color for shape 1"]').setValue('0.25')

      // The same-source part keeps the sampled color; the other gradient returns to its own average.
      expect(shapes()[0].color.getHexString()).toBe('bf0040')
      expect(shapes()[1].color.getHexString()).toBe('80ff00')
      // Only the same-source part keeps a position; the other source has none.
      expect(shapes()[0].gradientPosition).toBe(0.25)
      expect(shapes()[1].gradientPosition).toBeUndefined()
      // The non-source part still owns its original gradient.
      expect(shapes()[1].sourceGradient?.id).toBe('other')
      // The unselected solid stroke is untouched.
      expect(shapes()[2].color.getHexString()).toBe('000000')
      expect(shapes()[2].sourceGradient).toBeUndefined()
    }
    finally {
      wrapper.unmount()
    }
  })

  it('keeps the sampled position on every same-source part while a cross-source part uses its average', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ text: async () => '<svg/>' }))
    const wrapper = mount(SvgTo3D, {
      global: { stubs: { FileDropZone: true, ModelExporter: true } },
    })
    await flushPromises()
    await wrapper.get('textarea').setValue(`<svg width="20" height="20" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
      <defs>
        <linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>
        <linearGradient id="other"><stop stop-color="lime"/><stop offset="1" stop-color="yellow"/></linearGradient>
      </defs>
      <path d="M0 2L10 2" fill="none" stroke="url(#g)" stroke-width="2"/>
      <path d="M0 8L10 8" fill="none" stroke="url(#g)" stroke-width="2"/>
      <path d="M0 14L10 14" fill="none" stroke="url(#other)" stroke-width="2"/>
    </svg>`)
    await wrapper.get('button').trigger('click')
    await flushPromises()
    const shapes = () => wrapper.getComponent({ name: 'ModelRenderer' }).props('shapes') as ShapeWithColor[]
    try {
      const colorInputs = wrapper.findAll('input[type="color"]')
      await colorInputs[0].trigger('click')
      await colorInputs[1].trigger('click', { ctrlKey: true })
      await colorInputs[2].trigger('click', { ctrlKey: true })
      await wrapper.get('input[aria-label="Gradient color for shape 1"]').setValue('0.25')
      // Both g parts keep the sampled color and position; the other part uses its own average.
      expect(shapes().map(shape => shape.color.getHexString())).toEqual(['bf0040', 'bf0040', '80ff00'])
      expect(shapes().map(shape => shape.gradientPosition)).toEqual([0.25, 0.25, undefined])
      expect(shapes().map(shape => shape.colorOverridden)).toEqual([true, true, false])
    }
    finally {
      wrapper.unmount()
    }
  })

  it('resets each selected gradient to its own automatic average and leaves solid parts alone', async () => {
    const { wrapper, shapes } = await mountEditor()
    try {
      const colorInputs = wrapper.findAll('input[type="color"]')
      await colorInputs[0].trigger('click')
      await colorInputs[1].trigger('click', { ctrlKey: true })
      await colorInputs[2].trigger('click', { ctrlKey: true })
      await wrapper.get('input[aria-label="Gradient color for shape 1"]').setValue('0.25')
      // Same-source part sampled; the other gradient already holds its own average; solid untouched.
      expect(shapes().map(shape => shape.color.getHexString())).toEqual(['bf0040', '80ff00', '000000'])

      await wrapper.get('button[aria-label="Reset print color for shape 1"]').trigger('click')
      // Reset restores each gradient's own average; the solid part never participated.
      expect(shapes().map(shape => shape.color.getHexString())).toEqual(['800080', '80ff00', '000000'])
      expect(shapes().slice(0, 2).map(shape => shape.gradientPosition)).toEqual([undefined, undefined])
      expect(shapes()[0].colorOverridden).toBe(false)
      expect(shapes()[1].colorOverridden).toBe(false)
      // Sources survive a reset; the solid part never had one.
      expect(shapes()[0].sourceGradient?.id).toBe('g')
      expect(shapes()[1].sourceGradient?.id).toBe('other')
      expect(shapes()[2].sourceGradient).toBeUndefined()
    }
    finally {
      wrapper.unmount()
    }
  })

  it('clears source gradient and sampled position when a stroke is replaced with a solid color', async () => {
    const { wrapper, shapes } = await mountEditor()
    try {
      await wrapper.get('input[aria-label="Gradient color for shape 1"]').setValue('0.25')
      expect(shapes()[0].gradientPosition).toBe(0.25)
      await wrapper.get('input[type="color"]').setValue('#123456')
      expect(shapes()[0].color.getHexString()).toBe('123456')
      expect(shapes()[0].sourceGradient).toBeUndefined()
      expect(shapes()[0].gradientPosition).toBeUndefined()
      expect(shapes()[0].colorOverridden).toBe(true)
      // The disclosure and slider disappear for the replaced part.
      expect(wrapper.find('summary[aria-label="Print color for shape 1"]').exists()).toBe(false)
      expect(wrapper.find('input[aria-label="Gradient color for shape 1"]').exists()).toBe(false)
      // Reset is unavailable without a source gradient.
      expect(wrapper.findAll('button.reset-color')).toHaveLength(1)
      // The other gradient stroke is unaffected.
      expect(shapes()[1].sourceGradient?.id).toBe('other')
      expect(shapes()[1].color.getHexString()).toBe('80ff00')
    }
    finally {
      wrapper.unmount()
    }
  })

  it('exports the edited stroke colors of every part in the 3MF archive', async () => {
    const { wrapper, shapes } = await mountEditor()
    const disposables: { geometry: ExtrudeGeometry, material: MeshPhongMaterial }[] = []
    try {
      // Sample the first gradient stroke; the second gradient keeps its average.
      await wrapper.get('input[aria-label="Gradient color for shape 1"]').setValue('0.25')
      const parts = shapes()
      expect(parts.map(part => part.color.getHexString())).toEqual(['bf0040', '80ff00', '000000'])

      const group = new Group()
      for (const part of parts) {
        const geometry = new ExtrudeGeometry(part.shape, { depth: part.depth, bevelEnabled: false })
        const material = new MeshPhongMaterial({ color: part.color })
        disposables.push({ geometry, material })
        group.add(new Mesh(geometry, material))
      }
      const archive = await JSZip.loadAsync(await exportTo3MF(group))
      const settings = JSON.parse(await archive.file('Metadata/project_settings.config')!.async('string'))
      expect(settings.filament_colour).toEqual(['#bf0040', '#80ff00', '#000000'])
      const model = await archive.file('3D/3dmodel.model')!.async('string')
      const xml = new DOMParser().parseFromString(model, 'application/xml')
      expect(xml.querySelectorAll('object > mesh')).toHaveLength(3)
    }
    finally {
      for (const { geometry, material } of disposables) {
        geometry.dispose()
        material.dispose()
      }
      wrapper.unmount()
    }
  })
})
