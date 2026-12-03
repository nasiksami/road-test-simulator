import * as THREE from 'three';

/* Number plates, drawn here: a plain white plate with a thin dark border and dark characters.
   Deliberately generic: no province or state name, no slogan, no real plate design. */

const W = 512;
const H = 256;

export function plateTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('No 2D canvas');
  g.fillStyle = '#f2f2ee';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = '#2a2d33';
  g.lineWidth = 8;
  g.strokeRect(12, 12, W - 24, H - 24);
  // Two bolt holes, as on a real plate.
  g.fillStyle = '#b9bcc0';
  for (const x of [W * 0.25, W * 0.75]) {
    g.beginPath();
    g.arc(x, 34, 7, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#1d2026';
  g.font = 'bold 128px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, W / 2, H / 2 + 14, W - 60);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;   // the model's texture coordinates run down the picture, as glTF's do
  texture.anisotropy = 4;
  return texture;
}
