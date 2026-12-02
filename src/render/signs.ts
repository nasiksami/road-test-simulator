import * as THREE from 'three';
import type { SignKind, WorldSign } from '../world/types';
import { lam, put } from './helpers';

/* Signs are drawn on canvases, so they need no image files (nothing to record in ASSETS.md).
   Generic Canadian-style shapes drawn from scratch. */

const BACK = '#8a9096';
const INK = '#111';
const POLE_CLEARANCE = 2.2; // m from the ground to the bottom of the sign

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

function text(g: CanvasRenderingContext2D, str: string, size: number, y: number, color: string, cx: number): void {
  g.fillStyle = color;
  g.font = `bold ${size}px Arial, Helvetica, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(str, cx, y);
}

function outline(g: CanvasRenderingContext2D): void {
  g.lineWidth = 6;
  g.strokeStyle = INK;
  g.stroke();
}

function signTexture(kind: SignKind, back: boolean): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  const size: Record<SignKind, [number, number]> = { stop: [256, 256], max50: [192, 256], school: [192, 352] };
  [cv.width, cv.height] = size[kind];
  const g = cv.getContext('2d');
  if (!g) throw new Error('2D canvas is not available for sign textures');

  if (kind === 'stop') {
    const octagon = (r: number): void => {
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = ((22.5 + 45 * i) * Math.PI) / 180;
        const px = 128 + r * Math.cos(a), py = 128 + r * Math.sin(a);
        if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.closePath();
    };
    octagon(124);
    g.fillStyle = back ? BACK : '#ffffff';
    g.fill();
    if (!back) {
      octagon(110);
      g.fillStyle = '#c4161c';
      g.fill();
      text(g, 'STOP', 80, 132, '#ffffff', 128);
    }
  } else if (kind === 'max50') {
    roundRect(g, 3, 3, 186, 250, 14);
    g.fillStyle = back ? BACK : '#ffffff';
    g.fill();
    if (!back) {
      outline(g);
      text(g, 'MAXIMUM', 30, 50, INK, 96);
      text(g, '50', 132, 160, INK, 96);
    }
  } else {
    roundRect(g, 3, 3, 186, 146, 14);
    g.fillStyle = back ? BACK : '#c8e619';
    g.fill();
    if (!back) {
      outline(g);
      text(g, 'SCHOOL', 36, 54, INK, 96);
      text(g, 'ZONE', 36, 100, INK, 96);
    }
    roundRect(g, 3, 158, 186, 190, 14);
    g.fillStyle = back ? BACK : '#ffffff';
    g.fill();
    if (!back) {
      outline(g);
      text(g, 'MAXIMUM', 28, 194, INK, 96);
      text(g, '30', 112, 280, INK, 96);
    }
  }
  const texture = new THREE.CanvasTexture(cv);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function addSign(scene: THREE.Object3D, sign: WorldSign): void {
  const { width: w, height: h } = sign;
  const grp = new THREE.Group();
  const poleHeight = POLE_CLEARANCE + h;
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, poleHeight, 8), lam(0x7d8388, 0.5, 0.6)), 0, poleHeight / 2, 0, grp);
  const face = (back: boolean): THREE.Mesh =>
    new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: signTexture(sign.kind, back), alphaTest: 0.5, roughness: 0.6, metalness: 0 }));
  put(face(false), 0, POLE_CLEARANCE + h / 2, 0.06, grp);
  const rear = put(face(true), 0, POLE_CLEARANCE + h / 2, -0.06, grp);
  rear.rotation.y = Math.PI;
  grp.position.set(sign.x, 0, sign.z);
  if (!sign.faceSouth) grp.rotation.y = Math.PI;
  scene.add(grp);
}
