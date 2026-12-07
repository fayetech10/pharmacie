import { Component, OnInit, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { MatTabsModule } from '@angular/material/tabs';
import { AdminRegionsComponent } from '../admin-regions/admin-regions.component';
import { CentralFacturesStructureComponent } from './central-factures-structure.component';
import { CentralFacturesPharmacieComponent } from './central-factures-pharmacie.component';
import { CentralSyntheseComponent } from './central-synthese.component';
import { FactureCountService, StatutCounts, statutsStructure } from '../../core/services/facture-count.service';

import { PageHeaderComponent } from '../../shared/page-header/page-header.component';

@Component({
  selector: 'app-espace-central',
  standalone: true,
  imports: [CommonModule, MatTabsModule, AdminRegionsComponent, CentralFacturesStructureComponent, CentralFacturesPharmacieComponent, CentralSyntheseComponent, PageHeaderComponent],
  templateUrl: './espace-central.component.html',
  styleUrls: ['./espace-central.component.css']
})
export class EspaceCentralComponent implements OnInit {
  selectedTab = 0;

  /** En-tête de la section ouverte (la barre d'onglets est masquée : la sidebar navigue). */
  private readonly ENTETES = [
    { titre: 'Tableau de bord', sousTitre: 'Factures transmises par les régions, à valider et à payer' },
    { titre: 'Factures des structures sanitaires', sousTitre: 'Postes, centres de santé et EPS' },
    { titre: 'Factures des pharmacies', sousTitre: 'Officines partenaires' }
  ];
  get entete() {
    return this.ENTETES[this.selectedTab] ?? this.ENTETES[0];
  }
  counts: StatutCounts = {};
  private destroyRef = inject(DestroyRef);

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private factureCount: FactureCountService
  ) {}

  ngOnInit() {
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        this.selectedTab = +(params.get('tab') ?? 0);
        setTimeout(() => this.markActiveTabSeen(), 0);
      });
    this.factureCount.counts$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(c => {
        this.counts = c;
        setTimeout(() => this.markActiveTabSeen(), 0);
      });
    this.factureCount.refresh();
  }

  onTabChange(index: number) {
    const currentTab = +(this.route.snapshot.queryParamMap.get('tab') ?? 0);
    if (index === currentTab) {
      return; // Évite les navigations redondantes et les boucles infinies de routage
    }
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: index },
      replaceUrl: true
    });
  }

  /** Statuts couverts par chaque onglet (pour le marquage « vu » des badges). */
  private statusesForTab(index: number): string[] {
    // Onglets : 0 Tableau de bord · 1 Factures structure · 2 Factures pharmacie.
    // Chaque écran marque « vues » les factures reçues de SA famille seulement.
    if (index === 1) return statutsStructure(['ENVOYEE_NC']);
    if (index === 2) return ['ENVOYEE_NC'];
    return [];
  }

  /** Marque les factures de l'onglet actif comme vues → son badge disparaît. */
  private markActiveTabSeen(): void {
    const statuses = this.statusesForTab(this.selectedTab);
    if (statuses.length) this.factureCount.markSeen(statuses);
  }
}
