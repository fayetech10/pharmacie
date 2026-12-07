import { Component, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators, FormsModule } from '@angular/forms';
import { PharmacieService } from '../../core/services/pharmacie.service';
import { Pharmacie, PharmacieImportResult } from '../../core/models/pharmacie.model';
import { RegionService, Region } from '../../core/services/region.service';
import { AuthService } from '../../core/services/auth.service';
import { MatTableDataSource, MatTableModule } from '@angular/material/table';
import { MatSort, MatSortModule } from '@angular/material/sort';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatMenuModule } from '@angular/material/menu';
import { ConfirmService } from '../../core/services/confirm.service';

import { PaginationComponent } from '../../shared/pagination/pagination.component';
import { PaginerPipe } from '../../shared/pagination/paginer.pipe';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';
import { telechargerFichier } from '../../core/utils/telechargement';

@Component({
  selector: 'app-pharmacies',
  standalone: true,
  imports: [PaginationComponent, PaginerPipe, 
    CommonModule, FormsModule, ReactiveFormsModule, MatCardModule, MatIconModule, 
    MatInputModule, MatButtonModule, MatSelectModule, MatTableModule, 
    MatSortModule, MatMenuModule, MatSnackBarModule, PageHeaderComponent],
  templateUrl: './pharmacies.component.html'
})
export class PharmaciesComponent implements OnInit {
  displayedColumns: string[] = ['nom', 'adresse', 'telephone', 'regionId', 'actions'];
  dataSource: MatTableDataSource<Pharmacie> = new MatTableDataSource<Pharmacie>([]);
  pharmacies: Pharmacie[] = [];
  /** Chargement en cours / en échec : l'état vide « aucune pharmacie » ne doit pas mentir. */
  chargement = false;
  erreurChargement = false;
  regions: Region[] = [];

  private _sort!: MatSort;

  /** Pagination partagée ; le tri reste porté par la source de données. */
  @ViewChild('pg') pg?: PaginationComponent;

  @ViewChild(MatSort) set sort(matSort: MatSort) {
    this._sort = matSort;
    if (this.dataSource && matSort) {
      this.dataSource.sort = matSort;
    }
  }
  get sort(): MatSort {
    return this._sort;
  }

  pharmacieForm!: FormGroup;
  editMode = false;
  currentId: string | null = null;
  showModal = false;
  hidePassword = true;

  // Import Excel
  importing = false;
  importResult: PharmacieImportResult | null = null;

  // Un Service Régional est restreint à sa propre région (l'Admin garde le choix libre)
  isRegional = false;
  private userRegionId: string | null = null;

  constructor(
    private pharmacieService: PharmacieService,
    private regionService: RegionService,
    private fb: FormBuilder,
    private snackBar: MatSnackBar,
    private confirm: ConfirmService,
    private authService: AuthService
  ) {
    this.isRegional = this.authService.isServiceRegional();
    this.userRegionId = this.authService.getCurrentUser()?.regionId ?? null;
    this.pharmacieForm = this.fb.group({
      code: ['', Validators.required],
      nom: ['', Validators.required],
      adresse: ['', Validators.required],
      telephone: ['', Validators.required],
      email: ['', [Validators.required, Validators.email]],
      regionId: ['', Validators.required],
      password: ['', [Validators.minLength(6)]]
    });
  }

  ngOnInit() {
    this.loadRegions();
    this.loadPharmacies();
  }

  // ----- Synthèse -----
  get sumPharmacies(): number { return this.dataSource?.filteredData?.length ?? 0; }
  get sumActives(): number { return (this.dataSource?.filteredData ?? []).filter(p => p.actif).length; }
  get sumRegions(): number { return new Set((this.dataSource?.filteredData ?? []).map(p => p.regionId)).size; }

  applyFilter(event: Event) {
    const filterValue = (event.target as HTMLInputElement).value;
    this.dataSource.filter = filterValue.trim().toLowerCase();
    this.pg?.aller(0);
  }

  loadRegions() {
    this.regionService.getAll().subscribe({ next: data => this.regions = data, error: () => this.regions = [] });
  }

  loadPharmacies() {
    this.chargement = true;
    this.erreurChargement = false;
    this.pharmacieService.getAll().subscribe({
      next: data => {
        this.pharmacies = data || [];
        this.dataSource.data = this.pharmacies;
        if (this.sort) this.dataSource.sort = this.sort;
        this.chargement = false;
      },
      error: () => {
        this.chargement = false;
        this.erreurChargement = true;
      }
    });
  }

  getRegionName(id: string): string {
    const r = this.regions.find(x => x.id === id);
    return r ? r.nom : id;
  }

  openModal(pharmacie?: Pharmacie) {
    this.editMode = !!pharmacie;
    this.currentId = pharmacie ? pharmacie.id : null;
    this.hidePassword = true;

    if (pharmacie) {
      this.pharmacieForm.patchValue({
        code: pharmacie.code,
        nom: pharmacie.nom,
        adresse: pharmacie.adresse,
        telephone: pharmacie.telephone,
        email: pharmacie.email,
        regionId: pharmacie.regionId,
        password: ''
      });
      this.pharmacieForm.get('password')?.setValidators([]);
    } else {
      this.pharmacieForm.reset();
      // Facultatif : vide, le serveur applique le mot de passe par défaut (password123).
      this.pharmacieForm.get('password')?.setValidators([Validators.minLength(6)]);
    }
    this.pharmacieForm.get('password')?.updateValueAndValidity();

    // Le Service Régional ne peut créer/modifier que dans sa propre région : champ verrouillé
    const regionCtrl = this.pharmacieForm.get('regionId');
    if (this.isRegional && this.userRegionId) {
      regionCtrl?.setValue(this.userRegionId);
      regionCtrl?.disable();
    } else {
      regionCtrl?.enable();
    }

    this.showModal = true;
  }

  closeModal() {
    this.showModal = false;
  }

  savePharmacie() {
    if (this.pharmacieForm.invalid) return;

    // getRawValue() inclut le champ région même lorsqu'il est verrouillé (disabled)
    const req = this.pharmacieForm.getRawValue();
    const obs$ = this.editMode && this.currentId
      ? this.pharmacieService.update(this.currentId, req)
      : this.pharmacieService.create(req);

    obs$.subscribe({
      next: () => {
        this.snackBar.open(`Pharmacie ${this.editMode ? 'modifiée' : 'ajoutée'} avec succès`, 'Fermer', { duration: 3000 });
        this.closeModal();
        this.loadPharmacies();
      },
      error: (err) => {
        const errorMsg = err.error?.message || 'Erreur lors de la sauvegarde';
        this.snackBar.open(errorMsg, 'Fermer', { duration: 5000, panelClass: 'error-snackbar' });
      }
    });
  }

  deletePharmacie(id: string) {
    this.confirm.ask({
      title: 'Supprimer la pharmacie',
      message: 'Êtes-vous sûr de vouloir supprimer cette pharmacie ? Cette action est irréversible.',
      confirmText: 'Supprimer',
      danger: true
    }).subscribe(ok => {
      if (!ok) return;
      this.pharmacieService.delete(id).subscribe({
        next: () => {
          this.snackBar.open('Pharmacie supprimée', 'Fermer', { duration: 3000 });
          this.loadPharmacies();
        },
        error: (err: any) => this.snackBar.open('Suppression impossible : ' + (err?.error?.message || 'erreur serveur'),
          'Fermer', { duration: 6000, panelClass: 'error-snackbar' })
      });
    });
  }

  /** Place le mot de passe par défaut dans le formulaire (visible), comme le ferait un champ vide. */
  utiliserMotDePasseParDefaut() {
    this.pharmacieForm.get('password')?.setValue('password123');
    this.hidePassword = false;
  }

  /** Télécharge le fichier Excel modèle pour l'import. */
  downloadModele() {
    this.pharmacieService.downloadTemplate().subscribe({
      next: (blob) => {
        telechargerFichier(blob, 'modele_import_pharmacies.xlsx');
      },
      error: () => {
        this.snackBar.open('Impossible de télécharger le modèle.', 'Fermer', { duration: 4000, panelClass: 'error-snackbar' });
      }
    });
  }

  /**
   * PDF des identifiants de connexion des pharmacies affichées (recherche et tri appliqués),
   * à remettre aux officines après un import en masse.
   */
  exporterIdentifiants() {
    const affichees = this.dataSource.sort
      ? this.dataSource.sortData([...this.dataSource.filteredData], this.dataSource.sort)
      : this.dataSource.filteredData;
    if (!affichees.length) {
      this.snackBar.open('Aucune pharmacie à exporter.', 'Fermer', { duration: 3000 });
      return;
    }
    this.pharmacieService.exportIdentifiantsPdf(affichees.map(p => p.id)).subscribe({
      next: (blob) => {
        telechargerFichier(blob, 'Identifiants_pharmacies.pdf');
        this.snackBar.open(`PDF des identifiants : ${affichees.length} pharmacie(s)`, 'Fermer', { duration: 2500 });
      },
      error: () => {
        this.snackBar.open('Impossible d\'exporter les identifiants.', 'Fermer', { duration: 4000, panelClass: 'error-snackbar' });
      }
    });
  }

  /** Importe les pharmacies depuis le fichier Excel sélectionné. */
  onImportFileSelected(event: any) {
    const file: File = event.target.files?.[0];
    if (!file) return;

    this.importing = true;
    this.importResult = null;
    this.pharmacieService.importPharmacies(file).subscribe({
      next: (result) => {
        this.importing = false;
        this.importResult = result;
        const msg = result.echecs > 0
          ? `${result.importes} importée(s), ${result.echecs} échec(s)`
          : `${result.importes} pharmacie(s) importée(s) avec succès`;
        this.snackBar.open(msg, 'Fermer', { duration: 4000 });
        this.loadPharmacies();
        event.target.value = ''; // permet de réimporter le même fichier
      },
      error: (err) => {
        this.importing = false;
        let errorMsg = 'Erreur lors de l\'import.';
        if (err.error?.message) errorMsg = err.error.message;
        else if (err.status === 403) errorMsg = 'Accès refusé. Seul un Service Régional (ou l\'Admin) peut importer des pharmacies.';
        else if (err.status === 0) errorMsg = 'Impossible de contacter le serveur. Vérifiez que le backend est démarré.';
        this.snackBar.open(errorMsg, 'Fermer', { duration: 8000, panelClass: 'error-snackbar' });
        event.target.value = '';
      }
    });
  }
}
