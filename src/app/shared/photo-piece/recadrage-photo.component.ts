import {
  AfterViewInit, Component, ElementRef, EventEmitter, HostListener, Input, OnChanges, OnDestroy, Output, SimpleChanges, ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { canvasVersBlob, libererCanvas } from '../../core/utils/image-compression';

/** Type de document ciblé pour le cadrage guidé. */
export type ModeCadrage = 'carte' | 'ticket';

/** Rectangle normalisé en coordonnées [0..1] relatives à l'image naturelle. */
export interface ZoneNormalisee {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Boite {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Poignee = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e';

const TAILLE_MIN = 0.12;
const MAX_DIMENSION_SORTIE = 2400;

/**
 * Écran de confirmation et recadrage tactile d'une photo (carte d'assuré ou ticket de caisse).
 *
 * - Initialise la zone de découpe sur le cadre de visée (ou au centre selon le format).
 * - Permet d'ajuster les 4 coins, les 4 bords ou de déplacer le rectangle au doigt.
 * - Exporte uniquement la zone sélectionnée en JPEG, puis libère la mémoire immédiatement.
 */
@Component({
  selector: 'app-recadrage-photo',
  standalone: true,
  imports: [CommonModule, MatIconModule, MatProgressSpinnerModule],
  template: `
    <div class="rc">
      <div class="rc-haut">
        <span class="rc-titre">Recadrer — {{ libelle }}</span>
        <button type="button" class="rc-rond" (click)="annuler.emit()" aria-label="Fermer">
          <mat-icon>close</mat-icon>
        </button>
      </div>

      <div class="rc-scene" #scene>
        <img *ngIf="urlImage" #img class="rc-img" [src]="urlImage" [alt]="libelle"
             draggable="false" (load)="surImageChargee()">

        <div *ngIf="pret && boiteAffichage as b" class="rc-calque"
             (pointermove)="deplacer($event)"
             (pointerup)="terminer($event)"
             (pointercancel)="terminer($event)">
          <!-- Zone sélectionnée : l'extérieur est assombri par box-shadow -->
          <div class="rc-zone"
               [class.active]="action !== null"
               [style.left.px]="b.x" [style.top.px]="b.y"
               [style.width.px]="b.w" [style.height.px]="b.h"
               (pointerdown)="demarrer($event, 'move')">
            <div class="rc-grille" aria-hidden="true">
              <span></span><span></span><span></span><span></span>
            </div>

            <!-- 4 coins (zone tactile 44×44 px) -->
            <button type="button" class="rc-coin nw" aria-label="Ajuster le coin haut gauche"
                    (pointerdown)="demarrer($event, 'nw')"><span></span></button>
            <button type="button" class="rc-coin ne" aria-label="Ajuster le coin haut droit"
                    (pointerdown)="demarrer($event, 'ne')"><span></span></button>
            <button type="button" class="rc-coin sw" aria-label="Ajuster le coin bas gauche"
                    (pointerdown)="demarrer($event, 'sw')"><span></span></button>
            <button type="button" class="rc-coin se" aria-label="Ajuster le coin bas droit"
                    (pointerdown)="demarrer($event, 'se')"><span></span></button>

            <!-- 4 bords (pratique pour ajuster la hauteur d'un ticket) -->
            <span class="rc-bord n" (pointerdown)="demarrer($event, 'n')"></span>
            <span class="rc-bord s" (pointerdown)="demarrer($event, 's')"></span>
            <span class="rc-bord w" (pointerdown)="demarrer($event, 'w')"></span>
            <span class="rc-bord e" (pointerdown)="demarrer($event, 'e')"></span>
          </div>
        </div>

        <div *ngIf="!pret" class="rc-chargement">
          <mat-spinner diameter="32"></mat-spinner>
        </div>
      </div>

      <div class="rc-bas">
        <p class="rc-aide">
          Ajustez les coins ou les bords pour cibler uniquement {{ cibleRecadrage }}.
        </p>
        <div class="rc-actions">
          <button type="button" class="rc-btn secondaire" [disabled]="exportEnCours" (click)="reprendre.emit()">
            <mat-icon>refresh</mat-icon>
            <span>Reprendre</span>
          </button>
          <button type="button" class="rc-btn secondaire" [disabled]="!pret || exportEnCours"
                  (click)="basculerTout()">
            <mat-icon>{{ estTout ? 'crop' : 'fit_screen' }}</mat-icon>
            <span>{{ estTout ? 'Recadrer' : 'Tout' }}</span>
          </button>
          <button type="button" class="rc-btn primaire" [disabled]="!pret || exportEnCours"
                  (click)="confirmer()">
            <mat-spinner *ngIf="exportEnCours" diameter="18"></mat-spinner>
            <mat-icon *ngIf="!exportEnCours">check</mat-icon>
            <span>{{ exportEnCours ? 'Envoi…' : 'Valider' }}</span>
          </button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; width: 100%; height: 100%; }
    .rc {
      position: relative; display: flex; flex-direction: column;
      width: 100%; height: 100%; background: #000; color: #fff;
      overflow: hidden; user-select: none; -webkit-user-select: none;
      -webkit-touch-callout: none;
    }

    .rc-haut {
      flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: max(12px, env(safe-area-inset-top)) 16px 12px;
      background: rgba(0, 0, 0, 0.85); z-index: 5;
    }
    .rc-titre { font-weight: 700; font-size: 16px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rc-rond {
      width: 44px; height: 44px; border: none; border-radius: 50%; cursor: pointer; flex: 0 0 auto;
      display: inline-flex; align-items: center; justify-content: center;
      background: rgba(255, 255, 255, 0.16); color: #fff; touch-action: manipulation;
    }
    .rc-rond:active { transform: scale(0.94); }

    .rc-scene {
      position: relative; flex: 1 1 auto; min-height: 0; overflow: hidden;
      background: #0a0a0a; touch-action: none;
    }
    .rc-img {
      position: absolute; inset: 0; width: 100%; height: 100%;
      object-fit: contain; pointer-events: none;
    }
    .rc-calque {
      position: absolute; inset: 0; overflow: hidden; touch-action: none;
    }
    .rc-chargement {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    }

    .rc-zone {
      position: absolute; box-sizing: border-box;
      border: 2px solid rgba(255, 255, 255, 0.95);
      border-radius: 4px;
      box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.62);
      cursor: move; touch-action: none;
    }
    .rc-zone.active { border-color: #34d399; }

    .rc-grille { position: absolute; inset: 0; pointer-events: none; opacity: 0; transition: opacity .15s; }
    .rc-zone.active .rc-grille { opacity: 1; }
    .rc-grille span { position: absolute; background: rgba(255, 255, 255, 0.35); }
    .rc-grille span:nth-child(1) { top: 33.33%; left: 0; right: 0; height: 1px; }
    .rc-grille span:nth-child(2) { top: 66.66%; left: 0; right: 0; height: 1px; }
    .rc-grille span:nth-child(3) { left: 33.33%; top: 0; bottom: 0; width: 1px; }
    .rc-grille span:nth-child(4) { left: 66.66%; top: 0; bottom: 0; width: 1px; }

    /* Coins : grande zone tactile invisible (44×44) + équerre nette visible */
    .rc-coin {
      position: absolute; width: 44px; height: 44px; padding: 0; border: 0;
      background: transparent; cursor: pointer; touch-action: none; z-index: 3;
      display: flex; align-items: center; justify-content: center;
    }
    .rc-coin span {
      display: block; width: 20px; height: 20px; border: 0 solid #34d399;
      pointer-events: none;
    }
    .rc-coin.nw { top: -22px; left: -22px; cursor: nwse-resize; }
    .rc-coin.nw span { border-top-width: 4px; border-left-width: 4px; transform: translate(8px, 8px); border-top-left-radius: 3px; }
    .rc-coin.ne { top: -22px; right: -22px; cursor: nesw-resize; }
    .rc-coin.ne span { border-top-width: 4px; border-right-width: 4px; transform: translate(-8px, 8px); border-top-right-radius: 3px; }
    .rc-coin.sw { bottom: -22px; left: -22px; cursor: nesw-resize; }
    .rc-coin.sw span { border-bottom-width: 4px; border-left-width: 4px; transform: translate(8px, -8px); border-bottom-left-radius: 3px; }
    .rc-coin.se { bottom: -22px; right: -22px; cursor: nwse-resize; }
    .rc-coin.se span { border-bottom-width: 4px; border-right-width: 4px; transform: translate(-8px, -8px); border-bottom-right-radius: 3px; }

    /* Bords : zone tactile de 28 px pour glisser facilement un côté */
    .rc-bord { position: absolute; z-index: 2; touch-action: none; }
    .rc-bord.n { top: -14px; left: 22px; right: 22px; height: 28px; cursor: ns-resize; }
    .rc-bord.s { bottom: -14px; left: 22px; right: 22px; height: 28px; cursor: ns-resize; }
    .rc-bord.w { left: -14px; top: 22px; bottom: 22px; width: 28px; cursor: ew-resize; }
    .rc-bord.e { right: -14px; top: 22px; bottom: 22px; width: 28px; cursor: ew-resize; }

    .rc-bas {
      flex: 0 0 auto; display: flex; flex-direction: column; gap: 10px;
      padding: 12px 16px max(16px, env(safe-area-inset-bottom));
      background: rgba(0, 0, 0, 0.9); z-index: 5;
    }
    .rc-aide { margin: 0; font-size: 12.5px; color: rgba(255, 255, 255, 0.8); text-align: center; line-height: 1.35; }
    .rc-actions { display: flex; align-items: center; justify-content: center; gap: 10px; }
    .rc-btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      min-height: 46px; padding: 0 16px; border-radius: 12px; border: 1px solid transparent;
      font-size: 14px; font-weight: 700; cursor: pointer; touch-action: manipulation;
      transition: transform .1s ease, opacity .15s ease;
    }
    .rc-btn:active:not(:disabled) { transform: scale(0.96); }
    .rc-btn:disabled { opacity: 0.5; cursor: default; }
    .rc-btn.secondaire {
      background: rgba(255, 255, 255, 0.14); color: #fff; border-color: rgba(255, 255, 255, 0.22);
    }
    .rc-btn.primaire {
      flex: 1 1 auto; max-width: 220px; background: #10b981; color: #fff;
    }
    .rc-btn mat-icon { font-size: 20px; width: 20px; height: 20px; }
  `]
})
export class RecadragePhotoComponent implements AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('scene') sceneRef?: ElementRef<HTMLDivElement>;
  @ViewChild('img') imgRef?: ElementRef<HTMLImageElement>;

  @Input({ required: true }) source!: Blob;
  @Input() mode: ModeCadrage = 'carte';
  @Input() libelle = 'Photo';
  @Input() zoneInitiale?: ZoneNormalisee;

  @Output() valider = new EventEmitter<Blob>();
  @Output() reprendre = new EventEmitter<void>();
  @Output() annuler = new EventEmitter<void>();

  urlImage = '';
  pret = false;
  exportEnCours = false;
  zone: ZoneNormalisee = { x: 0, y: 0, w: 1, h: 1 };
  boiteImage: Boite | null = null;
  action: Poignee | null = null;

  private debutPointer = { x: 0, y: 0 };
  private zoneDebut: ZoneNormalisee = { x: 0, y: 0, w: 1, h: 1 };
  private zoneMemorisee: ZoneNormalisee | null = null;
  private resizeObserver?: ResizeObserver;
  private pointeurActif: number | null = null;

  ngOnChanges(changes: SimpleChanges) {
    if (changes['source'] && this.source) {
      this.libererUrl();
      this.pret = false;
      this.urlImage = URL.createObjectURL(this.source);
    }
  }

  ngAfterViewInit() {
    if (typeof ResizeObserver !== 'undefined' && this.sceneRef) {
      this.resizeObserver = new ResizeObserver(() => this.calculerBoiteImage());
      this.resizeObserver.observe(this.sceneRef.nativeElement);
    }
  }

  ngOnDestroy() {
    this.resizeObserver?.disconnect();
    this.libererUrl();
  }

  @HostListener('window:resize')
  surRedimensionnement() {
    this.calculerBoiteImage();
  }

  get boiteAffichage(): Boite | null {
    if (!this.boiteImage) return null;
    const b = this.boiteImage;
    return {
      x: b.x + this.zone.x * b.w,
      y: b.y + this.zone.y * b.h,
      w: this.zone.w * b.w,
      h: this.zone.h * b.h
    };
  }

  get cibleRecadrage(): string {
    return this.mode === 'ticket' ? 'le ticket de caisse' : "la carte d'assuré";
  }

  get estTout(): boolean {
    return this.zone.x <= 0.01 && this.zone.y <= 0.01 && this.zone.w >= 0.98 && this.zone.h >= 0.98;
  }

  surImageChargee() {
    const img = this.imgRef?.nativeElement;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    this.calculerBoiteImage();
    this.zone = this.zoneInitiale
      ? claperZone(this.zoneInitiale)
      : zoneParDefaut(img.naturalWidth, img.naturalHeight, this.mode);
    this.zoneMemorisee = { ...this.zone };
    this.pret = true;
  }

  basculerTout() {
    if (this.estTout) {
      const img = this.imgRef?.nativeElement;
      if (this.zoneMemorisee && (this.zoneMemorisee.w < 0.98 || this.zoneMemorisee.h < 0.98)) {
        this.zone = { ...this.zoneMemorisee };
      } else if (img) {
        this.zone = zoneParDefaut(img.naturalWidth, img.naturalHeight, this.mode);
      }
    } else {
      this.zoneMemorisee = { ...this.zone };
      this.zone = { x: 0, y: 0, w: 1, h: 1 };
    }
  }

  demarrer(evenement: PointerEvent, poignee: Poignee) {
    if (!this.boiteImage || this.exportEnCours) return;
    evenement.preventDefault();
    evenement.stopPropagation();
    this.action = poignee;
    this.pointeurActif = evenement.pointerId;
    this.debutPointer = { x: evenement.clientX, y: evenement.clientY };
    this.zoneDebut = { ...this.zone };
    const cible = evenement.currentTarget as HTMLElement | null;
    try { cible?.setPointerCapture(evenement.pointerId); } catch { /* fallback événement bulle */ }
  }

  deplacer(evenement: PointerEvent) {
    if (!this.action || !this.boiteImage || this.pointeurActif !== evenement.pointerId) return;
    evenement.preventDefault();
    const dx = (evenement.clientX - this.debutPointer.x) / this.boiteImage.w;
    const dy = (evenement.clientY - this.debutPointer.y) / this.boiteImage.h;
    const d = this.zoneDebut;

    if (this.action === 'move') {
      const x = claper(d.x + dx, 0, 1 - d.w);
      const y = claper(d.y + dy, 0, 1 - d.h);
      this.zone = { x, y, w: d.w, h: d.h };
      return;
    }

    let left = d.x;
    let right = d.x + d.w;
    let top = d.y;
    let bottom = d.y + d.h;

    if (this.action.includes('w')) left = claper(d.x + dx, 0, right - TAILLE_MIN);
    if (this.action.includes('e')) right = claper(d.x + d.w + dx, left + TAILLE_MIN, 1);
    if (this.action.includes('n')) top = claper(d.y + dy, 0, bottom - TAILLE_MIN);
    if (this.action.includes('s')) bottom = claper(d.y + d.h + dy, top + TAILLE_MIN, 1);

    this.zone = { x: left, y: top, w: right - left, h: bottom - top };
  }

  terminer(evenement: PointerEvent) {
    if (this.pointeurActif !== evenement.pointerId) return;
    this.action = null;
    this.pointeurActif = null;
  }

  async confirmer() {
    const img = this.imgRef?.nativeElement;
    if (!img || !img.naturalWidth || !img.naturalHeight || this.exportEnCours) return;
    this.exportEnCours = true;
    const canvas = document.createElement('canvas');
    try {
      const nw = img.naturalWidth;
      const nh = img.naturalHeight;
      const sx = Math.max(0, Math.round(this.zone.x * nw));
      const sy = Math.max(0, Math.round(this.zone.y * nh));
      const sw = Math.max(1, Math.min(nw - sx, Math.round(this.zone.w * nw)));
      const sh = Math.max(1, Math.min(nh - sy, Math.round(this.zone.h * nh)));

      const echelle = Math.min(1, MAX_DIMENSION_SORTIE / Math.max(sw, sh));
      canvas.width = Math.max(1, Math.round(sw * echelle));
      canvas.height = Math.max(1, Math.round(sh * echelle));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas non supporté');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      const blob = await canvasVersBlob(canvas, 'image/jpeg', 0.94);
      this.valider.emit(blob);
    } catch {
      this.valider.emit(this.source);
    } finally {
      libererCanvas(canvas);
      this.exportEnCours = false;
    }
  }

  private calculerBoiteImage() {
    const scene = this.sceneRef?.nativeElement;
    const img = this.imgRef?.nativeElement;
    if (!scene || !img || !img.naturalWidth || !img.naturalHeight) return;
    const rect = scene.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const marge = 12;
    const availW = Math.max(1, rect.width - marge * 2);
    const availH = Math.max(1, rect.height - marge * 2);
    const echelle = Math.min(availW / img.naturalWidth, availH / img.naturalHeight);
    const w = img.naturalWidth * echelle;
    const h = img.naturalHeight * echelle;
    this.boiteImage = {
      x: (rect.width - w) / 2,
      y: (rect.height - h) / 2,
      w,
      h
    };
  }

  private libererUrl() {
    if (this.urlImage) {
      URL.revokeObjectURL(this.urlImage);
      this.urlImage = '';
    }
  }
}

function claper(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function claperZone(z: ZoneNormalisee): ZoneNormalisee {
  const x = claper(z.x, 0, 1 - TAILLE_MIN);
  const y = claper(z.y, 0, 1 - TAILLE_MIN);
  const w = claper(z.w, TAILLE_MIN, 1 - x);
  const h = claper(z.h, TAILLE_MIN, 1 - y);
  return { x, y, w, h };
}

/** Zone initiale centrée selon le ratio attendu lorsque la photo ne vient pas du viseur. */
function zoneParDefaut(nw: number, nh: number, mode: ModeCadrage): ZoneNormalisee {
  const ratioCible = mode === 'ticket' ? 0.56 : 1.6;
  const ratioImage = nw / nh;
  let w: number;
  let h: number;
  if (ratioImage > ratioCible) {
    h = 0.86;
    w = (h * nh * ratioCible) / nw;
  } else {
    w = 0.88;
    h = (w * nw) / (ratioCible * nh);
  }
  w = claper(w, TAILLE_MIN, 0.94);
  h = claper(h, TAILLE_MIN, 0.92);
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}
