import { ITEMS, buy, equip, item, perkText, saveGarage, type Garage, type ItemKind, type ShopItem } from '../shop';
import type { RiderLook } from '../world/rider';
import type { Stage, StageView } from './stage';

const CATS: [ItemKind, string][] = [['bike', 'Bikes'], ['wheels', 'Wheels'], ['helmet', 'Helmets'], ['kit', 'Kits']];
const VIEW: Record<ItemKind, StageView> = { bike: 'bike', wheels: 'wheels', helmet: 'helmet', kit: 'kit' };
const COG = '<svg class="cog"><use href="#cog" /></svg>';
const $ = (id: string) => document.getElementById(id)!;
export const fmtCredits = (n: number) => n.toLocaleString('en-US');

/** What the rider looks like with the equipped gear, plus an optional item being tried on. */
export function lookOf(g: Garage, jersey: string, tryOn?: ShopItem): RiderLook {
  const e = { ...g.equipped };
  if (tryOn) e[tryOn.kind] = tryOn.id;
  // A new bike is shown as it comes, on its own wheels.
  if (tryOn?.kind === 'bike' && tryOn.id !== g.equipped.bike) e.wheels = 'stock';
  return { ...e, jersey, paint: g.paint[e.bike] ?? 0 };
}

/** Shop UI: item grid in the sheet, the selected item live on the stage. */
export class GarageUI {
  private cat: ItemKind = 'bike';
  private selected: ShopItem;
  private open = false;
  private thumbs = new Map<string, string>();
  private thumbJob = 0;

  constructor(
    private garage: Garage,
    private stage: Stage,
    private jersey: { get(): string; set(v: string): void },
    private onChange: () => void,
  ) {
    this.selected = item(garage.equipped.bike);
  }

  /** The Garage tab opened or closed. */
  setOpen(open: boolean) {
    this.open = open;
    this.selected = item(this.garage.equipped[this.cat]);
    this.render();
  }

  render() {
    const g = this.garage;
    $('credits').textContent = fmtCredits(g.credits);
    if (this.open) {
      this.stage.show(lookOf(g, this.jersey.get(), this.selected), VIEW[this.cat]);
      this.renderList();
      this.renderSelected();
    } else {
      this.stage.show(lookOf(g, this.jersey.get()), 'hero');
      this.renderHero();
    }
    this.stage.inset = { top: document.querySelector<HTMLElement>('.topbar')!.offsetHeight, bottom: $('stage-info').offsetHeight - 26 };
  }

  private renderHero() {
    const g = this.garage;
    const bike = item(g.equipped.bike);
    const next = ITEMS.filter((i) => i.kind === 'bike' && !g.owned.includes(i.id)).sort((a, b) => a.price - b.price)[0];
    const pct = next ? Math.min(100, Math.round((g.credits / next.price) * 100)) : 0;
    $('stage-info').innerHTML = `<h2>${bike.name}</h2>${perks(bike)}${
      next
        ? `<div class="goal">${pct >= 100 ? `You can afford the ${next.name}!` : `${fmtCredits(next.price - g.credits)} credits to the ${next.name}`}<div class="bar"><i style="width:${pct}%"></i></div></div>`
        : ''
    }`;
  }

  private renderList() {
    const g = this.garage;
    const cats = $('shop-cats');
    cats.innerHTML = '';
    for (const [id, name] of CATS) {
      const b = document.createElement('button');
      b.textContent = name;
      b.className = id === this.cat ? 'selected' : '';
      b.onclick = () => {
        this.cat = id;
        this.selected = item(g.equipped[id]);
        this.render();
      };
      cats.append(b);
    }
    const list = $('shop-list');
    list.innerHTML = '';
    const missing: [ShopItem, HTMLImageElement, string][] = [];
    for (const it of ITEMS.filter((i) => i.kind === this.cat)) {
      const b = document.createElement('button');
      b.className = `shop-item${it === this.selected ? ' selected' : ''}`;
      b.dataset.id = it.id;
      const state = g.equipped[it.kind] === it.id
        ? '<span class="on">Equipped</span>'
        : g.owned.includes(it.id)
          ? '<span>Owned</span>'
          : `<span class="price${g.credits < it.price ? ' far' : ''}">${COG} ${fmtCredits(it.price)}</span>`;
      b.innerHTML = `<img class="thumb" alt=""><b>${it.name}</b>${state}`;
      const img = b.querySelector('img')!;
      const look = lookOf(g, this.jersey.get(), it);
      const key = `${it.id}:${JSON.stringify(look)}`;
      const have = this.thumbs.get(key);
      if (have) img.src = have;
      else missing.push([it, img, key]);
      b.onclick = () => {
        this.selected = it;
        this.render();
      };
      list.append(b);
    }
    // Pictures are rendered from the real models, one per frame so the menu stays smooth.
    const job = ++this.thumbJob;
    const next = () => {
      if (job !== this.thumbJob || !this.open) return;
      const m = missing.shift();
      if (!m) return;
      const url = this.stage.thumbnail(lookOf(g, this.jersey.get(), m[0]), VIEW[m[0].kind]);
      if (url) {
        this.thumbs.set(m[2], url);
        m[1].src = url;
      } else missing.unshift(m); // models still loading
      setTimeout(next, url ? 16 : 150);
    };
    next();
  }

  private renderSelected() {
    const g = this.garage;
    const it = this.selected;
    const owned = g.owned.includes(it.id);
    const on = g.equipped[it.kind] === it.id;
    const el = $('stage-info');
    el.innerHTML = `<h2>${it.name}</h2><p>${it.blurb}</p>${perks(it)}<div class="stage-actions"></div>`;
    const act = el.querySelector('.stage-actions')!;
    if (!on) {
      const b = document.createElement('button');
      b.id = 'shop-action';
      b.className = `btn ${owned ? 'primary' : 'buy'}`;
      if (owned) b.textContent = 'Use this';
      else if (g.credits >= it.price) b.innerHTML = `Buy for ${COG} ${fmtCredits(it.price)}`;
      else {
        b.innerHTML = `${COG} ${fmtCredits(it.price - g.credits)} more to go`;
        b.disabled = true;
      }
      b.onclick = () => {
        const bought = !owned && buy(g, it.id) === 'ok';
        if (owned) equip(g, it.id);
        this.changed();
        if (bought) {
          const chip = $('credits-chip');
          chip.classList.remove('bump');
          void chip.offsetWidth;
          chip.classList.add('bump');
        }
      };
      act.append(b);
    }
    if (it.kind === 'bike' && owned) {
      const sw = document.createElement('div');
      sw.className = 'swatches';
      it.paints!.forEach(([a, c], i) => {
        const b = document.createElement('button');
        b.className = `swatch${(g.paint[it.id] ?? 0) === i ? ' selected' : ''}`;
        b.title = `Paint ${i + 1}`;
        b.innerHTML = `<i style="background:linear-gradient(135deg, ${a} 55%, ${c} 55%)"></i>`;
        b.onclick = () => {
          g.paint[it.id] = i;
          this.changed();
        };
        sw.append(b);
      });
      act.append(sw);
    }
    if (it.id === 'club') {
      const l = document.createElement('label');
      l.className = 'kit-colour';
      l.innerHTML = '<input type="color"> Jersey colour';
      const input = l.querySelector('input')!;
      input.value = this.jersey.get();
      input.onchange = () => {
        this.jersey.set(input.value);
        this.changed();
      };
      act.append(l);
    }
  }

  private changed() {
    saveGarage(this.garage);
    this.onChange();
    this.render();
  }
}

function perks(it: ShopItem) {
  const p = perkText(it.perks);
  return p.length ? `<div class="perks">${p.map((x) => `<span>${x}</span>`).join('')}</div>` : '';
}
