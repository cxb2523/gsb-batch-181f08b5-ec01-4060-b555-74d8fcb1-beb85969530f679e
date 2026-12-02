/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GPU resource release helpers. three.js does not free geometry/material/
 * texture buffers on `remove()`, and `InstancedMesh` keeps its instance
 * matrix + instance color in separate buffer attributes that are only deleted
 * when the mesh's own `dispose()` event fires. Every rebuilt layer must go
 * through these helpers so repeated metric switches do not grow VRAM.
 */

import * as THREE from 'three';

export function disposeMaterial(material: THREE.Material) {
  const tex = (material as THREE.SpriteMaterial).map;
  if (tex) tex.dispose();
  material.dispose();
}

// Free the GPU resources held by an object tree (recursively).
export function disposeObject3D(obj: THREE.Object3D) {
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();

    const material = mesh.material;
    const mats = Array.isArray(material) ? material : material ? [material] : [];
    for (const m of mats) disposeMaterial(m);

    // InstancedMesh allocates instanceMatrix (and, after setColorAt,
    // instanceColor) outside its geometry. The renderer listens for this
    // dispose event and deletes those GL buffers; explicitly releasing the
    // attributes as well covers meshes that were never rendered.
    const inst = o as THREE.InstancedMesh;
    if (inst.isInstancedMesh) {
      if (inst.instanceMatrix) inst.instanceMatrix.dispose();
      if (inst.instanceColor) inst.instanceColor.dispose();
      inst.dispose();
    }
  });
}

// Remove and dispose every child of a group.
export function clearGroup(group: THREE.Group) {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    disposeObject3D(child);
  }
}
