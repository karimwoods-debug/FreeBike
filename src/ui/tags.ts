import * as THREE from 'three';
import type { Game } from '../game';

/** Friends' names floating over their riders. */
export class NameTags {
  private tags = new Map<string, HTMLElement>();
  private at = new THREE.Vector3();

  constructor(private box: HTMLElement) {
    box.replaceChildren();
  }

  update(game: Game) {
    const { clientWidth: w, clientHeight: h } = this.box;
    for (const [uid, el] of this.tags) {
      if (game.peers.has(uid)) continue;
      el.remove();
      this.tags.delete(uid);
    }
    for (const [uid, p] of game.peers) {
      let el = this.tags.get(uid);
      if (!el) {
        el = document.createElement('div');
        this.box.append(el);
        this.tags.set(uid, el);
      }
      if (el.textContent !== p.name) el.textContent = p.name;
      this.at.copy(p.model.root.position);
      this.at.y += 2.05;
      const far = this.at.distanceTo(game.camera.position);
      this.at.project(game.camera);
      const show = p.here && this.at.z < 1 && far < 160 && Math.abs(this.at.x) < 1.1;
      el.style.display = show ? '' : 'none';
      if (!show) continue;
      const scale = Math.min(1, Math.max(0.65, 14 / far));
      el.style.transform = `translate(${(((this.at.x + 1) / 2) * w).toFixed(1)}px, ${(((1 - this.at.y) / 2) * h).toFixed(1)}px) translate(-50%, -100%) scale(${scale.toFixed(2)})`;
      el.style.opacity = String(Math.min(1, (160 - far) / 50));
    }
  }
}
