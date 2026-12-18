/**
 * The dice tray, built from the Rookie Quest Keeper logo: a hexagon standing
 * on its point (like the RQK badge), with a raised ember rim the dice bang
 * off and the badge itself printed on the floor.
 *
 * The camera never moves between throws: every roll is seen in the same
 * tray, from the same place, whether it is one d20 or a pool of eight.
 *
 * Only the look lives here, plus the wall geometry the physics shares
 * (hexWallPlanes). Nothing reads or changes the result.
 */

import {
  CircleGeometry,
  Color,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Shape,
  SRGBColorSpace,
  TextureLoader,
} from 'three';

/** Distance from the tray's centre to the middle of each inner wall. */
export const TRAY_APOTHEM = 3.5;
/** Distance from the centre to each inner corner. */
export const TRAY_CORNER = TRAY_APOTHEM / Math.cos(Math.PI / 6);
/** How tall and thick the rim is drawn. The physics walls run higher. */
export const RIM_HEIGHT = 1.15;
export const RIM_THICKNESS = 0.5;

export const TRAY_LOGO_URL = '/brand/rqk-symbol.png';
const LOGO_ASPECT = 48 / 56; // width / height of rqk-symbol.png (the flying-pennant K)
/** How strongly the badge shows on the floor: clear, but quieter than the dice. */
export const TRAY_LOGO_OPACITY = 0.55;

/**
 * The six inner walls of a pointy-topped hexagon (corners at the back and
 * front, flat walls left and right), as { position, normal } in the floor
 * plane, with normals pointing into the tray.
 */
export function hexWallPlanes(apothem = TRAY_APOTHEM) {
  return Array.from({ length: 6 }, (_, k) => {
    const angle = (k * Math.PI) / 3; // 0 = the right-hand wall
    const out = [Math.cos(angle), 0, Math.sin(angle)];
    return {
      position: out.map((value) => value * apothem),
      normal: out.map((value) => -value),
    };
  });
}

/** True when a point on the floor lies inside the tray by at least `margin`. */
export function insideTray([x, , z], margin = 0, apothem = TRAY_APOTHEM) {
  return hexWallPlanes(apothem).every(({ position, normal }) => (
    (x - position[0]) * normal[0] + (z - position[2]) * normal[2] >= margin
  ));
}

/**
 * The one fixed view of the tray, fitted to the canvas so the whole tray and
 * its rim are always in frame. `scale` pulls back further for the hexagon
 * window, as the old per-throw framing did.
 */
export function trayFraming(fovDegrees, aspect = 1, scale = 1) {
  const ELEVATION = 72.5 * (Math.PI / 180);
  const halfWidth = TRAY_APOTHEM + RIM_THICKNESS + 0.12;
  // Front to back is corner to corner; seen from above at a slant it is a
  // little shorter on screen, but the near rim also rises towards the lens.
  const halfDepth = (TRAY_CORNER + RIM_THICKNESS) * Math.sin(ELEVATION) + RIM_HEIGHT * Math.cos(ELEVATION) + 0.12;
  const tanHalf = Math.tan((fovDegrees / 2) * (Math.PI / 180));
  // The near rim sits closer to the lens than the middle, so it looks wider
  // than its true size: a little extra room keeps it inside the frame.
  const NEAR_RIM = 1.06;
  const distance = Math.max(halfDepth / tanHalf, (halfWidth * NEAR_RIM) / (tanHalf * Math.max(0.3, aspect || 1))) * scale;
  return {
    position: [0, distance * Math.sin(ELEVATION), distance * Math.cos(ELEVATION)],
    target: [0, 0, 0],
  };
}

function hexShape(cornerRadius) {
  const shape = new Shape();
  for (let k = 0; k < 6; k += 1) {
    // Corners sit between the walls: at 30 degrees, 90 degrees, ...
    const angle = Math.PI / 6 + (k * Math.PI) / 3;
    const x = Math.cos(angle) * cornerRadius;
    const y = Math.sin(angle) * cornerRadius;
    if (k === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

/**
 * Build the tray's meshes. Returns { group, dispose }. The badge appears
 * once its image loads; if it fails the tray is simply plain.
 */
export function buildLogoTray({ loadLogo = true } = {}) {
  const group = new Group();
  group.name = 'rqk-logo-tray';
  const disposables = [];
  const keep = (thing) => { disposables.push(thing); return thing; };

  // The floor: matt black, like the badge's field, catching the dice's shadows.
  const floorGeometry = keep(new CircleGeometry(TRAY_CORNER + 0.02, 6));
  floorGeometry.rotateZ(Math.PI / 6);
  floorGeometry.rotateX(-Math.PI / 2);
  const floor = new Mesh(floorGeometry, keep(new MeshStandardMaterial({ color: new Color('#141416'), roughness: 0.92, metalness: 0 })));
  floor.receiveShadow = true;
  floor.name = 'tray-floor';
  group.add(floor);

  // The rim: a hexagonal ring in the badge's ember, rounded on top.
  const outer = hexShape(TRAY_CORNER + RIM_THICKNESS / Math.cos(Math.PI / 6));
  outer.holes.push(hexShape(TRAY_CORNER));
  const rimGeometry = keep(new ExtrudeGeometry(outer, {
    depth: RIM_HEIGHT - 0.12,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.08,
    bevelSegments: 3,
    curveSegments: 1,
  }));
  rimGeometry.rotateX(-Math.PI / 2);
  const rim = new Mesh(rimGeometry, keep(new MeshPhysicalMaterial({
    color: new Color('#E0782A'),
    metalness: 0.55,
    roughness: 0.32,
    clearcoat: 0.6,
    clearcoatRoughness: 0.25,
  })));
  rim.castShadow = true;
  rim.receiveShadow = true;
  rim.name = 'tray-rim';
  group.add(rim);

  // The logo (the flying-pennant K), printed on the floor just above it. The
  // image is a rectangle, so it is kept small enough for its corners to stay inside
  // the hexagon (they touch the walls at about 1.41 x TRAY_CORNER).
  const logoHeight = TRAY_CORNER * 1.2;
  const logoMaterial = keep(new MeshBasicMaterial({ transparent: true, opacity: TRAY_LOGO_OPACITY, depthWrite: false, toneMapped: false }));
  const logoGeometry = keep(new PlaneGeometry(logoHeight * LOGO_ASPECT, logoHeight));
  const logo = new Mesh(logoGeometry, logoMaterial);
  logo.rotation.x = -Math.PI / 2;
  logo.position.y = 0.004;
  logo.visible = false;
  logo.name = 'tray-logo';
  group.add(logo);

  let disposed = false;
  if (loadLogo) {
    try {
      new TextureLoader().load(TRAY_LOGO_URL, (texture) => {
        if (disposed) { texture.dispose(); return; }
        texture.colorSpace = SRGBColorSpace;
        keep(texture);
        logoMaterial.map = texture;
        logoMaterial.needsUpdate = true;
        logo.visible = true;
      }, undefined, () => {});
    } catch (error) {
      // No image loader (tests, very old browsers): a plain tray is fine.
    }
  }

  return {
    group,
    dispose() {
      disposed = true;
      disposables.forEach((thing) => thing.dispose?.());
    },
  };
}
