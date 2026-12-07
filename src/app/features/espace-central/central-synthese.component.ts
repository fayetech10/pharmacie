import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { forkJoin, Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { FactureService } from '../../core/services/facture.service';
import { StructureService } from '../../core/services/structure.service';

/** Une étape de la file de travail du niveau central. */
interface EtapeCentrale {
  statut: 'ENVOYEE_NC' | 'VALIDEE_NC' | 'PAYEE' | 'REJETEE_NC';
  libelle: string;
  aide: string;
  icone: string;
  /** Classes de la pastille d'icône. */
  pastille: string;
  structures: { nombre: number; montant: number };
  pharmacies: { nombre: number; montant: number };
}

const ETAPES: Omit<EtapeCentrale, 'structures' | 'pharmacies'>[] = [
  { statut: 'ENVOYEE_NC', libelle: 'À valider', aide: 'Transmises par les services régionaux',
    icone: 'inbox', pastille: 'bg-blue-50 text-blue-700' },
  { statut: 'VALIDEE_NC', libelle: 'À payer', aide: 'Validées, paiement à enregistrer',
    icone: 'request_quote', pastille: 'bg-amber-50 text-amber-800' },
  { statut: 'PAYEE', libelle: 'Payées', aide: 'Circuit terminé',
    icone: 'payments', pastille: 'bg-emerald-50 text-emerald-700' },
  { statut: 'REJETEE_NC', libelle: 'Rejetées', aide: 'En attente de reprise par le SR',
    icone: 'cancel', pastille: 'bg-red-50 text-red-700' }
];

/** Montant sûr : une facture sans montant compte pour 0. */
const montant = (f: { montantTotal?: number | null }) => Number(f.montantTotal) || 0;

/**
 * File de travail du niveau central (07/12/2026) : ce qu'il reste à valider et à payer,
 * structures et pharmacies séparées, chaque chiffre menant à l'onglet correspondant.
 *
 * <p>Mêmes requêtes que le tableau « Factures par région » affiché dessous : le cache GET
 * de l'application les sert une seule fois.</p>
 */
@Component({
  selector: 'app-central-synthese',
  standalone: true,
  imports: [CommonModule, MatIconModule],
  template: `
    <section aria-labelledby="titre-file-central" class="mb-6">
      <div class="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="titre-file-central" class="!m-0 text-[17px] font-bold text-text-primary">File de travail du niveau central</h2>
          <p class="!m-0 text-[13px] text-text-secondary">Factures transmises par les services régionaux, de la réception au paiement.</p>
        </div>
        <button type="button" (click)="charger()" [disabled]="chargement"
                class="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-1.5 text-[13px] font-semibold text-text-secondary hover:bg-bg disabled:opacity-60">
          <mat-icon class="!text-[18px] !w-[18px] !h-[18px]" [class.animate-spin]="chargement">refresh</mat-icon>
          Actualiser
        </button>
      </div>

      <p *ngIf="sourcesEnErreur.length" role="alert"
         class="mb-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
        <mat-icon class="!text-[18px] !w-[18px] !h-[18px] text-amber-600">cloud_off</mat-icon>
        Chiffres incomplets : {{ sourcesEnErreur.join(' et ') }} indisponibles.
      </p>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <article *ngFor="let e of etapes" class="card !mb-0 flex flex-col gap-3 !p-4"
                 [class.ring-2]="e.statut !== 'PAYEE' && total(e) > 0"
                 [class.ring-amber-200]="e.statut === 'VALIDEE_NC' && total(e) > 0"
                 [class.ring-blue-200]="e.statut === 'ENVOYEE_NC' && total(e) > 0"
                 [class.ring-red-200]="e.statut === 'REJETEE_NC' && total(e) > 0">
          <header class="flex items-start gap-3">
            <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" [ngClass]="e.pastille">
              <mat-icon>{{ e.icone }}</mat-icon>
            </span>
            <div class="min-w-0">
              <h3 class="!m-0 text-[15px] font-bold text-text-primary">{{ e.libelle }}</h3>
              <p class="!m-0 text-[12px] text-text-muted">{{ e.aide }}</p>
            </div>
            <span class="ml-auto text-[24px] font-extrabold leading-none text-text-primary tabular-nums" aria-live="polite">
              {{ chargement ? '…' : total(e) }}
            </span>
          </header>

          <div class="grid grid-cols-2 gap-2">
            <button type="button" (click)="ouvrir(1, e.statut)"
                    class="rounded-lg border border-border-light bg-bg px-2.5 py-2 text-left transition hover:border-primary hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    [attr.aria-label]="e.libelle + ' : ' + e.structures.nombre + ' facture(s) de structures'">
              <span class="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                <mat-icon class="!text-[14px] !w-[14px] !h-[14px]">local_hospital</mat-icon> Structures
              </span>
              <span class="block text-[16px] font-bold text-text-primary tabular-nums">{{ chargement ? '…' : e.structures.nombre }}</span>
              <span class="block truncate text-[12px] text-text-secondary tabular-nums">{{ e.structures.montant | number:'1.0-0':'fr' }} F</span>
            </button>
            <button type="button" (click)="ouvrir(2, e.statut)"
                    class="rounded-lg border border-border-light bg-bg px-2.5 py-2 text-left transition hover:border-primary hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    [attr.aria-label]="e.libelle + ' : ' + e.pharmacies.nombre + ' facture(s) de pharmacies'">
              <span class="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                <mat-icon class="!text-[14px] !w-[14px] !h-[14px]">local_pharmacy</mat-icon> Pharmacies
              </span>
              <span class="block text-[16px] font-bold text-text-primary tabular-nums">{{ chargement ? '…' : e.pharmacies.nombre }}</span>
              <span class="block truncate text-[12px] text-text-secondary tabular-nums">{{ e.pharmacies.montant | number:'1.0-0':'fr' }} F</span>
            </button>
          </div>
        </article>
      </div>
    </section>
  `
})
export class CentralSyntheseComponent implements OnInit {
  etapes: EtapeCentrale[] = ETAPES.map(e => ({ ...e, structures: { nombre: 0, montant: 0 }, pharmacies: { nombre: 0, montant: 0 } }));
  chargement = false;
  sourcesEnErreur: string[] = [];

  private requete = 0;
  private destroyRef = inject(DestroyRef);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private factureService = inject(FactureService);
  private structureService = inject(StructureService);

  ngOnInit(): void {
    this.charger();
  }

  charger(): void {
    const requete = ++this.requete;
    const erreurs: string[] = [];
    const source = <T>(appel: Observable<T[]>, libelle: string): Observable<T[]> => appel.pipe(
      map(liste => liste || []),
      catchError(() => { erreurs.push(libelle); return of([] as T[]); })
    );
    this.chargement = true;
    forkJoin({
      pharmacies: source(this.factureService.getAll(), 'factures des pharmacies'),
      structures: source(this.structureService.getFactures({}), 'factures des structures')
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(({ pharmacies, structures }) => {
      if (requete !== this.requete) return;
      const cumul = (liste: { statut?: string | null; montantTotal?: number | null }[], statut: string) => {
        const retenues = liste.filter(f => f.statut === statut);
        return { nombre: retenues.length, montant: retenues.reduce((s, f) => s + montant(f), 0) };
      };
      this.etapes = ETAPES.map(e => ({
        ...e,
        structures: cumul(structures as any[], e.statut),
        pharmacies: cumul(pharmacies as any[], e.statut)
      }));
      this.sourcesEnErreur = erreurs;
      this.chargement = false;
    });
  }

  total(e: EtapeCentrale): number {
    return e.structures.nombre + e.pharmacies.nombre;
  }

  /** Ouvre l'onglet Factures structures (1) ou pharmacies (2), sur le bon sous-onglet. */
  ouvrir(onglet: 1 | 2, statut: string): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { tab: onglet, statut }, queryParamsHandling: 'merge' });
  }
}
