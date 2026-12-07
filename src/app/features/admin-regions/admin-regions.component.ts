import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTableModule } from '@angular/material/table';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatMenuModule } from '@angular/material/menu';

import { RegionService, Region } from '../../core/services/region.service';
import { PharmacieService } from '../../core/services/pharmacie.service';
import { Pharmacie } from '../../core/models/pharmacie.model';
import { StructureService } from '../../core/services/structure.service';
import { StructureSanitaire, FactureStructure, typeEffectifStructure } from '../../core/models/structure.model';
import { FactureService } from '../../core/services/facture.service';
import { Facture } from '../../core/models/facture.model';
import { apparenceStatut } from '../../core/models/statuts';
import { telechargerFichier } from '../../core/utils/telechargement';
import { StatusBadgeComponent } from '../../shared/status-badge/status-badge.component';
import { RegimeBadgeComponent } from '../../shared/regime-badge/regime-badge.component';
import { StatsComponent } from '../stats/stats.component';

import { PaginationComponent } from '../../shared/pagination/pagination.component';
import { PaginerPipe } from '../../shared/pagination/paginer.pipe';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';

interface RegionSummary {
  region: Region;
  pharmacyCount: number;
  factureCount: number;
  structureCount: number;
  factureStructureCount: number;
  montantPharmacies: number;
  montantStructures: number;
  totalMontant: number;
}

interface PharmacieSummary {
  pharmacie: Pharmacie;
  factures: Facture[];
  factureCount: number;
  totalMontant: number;
}

interface StructureSummary {
  structure: StructureSanitaire;
  type: string;
  factures: FactureStructure[];
  factureCount: number;
  totalMontant: number;
}

/** Facture affichée au niveau 3 : pharmacie ou point de soins (champs communs + régime). */
interface FactureAffichee {
  id: string;
  mois: number;
  annee: number;
  montantTotal?: number | null;
  statut: string;
  regime?: string;
  numero?: string;
}

type DrillLevel = 'regions' | 'pharmacies' | 'structures' | 'factures' | 'factures_structures';

const MOIS = ['', 'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];

/** Montant sûr : une facture sans montant (brouillon importé, ancien format) compte pour 0. */
const montant = (f: { montantTotal?: number | null }) => Number(f.montantTotal) || 0;

/** Plus récentes d'abord (année puis mois). */
const plusRecentesDAbord = (a: { annee: number; mois: number }, b: { annee: number; mois: number }) =>
  a.annee !== b.annee ? b.annee - a.annee : b.mois - a.mois;

/** Comparaison sans accents ni casse, pour la recherche. */
const normaliser = (s: string | null | undefined) =>
  (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

@Component({
  selector: 'app-admin-regions',
  standalone: true,
  imports: [PaginationComponent, PaginerPipe, PageHeaderComponent,
    CommonModule,
    RouterModule,
    FormsModule,
    MatCardModule,
    MatIconModule,
    MatButtonModule,
    MatTableModule,
    MatSnackBarModule,
    MatMenuModule,
    StatusBadgeComponent,
    RegimeBadgeComponent,
    StatsComponent
  ],
  templateUrl: './admin-regions.component.html'
})
export class AdminRegionsComponent implements OnInit {
  regions: Region[] = [];
  pharmacies: Pharmacie[] = [];
  factures: Facture[] = [];
  structures: StructureSanitaire[] = [];
  facturesStructures: FactureStructure[] = [];

  chargement = true;
  /** Sources qui n'ont pas répondu (libellés), affichées dans un bandeau. */
  sourcesEnErreur: string[] = [];

  // Niveau de navigation courant
  level: DrillLevel = 'regions';
  /** Dernier onglet ouvert au niveau 2 : le fil d'Ariane et « Retour » y ramènent. */
  private ongletRegion: 'pharmacies' | 'structures' = 'pharmacies';

  // Niveau 1
  regionSummaries: RegionSummary[] = [];
  regionColumns = ['region', 'pharmacies', 'structures', 'factures', 'montant', 'action'];

  // Niveau 2
  selectedRegion: RegionSummary | null = null;
  pharmacieSummaries: PharmacieSummary[] = [];
  pharmacieColumns = ['pharmacie', 'factures', 'montant', 'action'];
  structureSummaries: StructureSummary[] = [];
  structureColumns = ['structure', 'factures', 'montant', 'action'];
  /** Recherche par nom ou code au niveau 2. */
  recherche = '';

  // Niveau 3
  selectedPharmacie: PharmacieSummary | null = null;
  selectedStructure: StructureSummary | null = null;
  /** Les factures de points de soins sont par régime : colonne dédiée. */
  get factureColumns(): string[] {
    return this.level === 'factures_structures'
      ? ['mois', 'regime', 'montant', 'statut', 'action']
      : ['mois', 'montant', 'statut', 'action'];
  }
  filterYear = 0;
  filterStatut = '';

  /** Téléchargement en cours (id de facture) : évite les doubles clics. */
  telechargement: string | null = null;

  constructor(
    private regionService: RegionService,
    private pharmacieService: PharmacieService,
    private structureService: StructureService,
    private factureService: FactureService,
    private snackBar: MatSnackBar
  ) {}

  ngOnInit() {
    this.charger();
  }

  charger() {
    this.chargement = true;
    const erreurs: string[] = [];
    const source = <T>(requete: Observable<T[]>, libelle: string): Observable<T[]> => requete.pipe(
      map(liste => liste || []),
      catchError(() => { erreurs.push(libelle); return of([] as T[]); })
    );
    forkJoin({
      regions: source(this.regionService.getAll(), 'régions'),
      pharmacies: source(this.pharmacieService.getAll(), 'pharmacies'),
      factures: source(this.factureService.getAll(), 'factures des pharmacies'),
      structures: source(this.structureService.getStructures(), 'structures'),
      facturesStructures: source(this.structureService.getFactures({}), 'factures des structures')
    }).subscribe(({ regions, pharmacies, factures, structures, facturesStructures }) => {
      this.regions = regions;
      this.pharmacies = pharmacies;
      this.factures = factures;
      this.structures = structures;
      this.facturesStructures = facturesStructures;
      this.sourcesEnErreur = erreurs;
      this.buildRegionSummaries();
      // Rechargement depuis un niveau inférieur : on rafraîchit la région ouverte.
      if (this.selectedRegion) {
        const maj = this.regionSummaries.find(r => r.region.id === this.selectedRegion!.region.id);
        if (maj) this.selectRegion(maj, this.ongletRegion); else this.goToRegions();
      }
      this.chargement = false;
    });
  }

  buildRegionSummaries() {
    // Index par id : une passe par liste au lieu d'un filtre imbriqué par région.
    const regionDePharmacie = new Map(this.pharmacies.map(p => [p.id, p.regionId]));
    const regionDeStructure = new Map(this.structures.map(s => [s.id, s.regionId]));

    this.regionSummaries = this.regions.map(region => {
      const id = region.id;
      const facturesPh = this.factures.filter(f => f.pharmacieId && regionDePharmacie.get(f.pharmacieId) === id);
      const facturesSt = this.facturesStructures
        .filter(f => f.structureSanitaireId && regionDeStructure.get(f.structureSanitaireId) === id);
      const montantPharmacies = facturesPh.reduce((s, f) => s + montant(f), 0);
      const montantStructures = facturesSt.reduce((s, f) => s + montant(f), 0);
      return {
        region,
        pharmacyCount: this.pharmacies.filter(p => p.regionId === id).length,
        structureCount: this.structures.filter(s => s.regionId === id).length,
        factureCount: facturesPh.length,
        factureStructureCount: facturesSt.length,
        montantPharmacies,
        montantStructures,
        totalMontant: montantPharmacies + montantStructures
      };
    });
    this.regionSummaries.sort((a, b) => a.region.nom.localeCompare(b.region.nom));
  }

  /** Totaux nationaux (ligne de synthèse au-dessus du tableau des régions). */
  get totalNational() {
    return this.regionSummaries.reduce((t, r) => ({
      factures: t.factures + r.factureCount + r.factureStructureCount,
      montant: t.montant + r.totalMontant
    }), { factures: 0, montant: 0 });
  }

  // Niveau 1 → 2
  selectRegion(summary: RegionSummary, onglet: 'pharmacies' | 'structures' = 'pharmacies') {
    this.selectedRegion = summary;
    const regionId = summary.region.id;

    this.pharmacieSummaries = this.pharmacies
      .filter(p => p.regionId === regionId)
      .map(pharmacie => {
        const phFactures = this.factures.filter(f => f.pharmacieId === pharmacie.id).sort(plusRecentesDAbord);
        return {
          pharmacie,
          factures: phFactures,
          factureCount: phFactures.length,
          totalMontant: phFactures.reduce((s, f) => s + montant(f), 0)
        };
      })
      .sort((a, b) => a.pharmacie.nom.localeCompare(b.pharmacie.nom));

    this.structureSummaries = this.structures
      .filter(s => s.regionId === regionId)
      .map(structure => {
        const stFactures = this.facturesStructures
          .filter(f => f.structureSanitaireId === structure.id).sort(plusRecentesDAbord);
        return {
          structure,
          type: typeEffectifStructure(structure),
          factures: stFactures,
          factureCount: stFactures.length,
          totalMontant: stFactures.reduce((s, f) => s + montant(f), 0)
        };
      })
      .sort((a, b) => a.structure.nom.localeCompare(b.structure.nom));

    this.recherche = '';
    this.ongletRegion = onglet;
    this.level = onglet;
  }

  get pharmaciesFiltrees(): PharmacieSummary[] {
    const q = normaliser(this.recherche.trim());
    if (!q) return this.pharmacieSummaries;
    return this.pharmacieSummaries.filter(p =>
      normaliser(p.pharmacie.nom).includes(q) || normaliser(p.pharmacie.code).includes(q));
  }

  get structuresFiltrees(): StructureSummary[] {
    const q = normaliser(this.recherche.trim());
    if (!q) return this.structureSummaries;
    return this.structureSummaries.filter(s =>
      normaliser(s.structure.nom).includes(q) || normaliser(s.structure.code).includes(q) || normaliser(s.type).includes(q));
  }

  /** Factures de la pharmacie ou de la structure sélectionnée. */
  private get facturesSelection(): FactureAffichee[] {
    if (this.selectedPharmacie) return this.selectedPharmacie.factures;
    if (this.selectedStructure) return this.selectedStructure.factures;
    return [];
  }

  /** Années présentes dans les factures sélectionnées (tri décroissant). */
  get anneesDispo(): number[] {
    return Array.from(new Set(this.facturesSelection.map(f => f.annee))).sort((a, b) => b - a);
  }

  /**
   * Statuts réellement présents dans les factures sélectionnées : les factures de points de
   * soins ont des statuts que les pharmacies n'ont pas (district, en cours SR…).
   */
  get statutsDispo(): string[] {
    return Array.from(new Set(this.facturesSelection.map(f => f.statut as string).filter(Boolean)));
  }

  /** Factures sélectionnées filtrées par année + statut. */
  get displayedFactures(): FactureAffichee[] {
    let fs = this.facturesSelection;
    if (this.filterYear) fs = fs.filter(f => f.annee === this.filterYear);
    if (this.filterStatut) fs = fs.filter(f => f.statut === this.filterStatut);
    return fs;
  }

  get totalAffiche(): number {
    return this.displayedFactures.reduce((s, f) => s + montant(f), 0);
  }

  get filtresActifs(): boolean {
    return !!this.filterYear || !!this.filterStatut;
  }

  reinitialiserFiltres() {
    this.filterYear = 0;
    this.filterStatut = '';
  }

  /** Libellé unique du projet (statuts.ts), le même que sur les badges. */
  statutLabel(s: string): string {
    return apparenceStatut(s).libelle;
  }

  exportFacture(f: FactureAffichee) {
    if (this.telechargement) return;
    const export$ = this.selectedPharmacie
      ? this.factureService.exportFactureExcel(f.id)
      : this.selectedStructure ? this.structureService.exportFactureExcel(f.id) : null;
    if (!export$) return;

    const titulaire = this.selectedPharmacie?.pharmacie.nom || this.selectedStructure?.structure.nom || '';
    const nomFichier = ['Facture', titulaire, f.regime, this.getMonthName(f.mois), f.annee]
      .filter(Boolean).join('_')
      .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_');

    this.telechargement = f.id;
    export$.subscribe({
      next: (blob: Blob) => {
        this.telechargement = null;
        telechargerFichier(blob, `${nomFichier}.xlsx`);
        this.snackBar.open('Téléchargement lancé', 'Fermer', { duration: 2500 });
      },
      error: (err: any) => {
        this.telechargement = null;
        this.snackBar.open('Téléchargement impossible : ' + (err.error?.message || err.message || 'erreur inconnue'),
          'Fermer', { duration: 5000, panelClass: 'error-snackbar' });
      }
    });
  }

  // Niveau 2 → 3
  selectPharmacie(ps: PharmacieSummary) {
    this.selectedPharmacie = ps;
    this.selectedStructure = null;
    this.reinitialiserFiltres();
    this.level = 'factures';
  }

  selectStructure(ss: StructureSummary) {
    this.selectedStructure = ss;
    this.selectedPharmacie = null;
    this.reinitialiserFiltres();
    this.level = 'factures_structures';
  }

  // Navigation arrière / fil d'Ariane
  goBack() {
    if (this.level === 'factures' || this.level === 'factures_structures') {
      this.goToRegion();
    } else {
      this.goToRegions();
    }
  }

  goToRegions() {
    this.level = 'regions';
    this.selectedRegion = null;
    this.selectedPharmacie = null;
    this.selectedStructure = null;
    this.pharmacieSummaries = [];
    this.structureSummaries = [];
    this.recherche = '';
  }

  /** Retour à la région ouverte, sur l'onglet quitté (pharmacies ou structures). */
  goToRegion() {
    if (this.ongletRegion === 'structures') this.goToStructures(); else this.goToPharmacies();
  }

  goToPharmacies() {
    if (!this.selectedRegion) return;
    this.ongletRegion = 'pharmacies';
    this.level = 'pharmacies';
    this.selectedPharmacie = null;
    this.selectedStructure = null;
  }

  goToStructures() {
    if (!this.selectedRegion) return;
    this.ongletRegion = 'structures';
    this.level = 'structures';
    this.selectedPharmacie = null;
    this.selectedStructure = null;
  }

  getMonthName(mois: number): string {
    return MOIS[mois] || '';
  }

  lienFacture(f: FactureAffichee): any[] {
    return this.level === 'factures' ? ['/dashboard/factures', f.id] : ['/dashboard/factures-structure', f.id];
  }
}
