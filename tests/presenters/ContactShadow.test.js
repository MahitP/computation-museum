import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ContactShadow, CONTACT, contactShadowOpacity } from '../../src/world/build/ContactShadow.js';
import { Quality, TIER_SETTINGS } from '../../src/core/Quality.js';

/** World-space normal of the blob's face: its local +Y after the mesh rotation. */
const faceNormal = (cs) => new THREE.Vector3(0, 1, 0).applyQuaternion(cs.object3D.quaternion);

describe('ContactShadow', () => {
  it('builds one flat, transparent, non-writing, offset quad drawn after the opaque pass', () => {
    const cs = new ContactShadow({ quality: new Quality('medium') });
    const mesh = cs.object3D;
    expect(mesh.isMesh).toBe(true);
    expect(mesh.name).toBe('contactShadow');
    expect(mesh.renderOrder).toBe(2);
    expect(mesh.castShadow).toBe(false);
    const m = mesh.material;
    expect(m.isMeshBasicMaterial).toBe(true);
    expect(m.color.getHex()).toBe(0x000000);
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
    expect([m.polygonOffset, m.polygonOffsetFactor, m.polygonOffsetUnits]).toEqual([true, -1, -1]);
    expect(m.alphaMap.colorSpace).toBe(THREE.NoColorSpace);
    expect(m.alphaMap.image.width).toBe(CONTACT.TEXTURE_PX);

    // The geometry already lies flat, facing up, at the documented size.
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox;
    expect(box.max.x - box.min.x).toBeCloseTo(CONTACT.SIZE, 6);
    expect(box.max.z - box.min.z).toBeCloseTo(CONTACT.SIZE, 6);
    expect(box.max.y - box.min.y).toBeCloseTo(0, 9);
    expect(mesh.geometry.attributes.normal.getY(0)).toBeCloseTo(1, 9);
    cs.dispose();
  });

  it('stays hidden until it is first placed', () => {
    const cs = new ContactShadow({ quality: new Quality('low') });
    expect(cs.object3D.visible).toBe(false);
    cs.place({ x: 2, y: 0, z: -3 }, { x: 0, y: 1, z: 0 }, 0);
    expect(cs.object3D.visible).toBe(true);
    cs.dispose();
  });

  it('sits on the ground point, lifted along the normal, full size and full strength when standing', () => {
    const cs = new ContactShadow({ quality: new Quality('low') });
    cs.place({ x: 4, y: 3, z: -16 }, { x: 0, y: 1, z: 0 }, 0);
    const p = cs.object3D.position;
    expect([p.x, p.y, p.z]).toEqual([4, 3 + CONTACT.LIFT, -16]);
    expect(cs.object3D.scale.x).toBe(1);
    expect(cs.object3D.scale.z).toBe(1);
    expect(cs.material.opacity).toBe(cs.baseOpacity);
    cs.dispose();
  });

  it('tilts to lie on a ramp', () => {
    // The mezzanine ramp climbs at about 19.4 degrees.
    const slope = THREE.MathUtils.degToRad(19.44);
    const n = new THREE.Vector3(0, Math.cos(slope), -Math.sin(slope));
    const cs = new ContactShadow({ quality: new Quality('medium') });
    cs.place({ x: 0, y: 1, z: 0 }, n, 0);
    expect(faceNormal(cs).distanceTo(n)).toBeLessThan(1e-9);
    expect(cs.object3D.position.clone().sub(new THREE.Vector3(0, 1, 0)).length()).toBeCloseTo(CONTACT.LIFT, 12);
    cs.dispose();
  });

  it('treats a missing or degenerate normal as flat ground', () => {
    const cs = new ContactShadow({ quality: new Quality('medium') });
    cs.place({ x: 0, y: 0, z: 0 }, null, 0);
    expect(faceNormal(cs).y).toBeCloseTo(1, 12);
    cs.place({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 0);
    expect(faceNormal(cs).y).toBeCloseTo(1, 12);
    cs.dispose();
  });

  it('fades and tightens as the body leaves the ground, and hides at the top of the fade', () => {
    const cs = new ContactShadow({ quality: new Quality('medium') });
    cs.place({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0.6);
    expect(cs.material.opacity).toBeCloseTo(contactShadowOpacity(cs.baseOpacity, 0.6), 12);
    expect(cs.object3D.scale.x).toBeLessThan(1);
    expect(cs.object3D.visible).toBe(true);
    cs.place({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, CONTACT.FADE_H);
    expect(cs.object3D.visible).toBe(false);
    cs.place({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0);
    expect(cs.object3D.visible).toBe(true);
    cs.dispose();
  });

  it('hides when there is no ground under the body', () => {
    const cs = new ContactShadow({ quality: new Quality('medium') });
    cs.place({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0);
    cs.place(null, null, 0);
    expect(cs.object3D.visible).toBe(false);
    cs.dispose();
  });

  it('can be hidden with the body and shown again without re-placing', () => {
    const cs = new ContactShadow({ quality: new Quality('medium') });
    cs.place({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0);
    cs.setVisible(false);
    expect(cs.object3D.visible).toBe(false);
    cs.place({ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0);
    expect(cs.object3D.visible).toBe(false);
    cs.setVisible(true);
    expect(cs.object3D.visible).toBe(true);
    cs.dispose();
  });

  it('takes its strength from the tier, and follows tier changes', () => {
    const quality = new Quality('low');
    const cs = new ContactShadow({ quality });
    const lowBase = cs.baseOpacity;
    cs.place({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0);
    quality.setTier('medium');
    // With a real sun shadow underneath, the blob only adds the contact term.
    expect(cs.baseOpacity).toBeLessThan(lowBase);
    expect(cs.material.opacity).toBe(cs.baseOpacity);
    // Unconditional now that every tier defines the key.
    expect(lowBase).toBe(TIER_SETTINGS.low.contactShadowOpacity);
    expect(cs.baseOpacity).toBe(TIER_SETTINGS.medium.contactShadowOpacity);
    cs.dispose();
  });

  it('works without a quality object', () => {
    const cs = new ContactShadow();
    cs.place({ x: 0, y: 0, z: 0 }, null, 0);
    expect(cs.material.opacity).toBeGreaterThan(0);
    cs.dispose();
  });

  it('unsubscribes, leaves its parent and frees its GPU resources on dispose', () => {
    const quality = new Quality('medium');
    const before = quality.onChange.count;
    const cs = new ContactShadow({ quality });
    expect(quality.onChange.count).toBe(before + 1);
    const scene = new THREE.Scene();
    scene.add(cs.object3D);
    const disposed = [];
    cs.object3D.geometry.addEventListener('dispose', () => disposed.push('geometry'));
    cs.material.addEventListener('dispose', () => disposed.push('material'));
    cs.texture.addEventListener('dispose', () => disposed.push('texture'));
    cs.dispose();
    expect(quality.onChange.count).toBe(before);
    expect(cs.object3D.parent).toBeNull();
    expect(disposed.sort()).toEqual(['geometry', 'material', 'texture']);
    // A second dispose is harmless.
    expect(() => cs.dispose()).not.toThrow();
  });
});
