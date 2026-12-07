import { Component, OnInit, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { forkJoin, of, Observable } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { MatIconModule } from '@angular/material/icon';
import { OngletsComponent, Onglet } from '../../shared/onglets/onglets.component';
import { FacturesListComponent } from '../factures/factures-list/factures-list.component';
import { RegionService, Region } from '../../core/services/region.service';
import { DistrictService } from '../../core/services/district.service';
import { StructureService } from '../../core/services/structure.service';
import { StructureSanitaire } from '../../core/models/structure.model';
import { District } from '../../core/models/referentiel.model';

/**
 * Espace Central — factures des STRUCTURES SANITAIRES (postes / centres / EPS).
 *
 * <p>Filtrable par région PUIS district (cascade). Le district n'existe pas sur la facture :
 * on résout ici région/district → ensemble d'ids de structures, transmis à la liste via
 * {@code providerIds} (la liste reste générique). Sous-onglets par statut, comme l'écran
 * pharmacie.</p>
 *
 * <p>Valider / rejeter se font sur l'écran de détail de la facture ; le paiement aussi, ou
 * directement depuis l'onglet « Validées » (07/12/2026).</p>
 */
@Component({
  selector: 'app-central-factures-structure',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    OngletsComponent,
    FacturesListComponent,
    MatIconModule
  ],
  templateUrl: './central-factures-structure.component.html'
})
export class CentralFacturesStructureComponent implements OnInit {
  /** Sous-onglets par statut, présentés comme les onglets de l'espace du poste. */
  readonly ongletsStatut: (Onglet<number> & { statut: string })[] = [
    { cle: 0, libelle: 'Reçues', icone: 'inbox', statut: 'ENVOYEE_NC' },
    { cle: 1, libelle: 'Validées', icone: 'verified', statut: 'VALIDEE_NC' },
    { cle: 2, libelle: 'Payées', icone: 'payments', statut: 'PAYEE' },
    { cle: 3, libelle: 'Rejetées', icone: 'cancel', statut: 'REJETEE_NC' }
  ];
  onglet = 0;

  regions: Region[] = [];
  districts: District[] = [];
  structures: StructureSanitaire[] = [];

  selectedRegionId = '';
  selectedDistrictId = '';

  /**
   * Ids de structures correspondant aux filtres, passés à la liste. Champ stable (recalculé
   * uniquement sur action) : un getter renverrait un nouveau tableau à chaque cycle et
   * relancerait le chargement en boucle. {@code null} = aucun filtre.
   */
  providerIds: string[] | null = null;

  /** Filtres indisponibles (référentiel en échec) : la liste reste utilisable sans eux. */
  filtresIndisponibles = false;

  private destroyRef = inject(DestroyRef);

  constructor(
    private route: ActivatedRoute,
    private regionService: RegionService,
    private districtService: DistrictService,
    private structureService: StructureService
  ) {}

  ngOnInit() {
    this.suivreStatutDemande(this.route);
    // Chaque source a son repli : un référentiel en panne ne doit pas vider les filtres.
    const source = <T>(requete: Observable<T[]>): Observable<T[]> =>
      requete.pipe(catchError(() => { this.filtresIndisponibles = true; return of([] as T[]); }));
    forkJoin({
      regions: source(this.regionService.getAll()),
      districts: source(this.districtService.getDistricts()),
      structures: source(this.structureService.getStructures())
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ regions, districts, structures }) => {
        this.regions = regions;
        this.districts = districts;
        this.structures = structures;
      });
  }

  /** Districts de la région choisie (ou tous si aucune région sélectionnée). */
  get districtsFiltres(): District[] {
    return this.selectedRegionId
      ? this.districts.filter(d => d.regionId === this.selectedRegionId)
      : this.districts;
  }

  onRegionChange() {
    // Le district choisi doit rester cohérent avec la région ; sinon on le vide.
    if (this.selectedDistrictId && !this.districtsFiltres.some(d => d.id === this.selectedDistrictId)) {
      this.selectedDistrictId = '';
    }
    this.recomputeProviderIds();
  }

  onDistrictChange() {
    this.recomputeProviderIds();
  }

  private recomputeProviderIds() {
    if (this.selectedDistrictId) {
      this.providerIds = this.structures
        .filter(s => s.districtId === this.selectedDistrictId)
        .map(s => s.id);
    } else if (this.selectedRegionId) {
      this.providerIds = this.structures
        .filter(s => s.regionId === this.selectedRegionId)
        .map(s => s.id);
    } else {
      this.providerIds = null;
    }
  }

  /** Sous-onglet demandé par l'URL (?statut=…), depuis la file de travail du tableau de bord. */
  private suivreStatutDemande(route: ActivatedRoute): void {
    route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const demande = this.ongletsStatut.find(o => o.statut === params.get('statut'));
      if (demande) this.onglet = demande.cle;
    });
  }
}
