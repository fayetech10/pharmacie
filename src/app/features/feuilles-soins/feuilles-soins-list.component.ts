import { Component, OnInit } from '@angular/core';
import { anneesDisponibles } from '../../core/utils/annees';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { StatusBadgeComponent } from '../../shared/status-badge/status-badge.component';
import { RegimeBadgeComponent } from '../../shared/regime-badge/regime-badge.component';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatMenuModule } from '@angular/material/menu';
import { FeuilleSoinsService } from '../../core/services/feuille-soins.service';
import { AuthService } from '../../core/services/auth.service';
import { FeuilleSoins, StatutFeuilleSoins, STATUT_FEUILLE_LABELS } from '../../core/models/feuille-soins.model';
import { REGIME_LABELS, REGIME_OPTIONS } from '../../core/models/bcsu.model';

import { PaginationComponent } from '../../shared/pagination/pagination.component';
import { PaginerPipe } from '../../shared/pagination/paginer.pipe';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';

@Component({
  selector: 'app-feuilles-soins-list',
  standalone: true,
  imports: [PaginationComponent, PaginerPipe, 
    CommonModule, FormsModule, RouterModule, MatIconModule, MatSnackBarModule, MatMenuModule,
    StatusBadgeComponent, RegimeBadgeComponent, PageHeaderComponent],
  templateUrl: './feuilles-soins-list.component.html'
})
export class FeuillesSoinsListComponent implements OnInit {
  readonly regimeLabels = REGIME_LABELS;
  readonly regimeOptions = REGIME_OPTIONS;
  readonly statutLabels = STATUT_FEUILLE_LABELS;
  readonly mois = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre',
    'Octobre', 'Novembre', 'Décembre'];

  feuilles: FeuilleSoins[] = [];
  loading = true;
  searchQuery = '';

  searchNumero = '';
  searchingNumero = false;

  filterMois = 0;
  filterAnnee = 0;
  filterRegime = '';
  anneesDispo: number[] = anneesDisponibles(2023, 'asc', 1);

  constructor(
    private feuilleService: FeuilleSoinsService,
    private router: Router,
    private snackBar: MatSnackBar,
    public authService: AuthService
  ) {}

  ngOnInit() {
    this.load();
  }

  load() {
    this.loading = true;
    let params: any = {};
    if (this.filterMois > 0) params.mois = this.filterMois;
    if (this.filterAnnee > 0) params.annee = this.filterAnnee;
    if (this.filterRegime) params.regime = this.filterRegime;

    this.feuilleService.getAll(params).subscribe({
      next: (res) => {
        // Les plus récentes en premier.
        this.feuilles = res.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        this.loading = false;
      },
      error: () => {
        this.snackBar.open('Erreur lors du chargement des feuilles de soins', 'Fermer', { duration: 3000 });
        this.loading = false;
      }
    });
  }

  get canDelivrer(): boolean {
    return this.authService.isBcsu() || this.authService.isAdmin();
  }

  get isStructure(): boolean {
    return this.authService.isStructureSanitaire();
  }

  get filtered(): FeuilleSoins[] {
    const q = this.searchQuery.toLowerCase().trim();
    if (!q) return this.feuilles;
    return this.feuilles.filter(f =>
      f.numero.toLowerCase().includes(q) ||
      f.patientNom.toLowerCase().includes(q) ||
      f.patientPrenom.toLowerCase().includes(q) ||
      (f.codeAssure || '').toLowerCase().includes(q) ||
      (f.lettreGarantieNumero || '').toLowerCase().includes(q)
    );
  }

  /** Structure : recherche par numéro de la feuille remise par le patient. */
  rechercherParNumero() {
    const numero = this.searchNumero.trim();
    if (!numero) return;
    this.searchingNumero = true;
    this.feuilleService.searchByNumero(numero).subscribe({
      next: (feuille) => {
        this.searchingNumero = false;
        this.router.navigate(['/dashboard/feuilles-soins', feuille.id]);
      },
      error: (err) => {
        this.searchingNumero = false;
        this.snackBar.open(err.error?.message || 'Aucune feuille de soins pour ce numéro', 'Fermer', { duration: 4000, panelClass: 'error-snackbar' });
      }
    });
  }



  open(id: string) {
    this.router.navigate(['/dashboard/feuilles-soins', id]);
  }
}
