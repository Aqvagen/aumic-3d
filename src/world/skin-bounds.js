import * as THREE from 'three';

// Exact r160 SkinnedMesh.computeBoundingBox, reusing each used bone matrix for
// this pose only. No approximation, vertex subsampling or cross-pose state.
// The native vertex method recomputes matrixWorld * boneInverse for every
// nonzero weight of every vertex, even when the same bone was just processed.
export function computeSkinnedBounds(mesh) {
  if (mesh.computeBoundingBox !== THREE.SkinnedMesh.prototype.computeBoundingBox || !standardSkin(mesh)) {
    mesh.computeBoundingBox();
    return;
  }
  expandSkin(mesh, mesh.boundingBox ??= new THREE.Box3());
}

// r160 sorts meshes by the projected sphere centre even with frustumCulled
// disabled. Keep the exact first-use pose (including morphs), not a rest-pose
// sphere or a sphere fitted to a box. Only patch this instance's first call.
export function deferSkinSphere(mesh) {
  if (mesh.boundingSphere === null && mesh.computeBoundingSphere === THREE.SkinnedMesh.prototype.computeBoundingSphere) {
    mesh.computeBoundingSphere = firstSkinSphere;
  }
}
function firstSkinSphere() {
  delete this.computeBoundingSphere;
  if (!standardSkin(this)) return this.computeBoundingSphere();
  expandSkin(this, this.boundingSphere ??= new THREE.Sphere());
}

function standardSkin(mesh) {
  const native = THREE.SkinnedMesh.prototype;
  return mesh.getVertexPosition === native.getVertexPosition &&
    mesh.applyBoneTransform === native.applyBoneTransform &&
    mesh.geometry?.attributes?.position && mesh.geometry.attributes.skinIndex &&
    mesh.geometry.attributes.skinWeight && mesh.skeleton?.bones && mesh.skeleton.boneInverses;
}

function expandSkin(mesh, bounds) {
  const {position, skinIndex, skinWeight} = mesh.geometry.attributes;
  const {bones, boneInverses} = mesh.skeleton;
  const matrices = new Array(bones.length);
  const vertex = new THREE.Vector3(), base = new THREE.Vector3(), transformed = new THREE.Vector3();
  const indices = new THREE.Vector4(), weights = new THREE.Vector4();
  bounds.makeEmpty();

  for (let i = 0; i < position.count; i++) {
    // Use Three's own morph implementation (absolute/relative, normalized or
    // interleaved attributes). Same floating-point evaluation order as r160.
    THREE.Mesh.prototype.getVertexPosition.call(mesh, i, vertex);
    indices.fromBufferAttribute(skinIndex, i);
    weights.fromBufferAttribute(skinWeight, i);
    base.copy(vertex).applyMatrix4(mesh.bindMatrix);
    vertex.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const weight = weights.getComponent(k);
      if (weight === 0) continue;
      const j = indices.getComponent(k);
      const matrix = matrices[j] ??= new THREE.Matrix4().multiplyMatrices(bones[j].matrixWorld, boneInverses[j]);
      vertex.addScaledVector(transformed.copy(base).applyMatrix4(matrix), weight);
    }
    bounds.expandByPoint(vertex.applyMatrix4(mesh.bindMatrixInverse));
  }
}
